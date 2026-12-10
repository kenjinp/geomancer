import {
  If,
  clamp,
  dot,
  float,
  fwidth,
  int,
  ivec2,
  length,
  max,
  mix,
  smoothstep,
  uint,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { rgb } from "../crust";
import type { Grade } from "../systems/grade";
import type { World } from "../world";
import type { Sample } from "./sample";

/** A river is drawn once this much land drains through a cell, in square km, */
const SMALLEST_RIVER = 8_000;
/** and at full strength from this much. */
const GREAT_RIVER = 150_000;

/** A river's width on the map, in cells: from the smallest drawn to a great one. */
const NARROWEST = 0.07;
const WIDEST = 0.3;

/**
 * Rivers drawn over a view: a line from each cell on land that enough
 * land drains through (`systems/grade.ts`) to the cell it drains to,
 * wider and stronger the larger the basin. The simulation knows a river
 * only as that chain of cells; its bends between them are the wander of
 * `sample.wandered`. Returns `color` with the rivers on it.
 */
export function drawRivers(world: World, grade: Grade, sample: Sample, color: Node): Node {
  const strength = float(0).toVar();
  // A pixel's size in cells: a river is never drawn thinner than one, and its edge is one soft.
  const pixel = length(fwidth(sample.direction)).div(world.cellAngle).toVar();
  If(sample.land.and(world.uniforms.rivers.greaterThan(0.5)), () => {
    const here = sample.wandered;
    for (const cell of world.jitterNodes.surfaceCells(sample.direction)) {
      const record = grade.read.element(cell.slot).toVar();
      const basin = record.y.mul(grade.cellArea).toVar();
      If(basin.greaterThan(SMALLEST_RIVER).and(record.z.greaterThanEqual(0)), () => {
        const size = smoothstep(SMALLEST_RIVER, GREAT_RIVER, basin).toVar();
        const next = uint(record.z).toVar();
        const mouth = world.jitterNodes.jitteredCenter(
          ivec2(
            int(next.mod(uint(world.width))).sub(world.n),
            int(next.div(uint(world.width))).sub(world.n),
          ),
        );
        // How far the place is from the stretch of river between the two cells.
        const run = mouth.sub(cell.site).toVar();
        const along = clamp(dot(here.sub(cell.site), run).div(max(dot(run, run), 1e-20)), 0, 1);
        const off = length(here.sub(cell.site).sub(run.mul(along))).div(world.cellAngle);
        const half = max(mix(NARROWEST, WIDEST, size), pixel).mul(0.5);
        const edge = max(pixel.mul(0.5), 1e-4);
        const cover = smoothstep(half.add(edge), half.sub(edge), off);
        strength.assign(
          max(
            strength,
            cover.mul(size.mul(0.6).add(0.4)).mul(cell.spread.greaterThan(0).select(1, 0)),
          ),
        );
      });
    }
  });
  return mix(color, rgb(0x2f7fd0), strength);
}
