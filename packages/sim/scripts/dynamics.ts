import { graph, task } from "@hello-terrain/work";
import type { WebGPURenderer } from "three/webgpu";
import { createEngine } from "../src/plateSim/engine";
import { takeCensus } from "../src/plateSim/plates/census";
import {
  COUNTERS_PER_PLATE,
  COUNTER_CRASHES,
  COUNTER_AREA,
  COUNTER_CONTINENT,
  PLATE_SIM_MAX_RATE,
} from "../src/plateSim/constants";
import { balanceForces, SHORTEST_CONTACT } from "../src/plateSim/plates/forces";
import { stirMantle } from "../src/plateSim/plates/mantle";
import { turnPlates, uploadPlates } from "../src/plateSim/plates/motion";
import { DEFAULT_PARAMS } from "../src/plateSim/types";
import { createPlateDynamics, unpackDynamics } from "../src/plateSim/systems/plateDynamics";

const steps = 12;
const blocks = 4;

// Exercise the reference at the same checkpoint without timing clones or GPU work.
async function cpuCost(
  engine: ReturnType<typeof createEngine>,
  renderer: WebGPURenderer,
  before: Float64Array,
  years: number,
) {
  const { plates, world, clock, mantle } = engine;
  const under = mantle.decodeDrive(
    new Int32Array(await world.resources.staging.read(renderer, mantle.driveAttribute)),
  );
  const totals = Uint32Array.from(clock.lastCounters);
  const copy = structuredClone(plates);
  const census = takeCensus(totals, copy, { ...clock, lastCounters: before }, steps);
  const dice = {
    next() {
      throw Error("Unexpected mantle event in benchmark");
    },
  };
  const iterations = 2000;
  // Repeat on a private plate list to raise durations above timer resolution.
  function average(run: () => void) {
    for (let i = 0; i < 100; i++) run();
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    return (performance.now() - start) / iterations;
  }
  const dt = engine.core.stepYears();
  const motion = average(() => {
    turnPlates(copy, dt);
    uploadPlates(world, copy);
  });
  const force = average(() => {
    stirMantle(copy, under, DEFAULT_PARAMS.mantleDrive, clock, dice, years);
    balanceForces(world, census, DEFAULT_PARAMS);
  });
  const timestep = average(engine.core.stepYears);
  uploadPlates(world, plates);
  return { iterations, motion, force, timestep };
}

/**
 * Run a shadow trajectory against the evolving CPU model's exact integer
 * counters. No event changes the plate list, mantle targets or initial spin.
 * Reading the whole state here is for correctness checks only.
 */
