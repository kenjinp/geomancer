import type { PlateSim } from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import type { RootState } from "@react-three/fiber";
import { describeMap, describeSnapshot, landOverlap } from "@geomancer/sim/plateSim";
import { earthToday, PALEO_MAPS, startingMap, type StartId } from "@/lib/validation/maps";
import store, { setState, takeStep } from "@/state/Context";
import { inspectionController, type Target } from "./inspection";
import { climateController } from "./climate";
import { telemetry } from "./telemetry";
import { startupStage, finishStartup } from "../startup";
import { updateView } from "./view";
/** What a new planet starts with. */
const PLATES = 10;
const LAND = 0.3;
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
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

type Ref = { current: Target | null };
export function startSimulation(
  sim: PlateSim,
  renderer: WebGPURenderer,
  getThree: () => RootState,
  seed: number,
  roughness: number,
  start: StartId,
  pointer: Ref,
  picked: Ref,
) {
  const controller = new AbortController();
  const { signal } = controller;
  picked.current = null;
  setState({ validation: null, climate: { working: false, time: null } });
  sim.setClimate(null);
  const map = start === "random" ? null : PALEO_MAPS[start];
  // A planet laid out from the seed is there at once; a map has to be fetched first.
  if (!map) sim.reset({ plates: PLATES, land: LAND, seed, roughness }, renderer);

  const run = async () => {
    if (map && start !== "random") {
      const from = await startingMap(start);
      if (signal.aborted) return;
      sim.reset({ plates: map.plates, land: LAND, seed, roughness, start: from }, renderer);
    }
    // Limit requested time, including the fraction already banked by advance.
    // Otherwise the final frame can overshoot today by up to twelve steps.
    let untilScore = map?.scoreAtMyr;

    startupStage("Drawing the first map…");
    const inspect = inspectionController(sim, renderer, pointer, picked, signal);
    const climate = climateController(sim, renderer, signal);
    const report = telemetry(sim);
    const device = (renderer.backend as unknown as { device?: GPUDevice }).device;
    /** Turns whose work the GPU has not finished. */
    let inHand = 0;
    let last = performance.now();
    let frame = 0;
    /** Share of the asked-for speed the simulation is given. */
    let throttle = 1;
    let frameTime = 16;
    for (;;) {
      await nextFrame();
      if (signal.aborted) return;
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
      const singleStep = takeStep();
      if (singleStep) {
        const dt = sim.stepYears();
        await sim.runSteps(renderer, 1);
        if (signal.aborted) return;
        if (untilScore !== undefined) untilScore = Math.max(0, untilScore - dt);
      } else if (!paused) {
        const dt = sim.stepYears();
        const span = Math.max(asked * throttle, Math.min(asked, dt));
        const request = Math.min(span, 12 * dt, untilScore ?? Infinity);
        await sim.advance(renderer, request);
        if (untilScore !== undefined) untilScore -= request;
        if (signal.aborted) return;
      }
      frame++;

      updateView(sim, renderer, getThree, now);
      await inspect(now);
      if (signal.aborted) return;
      climate();
      // A planet started from an old map is stopped when it reaches today, and held against it.
      if (untilScore === 0) {
        untilScore = undefined;
        setState({ paused: true, pendingSteps: 0 });
        const [snapshot, earth] = await Promise.all([sim.snapshot(renderer), earthToday()]);
        if (signal.aborted) return;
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

      report(now, frame, singleStep);
    }
  };
  run().catch((error) => {
    if (!signal.aborted) {
      finishStartup();
      console.error("plate simulation failed", error);
    }
  });
  return () => controller.abort();
}
