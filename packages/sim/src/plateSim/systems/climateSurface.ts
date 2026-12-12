import { hexLocate } from "@geomancer/hex";
import { graph, task } from "@hello-terrain/work";
import { Fn, If, float, instanceIndex, max, storage, uint } from "three/tsl";
import type { WebGPURenderer } from "three/webgpu";
import {
  CLIMATE_HEIGHT,
  CLIMATE_WIDTH,
  SURFACE_SAMPLES,
  surfaceDirection,
} from "../../climate/surface";
import { LAND_METRES } from "../constants";
import { elevationOf } from "../crust";
import { createReadbacks } from "../readbacks";
import type { ClimateSurface, Clock } from "../types";
import type { CrustBuffers, World } from "../world";

const SQUARES = CLIMATE_WIDTH * CLIMATE_HEIGHT;
type Inputs = CrustBuffers & Pick<World, "resources" | "fault" | "level" | "n" | "width">;

/**
 * The grid does not move when the crust does. Resolve the 64,800 addresses
 * once per engine, in double precision just like snapshot.at(). Recomputing
 * spherical coordinates in f32 can pick a different hex at an edge.
 */
function sampleSlots({ level, n, width }: Inputs) {
  const slots = new Uint32Array(SQUARES * SURFACE_SAMPLES);
  const cell = [0, 0];
  for (let square = 0; square < SQUARES; square++) {
    for (let sample = 0; sample < SURFACE_SAMPLES; sample++) {
      const [x, y, z] = surfaceDirection(square, sample);
      hexLocate(x, y, z, level, cell);
      slots[square * SURFACE_SAMPLES + sample] = cell[0] + n + (cell[1] + n) * width;
    }
  }
  return slots;
}

/** One thread per climate square. Only the two planes consumed by the solver cross to the CPU. */
export function createClimateSurface(world: Inputs) {
  const slots = storage(
    world.resources.buffer("climateSlots", sampleSlots(world), 1),
    "uint",
    SQUARES * SURFACE_SAMPLES,
  ).toReadOnly();
  const attribute = world.resources.buffer("climateSurface", new Float32Array(SQUARES * 2), 1);
  const output = storage(attribute, "float", SQUARES * 2);
  const pass = Fn(() => {
    const square = uint(instanceIndex).toVar();
    const first = square.mul(uint(SURFACE_SAMPLES)).toVar();
    const count = float(0).toVar();
    const high = float(0).toVar();
    for (let sample = 0; sample < SURFACE_SAMPLES; sample++) {
      const slot = slots.element(first.add(uint(sample))).toVar();
      const elevation = elevationOf(
        world.rest.read[0].element(slot),
        world.crust.read[0].element(slot),
        world.tag.read[0].element(slot),
        world.fault.read.element(slot).z,
      ).toVar();
      If(elevation.greaterThan(0), () => {
        count.addAssign(1);
        high.addAssign(elevation);
      });
    }
    output.element(square).assign(count.div(SURFACE_SAMPLES));
    output.element(square.add(uint(SQUARES))).assign(high.mul(LAND_METRES).div(max(count, 1)));
  })()
    .compute(SQUARES)
    .setName(`plateSimClimateSurface${world.level}`);

  const reads = createReadbacks<ClimateSurface>();
  return {
    read(renderer: WebGPURenderer, { time, planet, steps }: Clock) {
      return reads.read(renderer, planet, steps, async () => {
        // Give each outstanding revision its own Work run. Submit the copy
        // alongside the pass, before yielding to another step or reset.
        const schedule = graph();
        const extract = task((_get, work) =>
          work(async () => {
            renderer.compute(pass);
            const values = new Float32Array(
              await world.resources.staging.read(renderer, attribute),
            );
            return {
              width: CLIMATE_WIDTH,
              height: CLIMATE_HEIGHT,
              land: values.subarray(0, SQUARES),
              metres: values.subarray(SQUARES),
            };
          }),
        )
          .displayName("climateSurface")
          .cache("none");
        schedule.add(extract);
        let failure: unknown;
        schedule.on("task:error", (event) => {
          failure = event.error;
        });
        try {
          const report = await schedule.run();
          if (report.status !== "ok")
            throw failure ?? new Error("Climate surface " + report.status);
          return { time, revision: { planet, step: steps }, surface: schedule.get(extract) };
        } finally {
          schedule.dispose();
        }
      });
    },
    dispose: () => pass.dispose(),
  };
}
