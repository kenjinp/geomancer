import assert from "node:assert/strict";
import { test } from "vitest";
import { createReadbacks } from "../src/plateSim/readbacks";
import { surfaceOf } from "../src/climate/surface";
import { createPlateCore } from "@geomancer/sim/plateSim/core";
import type { WebGPURenderer } from "three/webgpu";

test("concurrent reads only share the same planet, step and device", async () => {
  const manager = createReadbacks<number>();
  const device = {};
  let calls = 0;
  const load = async () => ++calls;
  const read = (planet = 1, step = 0, d = device) => manager.read(d, planet, step, load);
  assert.deepEqual(
    await Promise.all([read(), read(), read(2), read(2, 1), read(2, 1, {})]),
    [1, 1, 2, 3, 4],
  );
  assert.equal(await read(), 5);
  assert.equal(manager.stats().shared, 1);
  await assert.rejects(
    manager.read(device, 1, 0, async () => {
      throw Error("failed");
    }),
  );
  assert.equal(await read(), 6);
});

test("surface adapter separates land fraction from land-only height", () => {
  const surface = surfaceOf({ at: ([, , z]) => ({ elevation: z > 0 ? 1500 : -1000 }) });
  assert.equal(surface.land[0], 1);
  assert.equal(surface.metres[0], 1500);
  assert.equal(surface.land.at(-1), 0);
  assert.equal(surface.metres.at(-1), 0);
});

test("a reset preserves its seed and isolates outstanding snapshot metadata", async () => {
  const sim = createPlateCore(4);
  try {
    const renderer = {} as WebGPURenderer; // A fresh layout has CPU buffers only.
    const options = { seed: 42, plates: 6, land: 0.3 };
    sim.reset(options);
    const first = sim.snapshot(renderer);
    const measurements = sim.measure(renderer);
    sim.reset({ ...options, seed: 24 });
    const different = await sim.snapshot(renderer);
    sim.reset(options);
    const replay = await sim.snapshot(renderer);
    const original = await first;
    assert.deepEqual(await measurements, await sim.measure(renderer));
    assert.notDeepEqual(different.spins, original.spins);
    assert.deepEqual(replay.spins, original.spins);
    assert.deepEqual(replay.at([1, 0, 0]), original.at([1, 0, 0]));
    assert.notEqual(original.revision?.planet, replay.revision?.planet);
    for (const key of ["boundaryLines", "climate", "probe"])
      assert.equal(sim.diagnostics().buffers[key], undefined);
  } finally {
    sim.dispose();
  }
});
