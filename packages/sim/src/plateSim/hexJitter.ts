import { hexCellCount } from "@geomancer/hex";
import { hexHash, octDecode, octEncode } from "@geomancer/hex/tsl";
import {
  Fn,
  abs,
  clamp,
  dot,
  exp,
  float,
  floor,
  int,
  ivec2,
  max,
  min,
  select,
  sign,
  uint,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";

/** Jitter of a cell centre, in cells: the playground's ±20%. */
const JITTER_RANGE = 0.4;
/** How quickly a cell's weight falls off with distance when blending. */
const BLEND_SHARPNESS = 4;
/**
 * How far a cell's share of the continuous surface reaches, in cells
 * counted along the grid (`surfaceCells`). No cell outside the twelve is
 * nearer than this to any point of the triangle, so a cell's share is
 * nothing by the time it leaves the twelve and the surface has no steps.
 */
const SURFACE_REACH = 1.5;

export type JitteredCell = { slot: Node; weight: Node; site: Node };
/** A cell with its share of the continuous surface at a point (`spread`). */
export type SurfaceCell = JitteredCell & { spread: Node };

/**
 * Shader helpers for reading per-cell buffers without the hex lattice
 * showing through. Buffers are indexed by slot: `i + n + (j + n) * (2n + 1)`.
 */
export function createHexJitter(level: number) {
  const n = 2 ** level;
  const width = 2 * n + 1;
  const cellAngle = Math.sqrt((4 * Math.PI) / hexCellCount(level));
  const slotOfCell = (cell: Node) => uint(cell.x.add(n)).add(uint(cell.y.add(n)).mul(uint(width)));

  /**
   * Centre of a cell, nudged by up to a fifth of a cell in a direction taken
   * from the cell's hash: the jittered grid of the hex playground. Blending
   * and drawing from these centres instead of the true ones is what keeps
   * the regular lattice from showing through.
   */
  const jitteredCenter = Fn(([cell]: [Node]) => {
    const c = ivec2(cell).toVar();
    const hash = hexHash(c, int(level)).toVar();
    const offset = vec2(float(hash.bitAnd(uint(0xffff))), float(hash.shiftRight(uint(16))))
      .div(65536)
      .sub(0.5)
      .mul(JITTER_RANGE);
    const raw = vec2(c).add(offset).div(n).toVar();
    // A nudge past the edge of the square folds back in, like the cells do.
    const overU = abs(raw.x).greaterThan(1);
    const overV = abs(raw.y).greaterThan(1);
    const u = select(overU, sign(raw.x).mul(float(2).sub(abs(raw.x))), raw.x);
    const v = select(overV, sign(raw.y).mul(float(2).sub(abs(raw.y))), raw.y);
    return octDecode(vec2(select(overV, u.negate(), u), select(overU, v.negate(), v)));
  }).setLayout({
    name: `tectonicJitteredCenter${level}`,
    type: "vec3",
    inputs: [{ name: "cell", type: "ivec2" }],
  });

  /** The cells around a point: six, or with `ring` the twelve of `surfaceCells`. */
  const cellsAround = (direction: Node, ring: boolean): SurfaceCell[] => {
    const uv = octEncode(direction).toVar();
    const q = abs(uv.x).mul(n).toVar();
    const r = abs(uv.y).mul(n).toVar();
    const fq = min(int(floor(q)), int(n - 1)).toVar();
    const fr = min(int(floor(r)), int(n - 1)).toVar();
    const upper = select(
      q
        .sub(float(fq))
        .add(r.sub(float(fr)))
        .greaterThanEqual(1),
      int(1),
      int(0),
    ).toVar();
    const su = select(uv.x.lessThan(0), int(-1), int(1)).toVar();
    const sv = select(uv.y.lessThan(0), int(-1), int(1)).toVar();
    const fold = (a: Node, b: Node, signU: Node, signV: Node) =>
      ivec2(select(b.equal(n), a, signU.mul(a)), select(a.equal(n), b, signV.mul(b)));
    const acrossA = fq.add(1).add(upper).toVar();
    const acrossB = fr.sub(1).add(upper).toVar();
    const acrossMirrored = acrossB.lessThan(0).or(acrossA.greaterThan(n));
    const aboveA = fq.sub(1).add(upper).toVar();
    const aboveB = fr.add(1).add(upper).toVar();
    const aboveMirrored = aboveA.lessThan(0).or(aboveB.greaterThan(n));
    // A cell given by where it would lie if this quarter's lattice went on
    // past its edges. Past an edge the lattice is the mirror image of
    // itself, so the cell is the reflection of that place in the edge; a
    // place past two edges at once (by a corner of the octahedron) is left
    // out (`w` 0).
    const beyond = (a: Node, b: Node) => {
      const low = a.lessThan(0);
      const left = b.lessThan(0);
      const high = a.greaterThan(n);
      const right = b.greaterThan(n);
      const ra = select(
        low,
        a.negate(),
        select(left, a.add(b), select(high, int(2 * n).sub(a), select(right, a.add(b).sub(n), a))),
      ).toVar();
      const rb = select(
        low,
        b.add(a),
        select(
          left,
          b.negate(),
          select(high, b.add(a).sub(n), select(right, int(2 * n).sub(b), b)),
        ),
      ).toVar();
      const inside = ra
        .greaterThanEqual(0)
        .and(rb.greaterThanEqual(0))
        .and(ra.lessThanEqual(n))
        .and(rb.lessThanEqual(n));
      const signU = select(low.or(right), su.negate(), su);
      const signV = select(left.or(high), sv.negate(), sv);
      return {
        cell: fold(clamp(ra, 0, n), clamp(rb, 0, n), signU, signV),
        inside: select(inside, float(1), float(0)),
        a,
        b,
      };
    };
    // The six more that, with the six below, are every cell beside a
    // corner of the triangle: (lower triangle | upper triangle).
    const further = [
      beyond(fq.sub(1).add(upper.mul(3)), fr.add(upper)),
      beyond(fq.add(upper), fr.sub(1).add(upper.mul(3))),
      beyond(fq.add(2), fr.sub(1)),
      beyond(fq.add(2).sub(upper), fr.sub(upper)),
      beyond(fq.sub(upper), fr.add(2).sub(upper)),
      beyond(fq.sub(1), fr.add(2)),
    ];
    const candidates = [
      fold(fq.add(upper), fr.add(upper), su, sv),
      fold(fq.add(1), fr, su, sv),
      fold(fq, fr.add(1), su, sv),
      fold(fq.add(1).sub(upper), fr.add(1).sub(upper), su, sv),
      select(acrossMirrored, fold(fq, fr.add(1), su, sv.negate()), fold(acrossA, acrossB, su, sv)),
      select(aboveMirrored, fold(fq.add(1), fr, su.negate(), sv), fold(aboveA, aboveB, su, sv)),
    ];
    // Where each of the six would lie on this quarter's lattice, as for `beyond`.
    const places: [Node, Node][] = [
      [fq.add(upper), fr.add(upper)],
      [fq.add(1), fr],
      [fq, fr.add(1)],
      [fq.add(1).sub(upper), fr.add(1).sub(upper)],
      [acrossA, acrossB],
      [aboveA, aboveB],
    ];
    const all = [
      ...candidates.map((cell, k) => ({
        cell,
        inside: float(1),
        a: places[k][0],
        b: places[k][1],
      })),
      ...(ring ? further : []),
    ];
    return all.map((candidate) => {
      const cell = candidate.cell.toVar();
      const site = jitteredCenter(cell).toVar();
      const toSite = site.sub(direction).toVar();
      const apart = dot(toSite, toSite)
        .div(cellAngle * cellAngle)
        .toVar();
      // A Gaussian about half a cell wide: the nearest centre dominates, and a
      // cell too far away to be among the six would weigh next to nothing.
      const weight = exp(apart.mul(-BLEND_SHARPNESS)).toVar();
      // Its share of the surface goes by how far off it is along the
      // grid, not over the ground: the grid's cells are squeezed in
      // places, and there a cell outside the twelve can be nearer over
      // the ground than one inside. Along the grid the six ways to a
      // neighbour are all one cell long.
      const dq = q.sub(float(candidate.a)).toVar();
      const dr = r.sub(float(candidate.b)).toVar();
      const along = dq.mul(dq).add(dq.mul(dr)).add(dr.mul(dr));
      const near = max(float(1).sub(along.div(SURFACE_REACH * SURFACE_REACH)), 0).toVar();
      const spread = near.mul(near).mul(near).mul(candidate.inside).toVar();
      return { slot: slotOfCell(cell).toVar(), weight, spread, site };
    });
  };

  /**
   * The six cells around a point (the three corners of its lattice triangle
   * and the three cells across its edges), each with a weight that falls off
   * with distance from the cell's jittered centre. Call inside a `Fn`.
   */
  const jitteredCells = (direction: Node): JitteredCell[] => cellsAround(direction, false);

  /**
   * The twelve cells whose heights make up the continuous surface at a
   * point: every cell beside a corner of its lattice triangle. Each has a
   * `spread`, its share of the surface there, wide enough that the surface
   * is smooth through every cell and across every edge; the first six are
   * `jitteredCells`, with the same `weight` for finding the nearest.
   */
  const surfaceCells = (direction: Node): SurfaceCell[] => cellsAround(direction, true);

  /** Centre of a cell where the grid has it, not nudged. */
  const center = (cell: Node) => octDecode(vec2(cell).div(n));
  return { jitteredCells, surfaceCells, jitteredCenter, center, slotOfCell, cellAngle };
}
