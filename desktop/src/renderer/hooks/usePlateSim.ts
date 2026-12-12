import { createPlateSim } from "@geomancer/sim/plateSim";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { WebGPURenderer } from "three/webgpu";
import { useStore } from "zustand";
import { latLon, type Direction } from "@/lib/coordinate-systems/planet";
import store, { setState } from "@/state/Context";
import { startSimulation } from "../simulation/runner";
import type { Target } from "../simulation/inspection";
/** Grid level the simulation runs at: 1,048,578 cells, about 22 km across. */
const SIM_LEVEL = 9;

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

  const pointer = useRef<Target | null>(null);
  const picked = useRef<Target | null>(null);
  useEffect(
    () => startSimulation(sim, renderer, getThree, seed, roughness, start, pointer, picked),
    [sim, renderer, seed, roughness, start, getThree],
  );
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
        const same = pointer.current?.cell.slot === cell.slot;
        pointer.current = { cell, direction, clicked: same && pointer.current?.clicked };
        sim.setHover(cell);
        const { hover } = store.getState();

        setState({ hover: { ...latLon(direction), tile: same ? (hover?.tile ?? null) : null } });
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
