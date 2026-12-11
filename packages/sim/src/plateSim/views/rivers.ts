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
  select,
  smoothstep,
  uint,
  vec3,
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

/** How wide a great river is drawn, in cells: far wider than it is, as every map draws them. */
const WIDEST = 0.14;
/** A bend is drawn as this many straight pieces. */
const PIECES = 4;

/**
 * Rivers drawn over a view, wider and stronger the larger the basin.
 *
 * The simulation knows a river only as a chain of cells, each draining to
 * the next (`systems/grade.ts`). Joined centre to centre that is a line
 * with a corner at every cell, so each cell on a river draws the bends
 * that pass through it instead: for each cell beside it that drains into
 * it, a curve from half way to that cell, round its own centre, to half
 * way to the cell it drains to. Every bend lies within half a cell of
 * the cell that draws it, so none is missed, and bends meet end to end
 * running the same way: a river is one unbroken smooth line and a
 * tributary joins it at a point. A cell nothing drains into draws its
 * river from its own centre. Width goes as the square root of the basin,
 * as a river's does with its flow, and changes evenly along each bend.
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
  const sizeOf = (basin: Node) => clamp(basin.div(GREAT_RIVER), 0, 1).sqrt();
  const here = sample.direction;
  // The bend from `start` round `round` to `end`, `from` wide at its start and `to` at its end.
  const bend = (start: Node, round: Node, end: Node, from: Node, to: Node) => {
    // How far the place is from the curve, taken as a few straight
    // pieces end to end, each of which can be measured exactly.
    const far = float(1e9).toVar();
    const t = float(0).toVar();
    const point = (at: number) =>
      start
        .mul((1 - at) * (1 - at))
        .add(round.mul(2 * at * (1 - at)))
        .add(end.mul(at * at));
    // A copy: `start` may be a cell's own centre, which must not be moved.
    const from0 = vec3(start).toVar();
    for (let piece = 0; piece < PIECES; piece++) {
      const to0 = point((piece + 1) / PIECES).toVar();
      const run = to0.sub(from0).toVar();
      const along = clamp(dot(here.sub(from0), run).div(max(dot(run, run), 1e-20)), 0, 1).toVar();
      const away = length(here.sub(from0).sub(run.mul(along))).toVar();
      If(away.lessThan(far), () => {
        far.assign(away);
        t.assign(along.add(piece).div(PIECES));
      });
      from0.assign(to0);
    }
    const off = far.div(world.cellAngle);
    const size = mix(from, to, t).toVar();
    const half = max(size.mul(WIDEST), pixel).mul(0.5);
    const edge = max(pixel.mul(0.5), 1e-4);
    const cover = smoothstep(half.add(edge), half.sub(edge), off);
    strength.assign(max(strength, cover.mul(size.mul(0.6).add(0.4))));
  };
  If(sample.land.and(world.uniforms.rivers.greaterThan(0.5)), () => {
    // The six cells nearest the place: a bend is within half a cell or
    // so of the cell that draws it. (The twelve of the surface would
    // double the cost of every pixel of land for nothing seen.)
    for (const cell of sample.cells.slice(0, 6)) {
      const record = grade.read.element(cell.slot).toVar();
      const basin = record.y.mul(grade.cellArea).toVar();
      // Most land has no river: only a cell with nearly a river's basin
      // is looked into further. (Half, as a cell's count can lag the
      // river running into it while the land is changing.)
      If(basin.greaterThan(SMALLEST_RIVER / 2), () => {
        // Where the cell drains nowhere (a hollow not yet full) its river ends at it.
        const end = select(
          record.z.greaterThanEqual(0),
          cell.site.add(world.jitterNodes.jitteredCenter(cellOf(uint(max(record.z, 0))))).mul(0.5),
          cell.site,
        ).toVar();
        const fed = float(0).toVar();
        world.forEachNeighbour(cellOf(cell.slot), (neighbour) => {
          const theirs = grade.read.element(neighbour).toVar();
          const theirBasin = theirs.y.mul(grade.cellArea).toVar();
          If(theirs.z.equal(float(cell.slot)).and(theirBasin.greaterThan(SMALLEST_RIVER)), () => {
            fed.assign(1);
            const start = world.jitterNodes
              .jitteredCenter(cellOf(neighbour))
              .add(cell.site)
              .mul(0.5)
              .toVar();
            // Basins are counted a cell further each step, so while the land
            // is changing a cell's count can lag the river running into
            // it: the river is never drawn smaller than what feeds it.
            const from = sizeOf(theirBasin).toVar();
            bend(start, cell.site, end, from, max(from, sizeOf(basin)));
          });
        });
        If(fed.lessThan(0.5).and(basin.greaterThan(SMALLEST_RIVER)), () => {
          const size = sizeOf(basin).toVar();
          bend(cell.site, cell.site.add(end).mul(0.5), end, size, size);
        });
      });
    }
  });
  return mix(color, rgb(0x2f7fd0), strength);
}
