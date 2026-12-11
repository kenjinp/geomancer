import { hexCellCount } from "@geomancer/hex";
import type { Climate } from "@geomancer/sim/climate";
import {
  createPlateSim,
  describeMap,
  describeSnapshot,
  landOverlap,
  type PlateSim,
} from "@geomancer/sim/plateSim";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { WebGPURenderer } from "three/webgpu";
import { useStore } from "zustand";

import { EARTH_AUTHALIC_RADIUS } from "@/constants";
import { latLon, type Direction } from "@/lib/coordinate-systems/planet";
import { solveInBackground } from "@/lib/climate/solve";
import { surfaceOf } from "@/lib/climate/surface";
import { earthToday, PALEO_MAPS, startingMap } from "@/lib/validation/maps";
import { categoryOfTile, groupOf, mapMode as describeMapMode } from "@/mapModes/index";
import store, { MapLayer, setState, toggleCategory } from "@/state/Context";

/** Grid level the simulation runs at: 1,048,578 cells, about 22 km across. */
const SIM_LEVEL = 9;
/** What a new planet starts with. */
const PLATES = 10;
const LAND = 0.3;
/** Boundary lines are never thinner than this either side, in km: about a cell at level 9. */
const MIN_BOUNDARY_KM = 12;
/** Half the width of a boundary line on screen, in pixels. */
const BOUNDARY_PIXELS = 2;
/**
 * A step of a million cells takes the GPU several milliseconds, so a fast
 * speed can ask for more steps than a frame has room for. The simulation is
 * then given only as much as keeps a turn of this loop near this long, in
 * milliseconds (a turn waits on the GPU, so it tells how busy that is): the
 * map stays usable and the planet ages as fast as it can. It is never held
 * below a step a frame, though: a view that is slow to draw by itself
 * would otherwise stop the planet for nothing.
 */
const BUSY_FRAME = 33;

/** The climate is worked out again once the planet has aged this much since, in Myr: coasts move a few tens of km in that. */
const CLIMATE_KEEPS_MYR = 2;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Runs `@geomancer/sim`'s plate simulation on the canvas's renderer and
 * keeps the store told about it.
 *
 * The simulation itself knows nothing of React: this is the loop that drives
 * it, the same one as hello-terrain's plate tectonics example. Each frame it
 * advances the planet; a few times a second it lets the plates reorganise,
 * reads back the tile under the pointer and reports the planet's numbers.
 */
