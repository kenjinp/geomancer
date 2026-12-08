import { hexHash, hexLocate, octDecode, octEncode } from "@geomancer/hex";

/**
 * How far a cell's drawn centre may move, in lattice steps per coordinate,
 * at full jitter (so ±0.20). It must stay small enough that a pixel's nearest
 * jittered centre is one of the six candidates in `jitterCandidates`.
 *
 * The limit is measured rather than derived, against an exhaustive search
 * over points weighted towards poles and seams:
 *
 * - ±0.20: no misses in 6 million points (levels 7, 10 and 12);
 * - ±0.225: 3 misses in 6 million, all at levels 10 and 12;
 * - ±0.25: a few per 400,000 at level 10.
 *
 * A miss is one sliver of pixels drawn as the neighbouring cell, so 0.4 is
 * the largest range that showed none.
 */
const JITTER_RANGE = 0.4;

/**
 * Jittered centre of a cell as a unit direction: the lattice point nudged by
 * a pseudo-random offset taken from the cell's hash. The shader computes the
 * same point from the same hash.
 */
export function jitteredCenter(
  i: number,
  j: number,
  level: number,
  amount: number,
  out: number[],
): number[] {
  const n = 2 ** level;
  const hash = hexHash(i, j, level);
  const scale = JITTER_RANGE * amount;
  const rawU = (i + ((hash & 0xffff) / 65536 - 0.5) * scale) / n;
  const rawV = (j + ((hash >>> 16) / 65536 - 0.5) * scale) / n;
  // Past the outer edge of the square the map folds back on itself.
  const overU = Math.abs(rawU) > 1;
  const overV = Math.abs(rawV) > 1;
  const u = overU ? Math.sign(rawU) * (2 - Math.abs(rawU)) : rawU;
  const v = overV ? Math.sign(rawV) * (2 - Math.abs(rawV)) : rawV;
  octDecode(overV ? -u : u, overU ? -v : v, out);
  return out;
}

/**
 * The six cells whose jittered centre could be nearest to a point: the three
 * corners of the lattice triangle containing it (its triad), plus the far
 * corner of each of the three triangles sharing an edge with that one.
 *
 * Written against the folded lattice so that it is the same handful of
 * integer operations in the shader. Writes six `(i, j)` pairs.
 */
function jitterCandidates(u: number, v: number, level: number, out: Int32Array): void {
  const n = 2 ** level;
  const q = Math.abs(u) * n;
  const r = Math.abs(v) * n;
  const fq = Math.min(Math.floor(q), n - 1);
  const fr = Math.min(Math.floor(r), n - 1);
  const upper = q - fq + (r - fr) >= 1;
  const su = u < 0 ? -1 : 1;
  const sv = v < 0 ? -1 : 1;
  const write = (slot: number, a: number, b: number, signU: number, signV: number) => {
    out[slot * 2] = (b === n ? a : signU * a) | 0;
    out[slot * 2 + 1] = (a === n ? b : signV * b) | 0;
  };
  // The triangle's corners: one on the diagonal, one to the right, one above.
  const cornerA = upper ? fq + 1 : fq;
  const cornerB = upper ? fr + 1 : fr;
  write(0, cornerA, cornerB, su, sv);
  write(1, fq + 1, fr, su, sv);
  write(2, fq, fr + 1, su, sv);
  // Far corner across the diagonal edge: always inside the same quadrant.
  write(3, upper ? fq : fq + 1, upper ? fr : fr + 1, su, sv);
  // Far corners across the other two edges. When that edge lies on an axis or
  // on the folded outer edge, the lattice beyond it is a mirror image, so the
  // far corner is the mirror of the near one: same numbers, one sign flipped.
  const acrossA = upper ? fq + 2 : fq + 1;
  const acrossB = upper ? fr : fr - 1;
  if (acrossB < 0) write(4, fq, fr + 1, su, -sv);
  else if (acrossA > n) write(4, fq, fr + 1, su, -sv);
  else write(4, acrossA, acrossB, su, sv);
  const aboveA = upper ? fq : fq - 1;
  const aboveB = upper ? fr + 2 : fr + 1;
  if (aboveA < 0) write(5, fq + 1, fr, -su, sv);
  else if (aboveB > n) write(5, fq + 1, fr, -su, sv);
  else write(5, aboveA, aboveB, su, sv);
}

/**
 * The cell a direction belongs to when cells are drawn jittered: the cell
 * whose {@link jitteredCenter} is nearest. With `amount` 0 this is plain
 * `hexLocate`. Mirrors `locate` in the shader, so picking matches the picture.
 */
export function locateJittered(
  x: number,
  y: number,
  z: number,
  level: number,
  amount: number,
  out: number[],
): number[] {
  if (amount <= 0) {
    hexLocate(x, y, z, level, out);
    return out;
  }
  const uv = octEncode(x, y, z, [0, 0]);
  const candidates = new Int32Array(12);
  jitterCandidates(uv[0], uv[1], level, candidates);
  const length = Math.hypot(x, y, z);
  const site = [0, 0, 0];
  let best = Number.NEGATIVE_INFINITY;
  for (let n = 0; n < 6; n++) {
    jitteredCenter(candidates[n * 2], candidates[n * 2 + 1], level, amount, site);
    const closeness = (site[0] * x + site[1] * y + site[2] * z) / length;
    if (closeness > best) {
      best = closeness;
      out[0] = candidates[n * 2];
      out[1] = candidates[n * 2 + 1];
    }
  }
  return out;
}
