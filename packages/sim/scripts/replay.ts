import { benchmark } from "./earth";
import { createPlateCore, FOLD_LINES_NEED_BUFFERS } from "@geomancer/sim/plateSim/core";
import { WebGPURenderer } from "three/webgpu";
import { createPlateSim, type Column } from "../src/plateSim/index";

declare const __DESKTOP__: boolean;
declare const __PROFILE__: boolean;
declare const __BENCHMARK__: boolean;

type Check = (
  renderer: WebGPURenderer,
  storageBuffers: number,
  initMs: number,
  profile: boolean,
) => Promise<unknown>;
async function replay(check?: Check) {
  const start = performance.now();
  if (!navigator.gpu) throw new Error("WebGPU unavailable");
  // Match the optional extra storage binding requested by the desktop canvas.
  const adapter = __DESKTOP__ ? await navigator.gpu.requestAdapter() : null;
  const folds = (adapter?.limits.maxStorageBuffersPerShaderStage ?? 0) >= FOLD_LINES_NEED_BUFFERS;
  const storageBuffers = folds ? FOLD_LINES_NEED_BUFFERS : 8;
  const renderer = new WebGPURenderer({
    trackTimestamp: __PROFILE__,
    requiredLimits: folds ? { maxStorageBuffersPerShaderStage: storageBuffers } : {},
  });
  await renderer.init();
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  if (!device) throw new Error("WebGPU device required");
  device.pushErrorScope("validation");
  if (check || __BENCHMARK__) {
    try {
      const metrics = check
        ? await check(renderer, storageBuffers, performance.now() - start, __PROFILE__)
        : await benchmark(renderer, device, __PROFILE__, __DESKTOP__ ? 9 : 5, storageBuffers);
      const error = await device.popErrorScope();
      if (error) throw new Error(error.message);
      const message = encodeURIComponent(JSON.stringify(metrics));
      for (let i = 0; i < message.length; i += 3000)
        console.log("GEOMANCER_METRICS " + message.slice(i, i + 3000));
      return "PASS " + (check?.name ?? "Earth benchmark");
    } finally {
      renderer.dispose();
    }
  }
  const sim = createPlateSim(4, {}, storageBuffers);
  try {
    async function run(frames: boolean) {
      sim.reset({ seed: 42, plates: 6, land: 0.3 }, frames ? renderer : undefined);
      sim.setBoundaries(frames, 10);
      if (frames) {
        for (let i = 0; i < 24; i++) {
          const half = sim.stepYears() / 2;
          await sim.advance(renderer, half);
          await sim.advance(renderer, half);
          sim.traceBoundaries(renderer);
        }
      } else await sim.runSteps(renderer, 24);
      const snapshot = await sim.snapshot(renderer);
      const cells: Column[] = [];
      snapshot.forEachCell((cell) => cells.push(cell));
      if (
        sim.status().steps !== 24 ||
        !cells.length ||
        !cells.some((c) => c.age > 0) ||
        cells.some((c) =>
          Object.values(c).some((v) => typeof v === "number" && !Number.isFinite(v)),
        )
      )
        throw new Error("Invalid planet state");
      return JSON.stringify([cells, sim.status(), snapshot.spins]);
    }
    const a = await run(false);
    const b = await run(true);
    const core = createPlateCore(4, {}, storageBuffers);
    try {
      core.reset({ seed: 42, plates: 6, land: 0.3 });
      await core.runSteps(renderer, 24);
      const cells: Column[] = [];
      const snapshot = await core.snapshot(renderer);
      snapshot.forEachCell((cell) => cells.push(cell));
      const actual = JSON.stringify([cells, core.status(), snapshot.spins]);
      if (actual !== a) {
        const i = [...a].findIndex((v, j) => v !== actual[j]);
        throw new Error(
          "Headless divergence " +
            i +
            " " +
            a.slice(i - 18, i + 48) +
            " vs " +
            actual.slice(i - 18, i + 48),
        );
      }
      for (const spin of [0, 0.001, -0.001]) {
        core.resetScenario({
          plates: [{ spin: [0, 0, spin] }, { spin: [0, 0, -spin] }],
          paint: ([x]) => ({ plate: x < 0 ? 0 : 1, crustKm: 38 }),
        });
        await core.runSteps(renderer, 4);
        let count = 0;
        (await core.snapshot(renderer)).forEachCell((cell, [x]) => {
          count++;
          if (!Number.isFinite(cell.elevation) || cell.plate < 0 || cell.plate > 1)
            throw new Error("Invalid scenario column");
          if (!spin && cell.plate !== (x < 0 ? 0 : 1)) throw new Error("Stationary plate drifted");
        });
        if (count !== cells.length) throw new Error("Missing scenario cells");
      }
    } finally {
      core.dispose();
    }
    const error = await device.popErrorScope();
    if (error) throw new Error(error.message);
    if (a !== b) {
      const i = [...a].findIndex((v, j) => v !== b[j]);
      throw new Error(
        "Divergence at " + i + " " + a.slice(i - 18, i + 48) + " vs " + b.slice(i - 18, i + 48),
      );
    }
    return "PASS seeded replay, headless parity and three controlled scenarios";
  } finally {
    sim.dispose();
    renderer.dispose();
  }
}

function report(body: string) {
  console.log("GEOMANCER_RESULT " + body);
}
window.addEventListener("error", (event) => report(event.message));
window.addEventListener("unhandledrejection", (event) => report(String(event.reason)));
export function run(check?: Check) {
  replay(check).then(report, (error) => report(String(error.stack ?? error)));
}
