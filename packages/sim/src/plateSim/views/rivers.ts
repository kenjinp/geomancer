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
import type { ViewState as World } from "./state";
import type { Sample } from "./sample";

/** A river is drawn once this much land drains through a cell, in square km, */
const SMALLEST_RIVER = 8_000;
/** and at full strength from this much. */
const GREAT_RIVER = 150_000;

/** How wide a great river is drawn, in cells: far wider than it is, as every map draws them. */
const WIDEST = 0.14;

/**
 * Rivers drawn over a view, wider and stronger the larger the basin.
 *
 * The simulation knows a river only as a chain of cells, each draining to
 * the next (`systems/grade.ts`), and that is all that is drawn: a
 * straight line from each river cell's centre to the centre of the cell
 * it drains to, as wide as the square root of its basin, as a river's
 * width goes with its flow. The centres are the grid's own, not the
 * nudged ones the surface is drawn from: a line between two of those lies
 * along an edge of the grid's triangles, so a place on it always has the
 * cell that draws it among its six, where a line between nudged centres
 * strays out of them by its ends and would want twelve looked at.
 * Returns `color` with the rivers on it.
 */
export function drawRivers(world: World, grade: Grade, sample: Sample, color: Node): Node {
  const strength = float(0).toVar();
  // A pixel's size in cells: a river is never drawn thinner than one, and its edge is one soft.
  const pixel = length(fwidth(sample.direction)).div(world.cellAngle).toVar();
  const cellOf = (slot: Node) =>
    ivec2(
      int(slot.mod(uint(world.width))).sub(world.n),
      int(slot.div(uint(world.width))).sub(world.n),
    );
  const here = sample.direction;
  If(sample.land.and(world.uniforms.rivers.greaterThan(0.5)), () => {
    for (const cell of sample.cells.slice(0, 6)) {
      const record = grade.read.element(cell.slot).toVar();
      const basin = record.y.mul(grade.cellArea).toVar();
      // Most land has no river, and a hollow not yet full drains nowhere.
      If(basin.greaterThan(SMALLEST_RIVER).and(record.z.greaterThanEqual(0)), () => {
        const from = world.jitterNodes.center(cellOf(cell.slot)).toVar();
        const run = world.jitterNodes
          .center(cellOf(uint(record.z)))
          .sub(from)
          .toVar();
        const along = clamp(dot(here.sub(from), run).div(max(dot(run, run), 1e-20)), 0, 1);
        const off = length(here.sub(from).sub(run.mul(along))).div(world.cellAngle);
        const size = clamp(basin.div(GREAT_RIVER), 0, 1).sqrt().toVar();
        const half = max(size.mul(WIDEST), pixel).mul(0.5);
        const edge = max(pixel.mul(0.5), 1e-4);
        const cover = smoothstep(half.add(edge), half.sub(edge), off);
        strength.assign(max(strength, cover.mul(size.mul(0.6).add(0.4))));
      });
    }
  });
  return mix(color, rgb(0x2f7fd0), strength);
}
