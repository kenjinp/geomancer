import { hexCellCount } from "@geomancer/hex";
import { hexHash, octDecode, octEncode } from "@geomancer/hex/tsl";
import {
  Fn,
  abs,
  dot,
  exp,
  float,
  floor,
  int,
  ivec2,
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

export type JitteredCell = { slot: Node; weight: Node; site: Node };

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

  /**
   * The six cells around a point (the three corners of its lattice triangle
   * and the three cells across its edges), each with a weight that falls off
   * with distance from the cell's jittered centre. Call inside a `Fn`.
   */
  const jitteredCells = (direction: Node): JitteredCell[] => {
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
    const candidates = [
      fold(fq.add(upper), fr.add(upper), su, sv),
      fold(fq.add(1), fr, su, sv),
      fold(fq, fr.add(1), su, sv),
      fold(fq.add(1).sub(upper), fr.add(1).sub(upper), su, sv),
      select(acrossMirrored, fold(fq, fr.add(1), su, sv.negate()), fold(acrossA, acrossB, su, sv)),
      select(aboveMirrored, fold(fq.add(1), fr, su.negate(), sv), fold(aboveA, aboveB, su, sv)),
    ];
    return candidates.map((candidate) => {
      const cell = candidate.toVar();
      const site = jitteredCenter(cell).toVar();
      const toSite = site.sub(direction).toVar();
      // A Gaussian about half a cell wide: the nearest centre dominates, and a
      // cell too far away to be among the six would weigh next to nothing.
      const weight = exp(
        dot(toSite, toSite).mul(-BLEND_SHARPNESS / (cellAngle * cellAngle)),
      ).toVar();
      return { slot: slotOfCell(cell).toVar(), weight, site };
    });
  };

  return { jitteredCells, jitteredCenter, slotOfCell, cellAngle };
}
