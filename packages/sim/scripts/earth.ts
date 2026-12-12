import { createEngine } from "../src/plateSim/engine";
import { describeMap, describeSnapshot, landOverlap } from "@geomancer/sim/plateSim/core";
import type { WebGPURenderer } from "three/webgpu";
import past from "../../../desktop/public/paleo/pangaea-200ma.i16";
import present from "../../../desktop/public/paleo/earth-0ma.i16";

function grid(data: Uint8Array) {
  const width = 360,
    height = 181;
  if (data.byteLength !== 2 * width * height) throw new Error("Unexpected paleo grid");
  return { width, height, metres: new Int16Array(data.slice().buffer) };
}

/** A small reproducible Earth comparison. Includes compilation and queue completion. */
export async function benchmark(
  renderer: WebGPURenderer,
  device: GPUDevice,
  profile: boolean,
  level: number,
  storageBuffers: number,
) {
  const seed = 42;
  const gpuMs: Record<string, number> = {};
  const timed = profile && device.features.has("timestamp-query");
  // Drain each stage separately in profiling runs only. Each listed stage
  // issues exactly one dispatch. Do not attribute a multi-pass total to one kernel.
  const { core: sim } = createEngine(
    level,
    {},
    storageBuffers,
    timed
      ? async (name) => {
          if (name === "motion" || name === "commit") return;
          const ms = await renderer.resolveTimestampsAsync("compute");
          if (
            ms !== undefined &&
            Number.isFinite(ms) &&
            ["move", "age", "flex", "grade"].includes(name)
          )
            gpuMs[name] = (gpuMs[name] ?? 0) + ms;
        }
      : undefined,
  );
  try {
    sim.reset({
      seed,
      land: 0.3,
      plates: 6,
      start: { grid: grid(past), heatedMyr: 120, seaFloorFromDepth: false },
    });
    const start = performance.now();
    await sim.advance(renderer, 200);
    await device.queue.onSubmittedWorkDone();
    const elapsedMs = performance.now() - start;
    const snapshot = await sim.snapshot(renderer);
    const earth = grid(present);
    const status = sim.status();
    if (!status.steps || status.time > 200.000001 || 200 - status.time > sim.stepYears() + 1e-6)
      throw new Error("Earth run stopped at the wrong age");
    return {
      level,
      storageBuffers,
      seed,
      profile,
      gpuMs: timed ? gpuMs : null,
      elapsedMs,
      myrPerSecond: (1000 * status.time) / elapsedMs,
      status,
      simulated: describeSnapshot(snapshot),
      earth: describeMap(earth),
      ...landOverlap(snapshot, earth),
      diagnostics: sim.diagnostics(),
    };
  } finally {
    sim.dispose();
  }
}
