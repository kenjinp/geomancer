import { hexCellCount } from "@geomancer/hex";
import {
  createPlateSim,
  type Column,
  type PlateSim,
  type ScenarioSetup,
  type Snapshot,
} from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import {
  CRUST_DENSITY,
  CRUST_KM_PER_HEIGHT,
  SEDIMENT_DENSITY,
  SEDIMENT_PER_CRUST,
} from "../src/plateSim/constants";
import { CAUSE_COLLISION, CAUSE_UNDER_CONTINENT } from "../src/plateSim/crust";

const LEVEL = 5;
const STILL: ScenarioSetup["plates"] = [{ spin: [0, 0, 0] }, { spin: [0, 0, 0] }];
const continents: ScenarioSetup["paint"] = ([x]) => ({ plate: x < 0 ? 0 : 1, crustKm: 38 });
const opposed = (rate: number): ScenarioSetup["plates"] => [
  { spin: [0, 0, rate] },
  { spin: [0, 0, -rate] },
];
const sea: ScenarioSetup["paint"] = ([x]) => ({ plate: x < 0 ? 0 : 1, age: 100 });

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function finite(object: object, name: string) {
  for (const [key, value] of Object.entries(object)) {
    if (typeof value === "number") check(Number.isFinite(value), name + "." + key);
    if (typeof value === "object" && value) finite(value, name + "." + key);
  }
}

function summarize(sim: PlateSim, snapshot: Snapshot, name: string) {
  const status = sim.status();
  const active = new Set(sim.plates().map(({ plate }) => plate - 1));
  const owners = new Set<number>();
  const continentalOwners = new Set<number>();
  const age: number[] = [];
  let cells = 0,
    collision = 0,
    subduction = 0,
    ridge = 0,
    thickest = 0,
    volcanic = 0;
  finite(status, name);
  finite(snapshot.spins, name);
  check(
    status.time === snapshot.time && status.plates === active.size,
    name + " inconsistent status",
  );
  snapshot.forEachCell((cell, [, y]) => {
    cells++;
    finite(cell, name);
    check(active.has(cell.plate), name + " invalid owner " + cell.plate);
    owners.add(cell.plate);
    check(cell.age >= 0 && cell.crustKm >= 0, name + " negative age or crust");
    if (cell.continent) continentalOwners.add(cell.plate);
    else age.push(cell.age);
    // On x=0 the opposed z rotations close on the -y side and open on +y.
    if (y < -0.6 && cell.squeeze > 0) {
      if (cell.cause === CAUSE_COLLISION) collision++;
      if (cell.cause === CAUSE_UNDER_CONTINENT) subduction++;
      thickest = Math.max(thickest, cell.crustKm);
    }
    if (y > 0.6 && !cell.continent && cell.age <= snapshot.time) ridge++;
    volcanic = Math.max(volcanic, cell.volcanic);
  });
  check(cells === hexCellCount(LEVEL), name + " missing cells");
  check(owners.size === active.size, name + " active plate without cells");
  age.sort((a, b) => a - b);
  return {
    continentalPlates: continentalOwners.size,
    collision,
    subduction,
    ridge,
    thickest,
    volcanic,
    seaAgeMyr: age.length ? [age[0], age[Math.floor(age.length / 2)], age.at(-1)] : null,
  };
}

function signature(snapshot: Snapshot) {
  const columns: Column[] = [];
  snapshot.forEachCell((cell) => columns.push(cell));
  return JSON.stringify([snapshot.time, snapshot.spins, columns]);
}

/** Delay delivery of the real census until after reset in this isolated browser. */
async function resetDuringCensus(sim: PlateSim, renderer: WebGPURenderer) {
  sim.reset({ plates: 6, land: 0.3, seed: 42 });
  const mapped = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const map = GPUBuffer.prototype.mapAsync;
  GPUBuffer.prototype.mapAsync = async function (...args) {
    await map.apply(this, args);
    mapped.resolve();
    await resume.promise;
  };
  const batch = sim.runSteps(renderer, 24);
  try {
    await Promise.race([mapped.promise, batch]);
    check(sim.status().steps === 12, "Unexpected checkpoint timing");
    sim.reset({ plates: 8, land: 0.4, seed: 24 });
    const initial = JSON.stringify(sim.status());
    resume.resolve();
    await batch;
    check(JSON.stringify(sim.status()) === initial, "Retired census changed the new planet");
  } finally {
    GPUBuffer.prototype.mapAsync = map;
    resume.resolve();
  }
}