export async function checkDynamics(renderer: WebGPURenderer, storageBuffers: number) {
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  const timed = device.features.has("timestamp-query");
  const level = 6;
  const options = { seed: 42, plates: 10, land: 0.3 };
  const engine = createEngine(level, {}, storageBuffers);
  const { core, world, mantle, clock, plates } = engine;
  const gpu = world.resources.own(createPlateDynamics(world, mantle, DEFAULT_PARAMS));
  gpu.steps.value = steps;
  const schedule = graph();
  // Lower bound on submission cost only. The reference can play a whole
  // block at once because it has already produced the integer totals.
  const combined = [...Array.from({ length: steps }, () => gpu.turn), gpu.integrate, gpu.limit];
  const costs = {
    turn: { calls: 0, submitMs: 0, gpuMs: 0 },
    integrate: { calls: 0, submitMs: 0, gpuMs: 0 },
    limit: { calls: 0, submitMs: 0, gpuMs: 0 },
    combined: { calls: 0, submitMs: 0, gpuMs: 0 },
  };
  let profile = false;
  async function submit(name: keyof typeof costs) {
    const start = performance.now();
    renderer.compute(name === "combined" ? combined : gpu[name]);
    if (!profile) return;
    const cost = costs[name];
    cost.calls++;
    cost.submitMs += performance.now() - start;
    if (timed) {
      const duration = await renderer.resolveTimestampsAsync("compute");
      if (duration === undefined || !Number.isFinite(duration)) throw Error("Invalid GPU duration");
      cost.gpuMs += duration;
    }
  }
  const motion = task((_get, work) =>
    work(async () => {
      for (let k = 0; k < steps; k++) await submit("turn");
    }),
  )
    .displayName("plate motion")
    .cache("none");
  const forces = task((get, work) => {
    get(motion);
    return work(() => submit("integrate"));
  })
    .displayName("mantle and force balance")
    .cache("none");
  const limit = task((get, work) => {
    get(forces);
    return work(() => submit("limit"));
  })
    .displayName("stable timestep")
    .cache("none");
  const batch = task((_get, work) => work(() => submit("combined")))
    .displayName("dynamics block")
    .cache("none");
  schedule.add(batch);
  schedule.add(motion);
  schedule.add(forces);
  schedule.add(limit);
  const errors: Record<string, number> = {};
  const compare = (field: string, actual: number, expected: number, tolerance: number) => {
    const delta = Math.abs(actual - expected);
    if (!(delta <= tolerance)) throw Error(field + " " + actual + " vs " + expected);
    errors[field] = Math.max(errors[field] ?? 0, delta);
  };
  let readMs = 0;
  let readBytes = 0;
  const checkpoints: Uint32Array[] = [];
  try {
    let cpu;
    let maxDisplacementCells = 0;
    const runs = 3;
    for (let run = 0; run < runs; run++) {
      core.reset(options);
      clock.dynamics.rifting = false;
      clock.dynamics.backArcs = false;
      gpu.reset(plates);
      renderer.compute(gpu.limit);
      for (let block = 0; block < blocks; block++) {
        const before = clock.lastCounters.slice();
        const startTime = clock.time;
        await core.runSteps(renderer, steps);
        if (clock.time >= clock.nextTurn || clock.time >= 30)
          throw Error("Unexpected mantle event");
        profile = run > 0;
        if (timed) await renderer.resolveTimestampsAsync("compute");
        const report = await schedule.run({ targets: [run === 2 ? batch : limit] });
        if (report.status !== "ok") throw Error("Dynamics graph failed: " + report.status);
        // Exclude earlier queue work from the validation readback latency.
        await device.queue.onSubmittedWorkDone();
        const start = performance.now();
        const state = await world.resources.staging.read(renderer, gpu.state);
        readMs += performance.now() - start;
        readBytes += state.byteLength;
        const bits = new Uint32Array(state);
        if (run === 0) checkpoints.push(bits);
        else if (bits.some((word, i) => word !== checkpoints[block][i]))
          throw Error("GPU reset diverged at block " + block);
        const result = unpackDynamics(new Float32Array(state));
        compare("relativeDt", result.dt / core.stepYears(), 1, 3e-6);
        const fastest = plates.reduce(
          (v, p) => (p.active ? Math.max(v, Math.hypot(...p.spin)) : v),
          PLATE_SIM_MAX_RATE,
        );
        compare("fastest", result.fastest, fastest, 1e-7);
        plates.forEach((plate, index) => {
          const row = result.plate(index);
          if (plate.active !== row.active) throw Error("Retirement disagreement");
          if (!plate.active) return;
          const perStep = (key: number) => {
            const at = index * COUNTERS_PER_PLATE + key;
            return ((clock.lastCounters[at] - before[at]) | 0) / steps;
          };
          compare("area", row.area, perStep(COUNTER_AREA), 1e-3);
          compare("continent", row.continent, perStep(COUNTER_CONTINENT), 1e-3);
          // Load scales a speed deficit by hold/contact. Check both its raw
          // error and the implied deficit as a fraction of top speed.
          const crashes = perStep(COUNTER_CRASHES);
          const contact = Math.max(SHORTEST_CONTACT, (crashes * world.cellKm) / 1000);
          const loadScale = plate.hold! / contact;
          row.load.forEach((v, k) => {
            compare("load", v, plate.load[k], crashes > 0 ? 3e-6 * loadScale : 0);
            compare("loadAsSpeedFraction", v / loadScale, plate.load[k] / loadScale, 3e-6);
          });
          for (const field of ["rotation", "spin", "drive", "flow"] as const) {
            const expected = plate[field]!;
            const tolerance = field === "rotation" ? 3e-6 : 1e-7;
            row[field].forEach((v, k) => compare(field, v, expected[k], tolerance));
          }
          compare("hold", row.hold, plate.hold!, 1e-6 * plate.hold!);
          compare("passed", row.passed, plate.passed!, 1e-6);
          const cells = (result.dt * Math.hypot(...row.spin)) / world.cellAngle;
          if (!(cells <= 0.3)) throw Error("Unstable GPU timestep");
          maxDisplacementCells = Math.max(maxDisplacementCells, cells);
        });
        if (run === 1 && block === blocks - 1)
          cpu = await cpuCost(engine, renderer, before, clock.time - startTime);
      }
    }
    // The seeded run alone may never outrun the nominal rate. Exercise a
    // stationary plate and one moving well above it, at the same time.
    core.resetScenario({
      plates: [{ spin: [0, 0, 0] }, { spin: [-0.03, 0.04, 0.05] }],
      paint: ([x]) => ({ plate: x < 0 ? 0 : 1, crustKm: 38 }),
    });
    gpu.reset(plates);
    renderer.compute([gpu.limit, gpu.turn]);
    const check = unpackDynamics(
      new Float32Array(await world.resources.staging.read(renderer, gpu.state)),
    );
    const fastCells = (check.dt * Math.hypot(...check.plate(1).spin)) / world.cellAngle;
    if (!(fastCells > 0.29999 && fastCells <= 0.3)) throw Error("Adaptive timestep outside bound");
    compare("relativeDt", check.dt / core.stepYears(), 1, 3e-6);
    turnPlates(plates, core.stepYears());
    plates.forEach((plate, i) =>
      check
        .plate(i)
        .rotation.forEach((v, k) => compare("rotation", v, plate.rotation[k], i === 0 ? 0 : 3e-6)),
    );

    return {
      ...options,
      level,
      storageBuffers,
      stepsPerCheckpoint: steps,
      blocks,
      exactReset: true,
      exactBatch: true,
      fastCells,
      timestampQueries: timed,
      maxAbsoluteErrors: errors,
      maxDisplacementCells,
      cpuMeanMs: cpu,
      gpu: Object.fromEntries(
        Object.entries(costs).map(([name, cost]) => [
          name,
          { ...cost, gpuMs: timed ? cost.gpuMs : null },
        ]),
      ),
      checkpointReads: { count: blocks * runs, readBytes, readMs },
      storageBytes: world.resources.usage().dynamics,
    };
  } finally {
    schedule.dispose();
    core.dispose();
  }
}