export function usePlateSim() {
  const renderer = useThree((state) => state.gl) as unknown as WebGPURenderer;
  const getThree = useThree((state) => state.get);
  const seed = useStore(store, (state) => state.seed);
  const roughness = useStore(store, (state) => state.roughness);
  const start = useStore(store, (state) => state.start);
  const mapMode = useStore(store, (state) => state.mapMode);
  const selectedCategory = useStore(store, (state) => state.selectedCategory);

  const sim = useMemo(() => {
    const device = (renderer.backend as unknown as { device?: GPUDevice }).device;
    return createPlateSim(SIM_LEVEL, {}, device?.limits.maxStorageBuffersPerShaderStage);
  }, [renderer]);
  useEffect(() => () => sim.dispose(), [sim]);

  useEffect(() => {
    if (mapMode !== "hexCells") sim.setView(mapMode);
  }, [sim, mapMode]);
  useEffect(() => sim.setHighlight(selectedCategory), [sim, selectedCategory]);

  /** The cell under the pointer, and where on the planet the pointer is. */
  const pointer = useRef<{
    cell: ReturnType<PlateSim["pick"]>;
    direction: Direction;
    /** Set by a click: the tile's entry in the key is picked once the tile has been read. */
    clicked?: boolean;
  } | null>(null);
  /** The cell a click picked out, to keep reading as the planet ages. */
  const picked = useRef<{ cell: ReturnType<PlateSim["pick"]>; direction: Direction } | null>(null);

  useEffect(() => {
    let cancelled = false;
    picked.current = null;
    setState({ validation: null, climate: { working: false, time: null } });
    sim.setClimate(null);
    const map = start === "random" ? null : PALEO_MAPS[start];
    // A planet laid out from the seed is there at once; a map has to be fetched first.
    if (!map) sim.reset({ plates: PLATES, land: LAND, seed, roughness });

    const run = async () => {
      if (map && start !== "random") {
        const from = await startingMap(start);
        if (cancelled) return;
        sim.reset({ plates: map.plates, land: LAND, seed, roughness, start: from });
      }
      let scored = false;
      /** The climate last worked out, the age it is of, and the month of it the views have. */
      let climate: Climate | null = null;
      let climateTime = Number.NaN;
      let climateWorking = false;
      let monthShown = -1;
      const workClimateOut = async () => {
        climateWorking = true;
        setState({ climate: { working: true, time: climate ? climateTime : null } });
        try {
          const snapshot = await sim.snapshot(renderer);
          const solved = await solveInBackground(
            surfaceOf(snapshot),
            climate ?? undefined,
            (progress) => {
              if (!cancelled)
                setState({
                  climate: { working: true, time: climate ? climateTime : null, progress },
                });
            },
          );
          if (cancelled) return;
          climate = solved;
          sim.setClimateYear(solved.year);
          climateTime = snapshot.time;
          monthShown = -1;
        } finally {
          climateWorking = false;
          if (!cancelled)
            setState({ climate: { working: false, time: climate ? climateTime : null } });
        }
      };
      const device = (renderer.backend as unknown as { device?: GPUDevice }).device;
      /** Turns whose work the GPU has not finished. */
      let inHand = 0;
      let last = performance.now();
      let frame = 0;
      let stepsBefore = 0;
      let framesBefore = 0;
      let reportedAt = 0;
      let inspectedAt = 0;
      let selectedAt = 0;
      let timeBefore = 0;
      /** Share of the asked-for speed the simulation is given. */
      let throttle = 1;
      let frameTime = 16;
      for (;;) {
        await nextFrame();
        if (cancelled) return;
        // The GPU takes work faster than it does it. Unwatched, steps and
        // frames pile up unseen and the next number read back from it
        // waits for the whole pile. So a turn is skipped while the GPU
        // still has two turns' work in hand: two, not one, so that a frame
        // a little longer than the display's is not held to half its rate.
        if (inHand >= 2) continue;
        if (device) {
          inHand++;
          void device.queue.onSubmittedWorkDone().then(() => inHand--);
        }
        // The map is drawn once a turn of this loop (the canvas draws on
        // demand), so that a busy simulation is not also made to wait for
        // frames nobody asked for.
        getThree().invalidate();
        const now = performance.now();
        const { paused, speed } = store.getState();
        // A tab left in the background must not come back and leap ahead.
        const seconds = Math.min((now - last) / 1000, 0.1);
        frameTime += (now - last - frameTime) * 0.1;
        last = now;
        if (frameTime > BUSY_FRAME) throttle = Math.max(throttle * 0.96, 0.01);
        else throttle = Math.min(throttle * 1.02, 1);
        const asked = seconds * speed;
        if (!paused)
          sim.advance(renderer, Math.max(asked * throttle, Math.min(asked, sim.stepYears())));
        frame++;
        // Boundary lines keep their width on screen: wider on the ground from further off.
        const { camera, size } = getThree();
        const fov = "fov" in camera ? (camera.fov * Math.PI) / 180 : Math.PI / 3;
        const altitudeKm = Math.max((camera.position.length() - EARTH_AUTHALIC_RADIUS) / 1000, 1);
        const kmPerPixel = (altitudeKm * 2 * Math.tan(fov / 2)) / size.height;
        sim.setBoundaries(
          store.getState().mapLayers.includes(MapLayer.BOUNDARIES),
          Math.max(BOUNDARY_PIXELS * kmPerPixel, MIN_BOUNDARY_KM),
        );
        sim.setHillshade(store.getState().mapLayers.includes(MapLayer.HILLSHADE));
        sim.setRivers(store.getState().mapLayers.includes(MapLayer.RIVERS));
        sim.traceBoundaries(renderer);
        // Kept small, so that the GPU's single-precision numbers still tell one frame from the next.
        sim.setFlowTime((now / 1000) % 1000);
        // Plate bookkeeping needs numbers back from the GPU; a few times a second is plenty.
        if (!paused && frame % 12 === 0) {
          await sim.reorganise(renderer);
          if (cancelled) return;
        }
        // The hovered tile is read back a few times a second: it changes as
        // the simulation runs, and as the pointer moves.
        const hovered = pointer.current;
        if (hovered && (hovered.clicked || now - inspectedAt > 120)) {
          inspectedAt = now;
          const { clicked } = hovered;
          hovered.clicked = false;
          const tile = await sim.inspect(renderer, hovered.cell);
          if (cancelled) return;
          if (pointer.current) setState({ hover: { ...latLon(pointer.current.direction), tile } });
          const category = clicked ? categoryOfTile(store.getState().mapMode, tile) : null;
          if (category !== null) toggleCategory(category);
          if (clicked && pointer.current) {
            const same = picked.current?.cell.slot === hovered.cell.slot;
            picked.current = same ? null : { cell: hovered.cell, direction: hovered.direction };
            setState({ selected: same ? null : { ...latLon(hovered.direction), tile } });
          }
        }
        // The picked tile is read again a few times a second, to watch it change.
        const chosen = picked.current;
        if (chosen && now - selectedAt > 300) {
          selectedAt = now;
          const tile = await sim.inspect(renderer, chosen.cell);
          if (cancelled) return;
          if (picked.current === chosen)
            setState({ selected: { ...latLon(chosen.direction), tile } });
        }
        // The climate is only worked out while it is looked at, and again as the planet changes.
        if (groupOf(describeMapMode(store.getState().mapMode)) === "climate") {
          const stale = !climate || Math.abs(sim.status().time - climateTime) >= CLIMATE_KEEPS_MYR;
          if (stale && !climateWorking)
            workClimateOut().catch((error) => console.error("climate failed", error));
          const { month } = store.getState();
          if (climate && month !== monthShown) {
            monthShown = month;
            sim.setClimate(climate.months[month]);
          }
        }
        // A planet started from an old map is stopped when it reaches today, and held against it.
        if (map?.scoreAtMyr && !scored && sim.status().time >= map.scoreAtMyr) {
          scored = true;
          setState({ paused: true });
          const [snapshot, earth] = await Promise.all([sim.snapshot(renderer), earthToday()]);
          if (cancelled) return;
          setState({
            validation: {
              time: snapshot.time,
              plates: sim.status().plates,
              simulated: describeSnapshot(snapshot),
              earth: describeMap(earth),
              ...landOverlap(snapshot, earth),
            },
          });
        }
        if (now - reportedAt > 250) {
          const status = sim.status();
          setState({
            report: {
              ...status,
              level: SIM_LEVEL,
              cellCount: hexCellCount(SIM_LEVEL),
              stepsPerSecond: reportedAt
                ? ((status.steps - stepsBefore) * 1000) / (now - reportedAt)
                : 0,
              framesPerSecond: reportedAt
                ? ((frame - framesBefore) * 1000) / (now - reportedAt)
                : 0,
              myrPerSecond: reportedAt
                ? Math.max(0, ((status.time - timeBefore) * 1000) / (now - reportedAt))
                : 0,
            },
            plates: sim.plates(),
          });
          stepsBefore = status.steps;
          framesBefore = frame;
          timeBefore = status.time;
          reportedAt = now;
        }
      }
    };
    run().catch((error) => console.error("plate simulation failed", error));
    return () => {
      cancelled = true;
    };
  }, [sim, renderer, seed, roughness, start, getThree]);

  return useMemo(
    () => ({
      sim,
      /** Tell the simulation where the pointer is, or that it has left the planet. */
      pointAt(direction: Direction | null) {
        if (!direction) {
          pointer.current = null;
          sim.setHover(null);
          setState({ hover: null });
          return;
        }
        const cell = sim.pick(direction);
        pointer.current = { cell, direction };
        sim.setHover(cell);
        const { hover } = store.getState();
        // Keep the last tile read until the new one arrives, so the panel does not flicker.
        setState({ hover: { ...latLon(direction), tile: hover?.tile ?? null } });
      },
      /**
       * Pick the key entry of the tile under the pointer. The tile is read
       * afresh first: the one last read may be another tile, or out of date.
       */
      click() {
        if (pointer.current) pointer.current.clicked = true;
      },
    }),
    [sim],
  );
}