/** Hold a read across another batch, then reset before an outstanding read can resolve. */
async function replay(sim: PlateSim, renderer: WebGPURenderer) {
  const options = { plates: 6, land: 0.3, seed: 42 };
  sim.reset(options);
  await sim.runSteps(renderer, 12);
  const middle = signature(await sim.snapshot(renderer));
  await sim.runSteps(renderer, 12);
  const end = signature(await sim.snapshot(renderer));
  const status = JSON.stringify(sim.status());

  sim.reset(options, renderer);
  for (const [index, view] of (["tectonic", "elevation", "plates", "terrain"] as const).entries()) {
    sim.setView(view);
    sim.setRivers(index % 2 === 0);
    sim.setHillshade(index % 2 !== 0);
    sim.setBoundaries(index !== 2);
    sim.setJitter(index > 1);
    for (const share of [0.25, 0.5, 2.25]) await sim.advance(renderer, sim.stepYears() * share);
    sim.traceBoundaries(renderer);
  }
  const pending = sim.snapshot(renderer);
  const duplicate = sim.snapshot(renderer);
  check(pending === duplicate, "Same revision was read twice");
  await sim.runSteps(renderer, 5);
  await sim.runSteps(renderer, 7);
  check(signature(await pending) === middle, "Advancing changed a pending snapshot");
  check(JSON.stringify(sim.status()) === status, "Observation changed dynamics");
  const old = sim.snapshot(renderer);
  const inspection = sim.inspect(renderer, sim.pick([1, 0, 0])).then(
    () => false,
    (error) => error instanceof Error && error.message.includes("Planet changed"),
  );
  sim.reset({ ...options, seed: 24 });
  const replacement = await sim.snapshot(renderer);
  const result = await old;
  check(
    result.revision?.planet !== replacement.revision?.planet,
    "Reset reused the planet revision",
  );
  check(signature(result) === end, "Reset or view settings changed the previous snapshot");
  check(await inspection, "Stale inspection returned for the new planet");
  check(replacement.time === 0 && sim.status().steps === 0, "Stale read advanced the new planet");
}

/** Small fixtures exercise real GPU passes and the normal twelve-step event barrier. */
export async function runScenarios(renderer: WebGPURenderer, storageBuffers: number) {
  const sim = createPlateSim(LEVEL, {}, storageBuffers);
  const results: Record<string, object> = {};
  async function run(name: string, setup: ScenarioSetup, steps: number) {
    sim.resetScenario(setup);
    const initial = await sim.measure(renderer);
    await sim.runSteps(renderer, steps);
    const snapshot = await sim.snapshot(renderer);
    const measurements = await sim.measure(renderer);
    finite(measurements, name);
    const counts = summarize(sim, snapshot, name);
    const { plates, welds, accounts } = sim.status();
    // Compare crust and sediment by mass, including both signed accounts.
    // Volcanic deposits have a separate source and are measured separately.
    const volumePerHeight = (snapshot.cellAreaKm2 * CRUST_KM_PER_HEIGHT) / 1e6;
    const accountedCrust =
      measurements.crustVolume +
      (measurements.sedimentVolume * SEDIMENT_DENSITY) / CRUST_DENSITY +
      (accounts.crust + accounts.arcs / SEDIMENT_PER_CRUST) * volumePerHeight;
    const drift = accountedCrust - initial.crustVolume;
    // The fixed-point ledger and sediment still in transit leave a residual.
    // Flag even one percent drift in these short, initially sediment-free runs.
    check(Math.abs(drift) <= initial.crustVolume * 0.01, name + " lost or created crust");
    results[name] = {
      steps,
      welds,
      accounts,
      initialCrust: initial.crustVolume,
      crustResidual: drift,
      ...measurements,
      ...counts,
    };
    return { snapshot, drift, measurements, counts, plates, welds };
  }

  try {
    const stationary = await run("stationary", { plates: STILL, paint: continents }, 12);
    check(stationary.drift === 0, "Stationary crust changed");
    stationary.snapshot.forEachCell((cell, [x]) => {
      check(cell.plate === (x < 0 ? 0 : 1), "Stationary plate drifted");
    });
    const collision = await run("collision", { plates: opposed(0.007), paint: continents }, 24);
    check(
      collision.counts.collision > 0 && collision.counts.thickest > 38,
      "No continental thickening",
    );
    const subduction = await run(
      "subduction",
      {
        plates: opposed(0.007),
        paint: ([x]) => (x < 0 ? { plate: 0, age: 120 } : { plate: 1, crustKm: 38 }),
      },
      24,
    );
    check(
      subduction.counts.subduction > 0 && subduction.counts.volcanic > 0,
      "No slab or volcanic arc under the continent",
    );
    const divergent = await run("spreading", { plates: opposed(0.007), paint: sea }, 24);
    check(divergent.counts.ridge > 0, "No young sea floor at opening ridge");
    const sliding = await run(
      "transform",
      {
        plates: [{ spin: [0.007, 0, 0] }, { spin: [-0.007, 0, 0] }],
        paint: sea,
      },
      24,
    );
    // The hex grid introduces small steps along an otherwise straight fault.
    // A transform should create at least an order of magnitude less floor.
    check(
      sliding.counts.ridge * 10 < divergent.counts.ridge,
      "Transform fault behaves like a ridge",
    );

    const hotspot = await run(
      "hotspot",
      {
        plates: [{ spin: [0, 0, 0.01] }],
        paint: () => ({ plate: 0, age: 100 }),
        hotspots: [
          [1, 0, 0],
          [0, 1, 0],
          [-1, 0, 0],
          [0, -1, 0],
        ],
      },
      24,
    );
    check(hotspot.counts.volcanic > 0, "No volcanic rock above hotspots");

    const welding = await run(
      "welding",
      {
        plates: opposed(0.0003),
        paint: continents,
        dynamics: { rifting: true },
      },
      48,
    );
    check(welding.welds === 1 && welding.plates === 1, "Continents did not weld");
    const rift = await run(
      "rifting",
      {
        plates: STILL,
        paint: ([x]) => (x < 0 ? { plate: 0, crustKm: 38 } : { plate: 1, age: 0 }),
        dynamics: { rifting: true },
      },
      132,
    );
    check(
      rift.plates > 2 && rift.counts.continentalPlates > 1 && rift.measurements.plateSpeed.max > 0,
      "Strained continent did not rift",
    );

    const capture = await run(
      "capture",
      {
        plates: STILL,
        paint: ([x]) => ({ plate: x < 0 || x > 0.99 ? 0 : 1, crustKm: 38 }),
      },
      12,
    );
    check(
      capture.snapshot.at([1, 0, 0]).plate === 1 && capture.snapshot.at([-1, 0, 0]).plate === 0,
      "Detached cap was not captured",
    );
    check(capture.drift === 0, "Changing ownership created or removed rock");
    // A larger cap exceeds the capture threshold and becomes independent.
    const parting = await run(
      "parting",
      {
        plates: STILL,
        paint: ([x]) => ({ plate: x < 0 || x > 0.9 ? 0 : 1, crustKm: 38 }),
        dynamics: { rifting: true },
      },
      12,
    );
    check(
      parting.plates === 3 && parting.snapshot.at([1, 0, 0]).plate === 2,
      "Large fragment did not form an independent plate",
    );
    check(parting.drift === 0, "Giving the fragment a plate changed its rock");
    await replay(sim, renderer);
    await resetDuringCensus(sim, renderer);
    return { level: LEVEL, storageBuffers, results, replay: true };
  } finally {
    sim.dispose();
  }
}
