/**
 * Hex-sphere core (CPU).
 *
 * A table-free hierarchical hexagonal grid on the unit sphere.
 *
 * ## How it works
 *
 * The sphere is unfolded onto the square `[-1, 1]²` with an equal-area
 * octahedral map (one `sqrt`, one division and a short polynomial — no
 * trigonometry). In that square every octant of the
 * sphere is a right triangle, and the triangular lattice of an octahedron
 * subdivided `N = 2^level` times becomes the plain integer lattice. A cell is
 * therefore just two integers:
 *
 *   `(i, j)` with `i, j ∈ [-N, N]`, at `level`
 *
 * - North pole is `(0, 0)`, the equator is the diamond `|i| + |j| = N`, and
 *   the south pole is the (identified) four corners `(±N, ±N)`.
 * - The outer edge of the square folds onto itself: `(N, j) ≡ (N, -j)` and
 *   `(i, N) ≡ (-i, N)`. {@link hexCanonical} picks one representative.
 * - Every cell is a hexagon except the 6 octahedron vertices (both poles and
 *   4 points on the equator), which are squares with 4 neighbours — the
 *   analogue of H3's 12 pentagons.
 * - All hexagons of a level have exactly the same area because the map is
 *   equal-area; the six squares have two thirds of it.
 * - The hierarchy is aperture 4: each level halves the spacing and parent
 *   lookup is a couple of bit operations.
 *
 * There are no faces, no lookup textures and no 64-bit ids, so the exact same
 * arithmetic runs in a fragment shader (see `./tsl`).
 *
 * All functions are allocation-free: results are written into caller-provided
 * `out` arrays.
 */

/** Finest supported level. `i`/`j` need `level + 2` bits. */
export const HEX_MAX_LEVEL = 20;

/**
 * Finest level to use for triad queries when the direction is a 32-bit float
 * (GPU). A float32 unit vector resolves ~1e-7 rad, which is under 1% of a
 * level-16 cell but eats the triad safety margin beyond that. Plain
 * `hexLocate` degrades gracefully instead: at level 18 about 1% of points
 * (those within rounding distance of a border) land in the adjacent cell.
 */
export const HEX_MAX_LEVEL_F32 = 16;

/**
 * `(2/π)·atan(t)` for `t ∈ [0, 1]` as an odd polynomial (max error 2.4e-8),
 * and `sin(π/2·x)` for `x ∈ [0, 1]` (max error 3.3e-9).
 *
 * The map deliberately does NOT use the platform's `atan`/`sin`/`cos`: WGSL
 * only guarantees ~5e-4 for them, which is hundreds of cells at fine levels.
 * Evaluating the same polynomials on CPU and GPU keeps the two in agreement
 * down to float rounding. `./tsl` imports these tables.
 */
export const HEX_ATAN_COEFFICIENTS = [
  0.6366193493864789, -0.2121844838379495, 0.12698377987692375, -0.08854507850228327,
  0.06138411161948869, -0.03559485661272948, 0.013918363632698006, -0.0025812094166028448,
];
export const HEX_SIN_COEFFICIENTS = [
  1.5707962900229828, -0.6459633598704679, 0.07968848054889288, -0.004672227926494979,
  0.00015082056287447505,
];

function oddPolynomial(x: number, coefficients: number[]): number {
  const x2 = x * x;
  let acc = coefficients[coefficients.length - 1];
  for (let k = coefficients.length - 2; k >= 0; k--) acc = acc * x2 + coefficients[k];
  return acc * x;
}

/** Lattice steps of the six neighbour directions in folded (|i|, |j|) space. */
const DIR_I = [1, 0, -1, -1, 0, 1];
const DIR_J = [0, 1, 1, 0, -1, -1];
/** Direction after mirroring across a line of constant |i| (resp. |j|). */
const MIRROR_I = [2, 1, 0, 5, 4, 3];
const MIRROR_J = [0, 5, 4, 3, 2, 1];
/**
 * Valid neighbour slots (bit k) of the square cells, indexed by
 * `(|i| == N) + 2 * (|j| == N)`. The other two slots repeat a valid one.
 */
const SINGULAR_SLOTS = [0b001111, 0b001111, 0b110011, 0b011011];

export type NumberArray = number[] | Int32Array | Float32Array | Float64Array;

/** Lattice resolution of a level: the octahedron edge is split into `N` steps. */
export function hexResolution(level: number): number {
  return 2 ** level;
}

/** Number of cells at a level: `4 N² + 2`. */
export function hexCellCount(level: number): number {
  const n = 2 ** level;
  return 4 * n * n + 2;
}

/**
 * Area of a cell on a sphere of the given radius.
 *
 * Every hexagon of a level has exactly the same area, `π r² / N²`. The six
 * square cells are smaller: four lattice triangles meet at them instead of
 * six, so they have two thirds of a hexagon's area. Pass `square = true` (or
 * `hexIsSingular(i, j, level)`) for those.
 */
export function hexCellArea(level: number, radius = 1, square = false): number {
  const n = 2 ** level;
  const hexagon = (Math.PI * radius * radius) / (n * n);
  return square ? (hexagon * 2) / 3 : hexagon;
}

/**
 * Nominal distance between neighbouring cell centres on a sphere of the given
 * radius (the spacing of a regular hexagon lattice with the mean cell area).
 * Real spacing varies with the map distortion: 0.74x–1.38x of this.
 */
export function hexSpacing(level: number, radius = 1): number {
  const meanArea = (4 * Math.PI * radius * radius) / hexCellCount(level);
  return Math.sqrt((2 * meanArea) / Math.sqrt(3));
}

// ---------------------------------------------------------------------------
// Sphere <-> square
// ---------------------------------------------------------------------------

/** `sqrt(1 - |z|)` of the normalized direction, precise at the poles. */
function octRadius(ax: number, ay: number, az: number): number {
  const planar = ax * ax + ay * ay;
  const len = Math.sqrt(planar + az * az);
  return Math.sqrt(planar / (len * (len + az)) || 0);
}

/** Fraction of the quarter turn: `(2/π)·atan2(ay, ax)` for `ax, ay >= 0`. */
function octTurn(ax: number, ay: number): number {
  const hi = ax > ay ? ax : ay;
  const turn = oddPolynomial(hi > 0 ? (ax > ay ? ay : ax) / hi : 0, HEX_ATAN_COEFFICIENTS);
  return ay > ax ? 1 - turn : turn;
}

/**
 * Equal-area octahedral map: unit direction -> `(u, v)` in `[-1, 1]²`.
 * The direction does not need to be normalized.
 */
export function octEncode(x: number, y: number, z: number, out: NumberArray): NumberArray {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const r = octRadius(ax, ay, Math.abs(z));
  const b = r * octTurn(ax, ay);
  const a = r - b;
  out[0] = (z < 0 ? 1 - b : a) * (x < 0 ? -1 : 1);
  out[1] = (z < 0 ? 1 - a : b) * (y < 0 ? -1 : 1);
  return out;
}

/** Inverse of {@link octEncode}: `(u, v)` -> unit direction. */
export function octDecode(u: number, v: number, out: NumberArray): NumberArray {
  let a = Math.abs(u);
  let b = Math.abs(v);
  let zSign = 1;
  if (a + b > 1) {
    const t = 1 - b;
    b = 1 - a;
    a = t;
    zSign = -1;
  }
  const r = a + b;
  const turn = r > 0 ? b / r : 0;
  const s = r * Math.sqrt(2 - r * r);
  out[0] = (u < 0 ? -s : s) * oddPolynomial(1 - turn, HEX_SIN_COEFFICIENTS);
  out[1] = (v < 0 ? -s : s) * oddPolynomial(turn, HEX_SIN_COEFFICIENTS);
  out[2] = zSign * (1 - r * r);
  return out;
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

/**
 * Canonical representative of a cell. Only cells on the outer edge of the
 * square have more than one name; everything else is returned unchanged.
 */
export function hexCanonical(i: number, j: number, level: number, out: NumberArray): NumberArray {
  const n = 2 ** level;
  if (i === n || i === -n) j = Math.abs(j);
  if (j === n || j === -n) i = Math.abs(i);
  out[0] = i | 0;
  out[1] = j | 0;
  return out;
}

/** True for the 6 square cells (octahedron vertices: poles + 4 on the equator). */
export function hexIsSingular(i: number, j: number, level: number): boolean {
  const n = 2 ** level;
  const a = Math.abs(i);
  const b = Math.abs(j);
  return (a === 0 || a === n) && (b === 0 || b === n);
}

/** Cell containing the square coordinate `(u, v)`. Writes `(i, j)`. */
export function hexLocateUV(u: number, v: number, level: number, out: NumberArray): NumberArray {
  const n = 2 ** level;
  const q = Math.abs(u) * n;
  const r = Math.abs(v) * n;
  // Hexagon rounding in cube coordinates (x = q, z = r, y = -q - r).
  let rq = Math.floor(q + 0.5);
  let rr = Math.floor(r + 0.5);
  const rs = Math.floor(-q - r + 0.5);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs + q + r);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  rq = rq < 0 ? 0 : rq > n ? n : rq;
  rr = rr < 0 ? 0 : rr > n ? n : rr;
  let i = u < 0 ? -rq : rq;
  let j = v < 0 ? -rr : rr;
  if (rq === n) j = rr;
  if (rr === n) i = rq;
  out[0] = i | 0;
  out[1] = j | 0;
  return out;
}

/** Cell containing a direction. Writes `(i, j)`. */
export function hexLocate(
  x: number,
  y: number,
  z: number,
  level: number,
  out: NumberArray,
): NumberArray {
  // Inlined octEncode: `out` may be an integer array, so it cannot hold (u, v).
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const r = octRadius(ax, ay, Math.abs(z));
  const b = r * octTurn(ax, ay);
  const a = r - b;
  return hexLocateUV(
    (z < 0 ? 1 - b : a) * (x < 0 ? -1 : 1),
    (z < 0 ? 1 - a : b) * (y < 0 ? -1 : 1),
    level,
    out,
  );
}

/** Centre of a cell in the square. Writes `(u, v)`. */
export function hexCenterUV(i: number, j: number, level: number, out: NumberArray): NumberArray {
  const inv = 1 / 2 ** level;
  out[0] = i * inv;
  out[1] = j * inv;
  return out;
}

/** Centre of a cell as a unit direction. Writes `(x, y, z)`. */
export function hexCenter(i: number, j: number, level: number, out: NumberArray): NumberArray {
  const inv = 1 / 2 ** level;
  return octDecode(i * inv, j * inv, out);
}

/**
 * Neighbour of a cell in direction `k` (0..5). Writes the canonical `(i, j)`.
 *
 * Returns `false` when the slot is a duplicate: the 6 square cells only have
 * 4 neighbours, so two of their six slots repeat an earlier one.
 */
export function hexNeighbor(
  i: number,
  j: number,
  level: number,
  k: number,
  out: NumberArray,
): boolean {
  const n = 2 ** level;
  const a = Math.abs(i);
  const b = Math.abs(j);
  const slot = k;
  let si = i < 0 ? -1 : 1;
  let sj = j < 0 ? -1 : 1;
  // Stepping over an axis or over the folded outer edge mirrors the lattice:
  // mirror the step direction and flip the sign of the coordinate that the
  // crossed line separates. Three passes cover the corner cases.
  for (let pass = 0; pass < 3; pass++) {
    const na = a + DIR_I[k];
    if (na < 0) {
      k = MIRROR_I[k];
      si = -si;
    } else if (na > n) {
      k = MIRROR_I[k];
      sj = -sj;
    }
    const nb = b + DIR_J[k];
    if (nb < 0) {
      k = MIRROR_J[k];
      sj = -sj;
    } else if (nb > n) {
      k = MIRROR_J[k];
      si = -si;
    }
  }
  const na = a + DIR_I[k];
  const nb = b + DIR_J[k];
  let ni = si * na;
  let nj = sj * nb;
  if (na === n) nj = nb;
  if (nb === n) ni = na;
  out[0] = ni | 0;
  out[1] = nj | 0;
  if ((a === 0 || a === n) && (b === 0 || b === n)) {
    return ((SINGULAR_SLOTS[(a === n ? 1 : 0) + (b === n ? 2 : 0)] >> slot) & 1) === 1;
  }
  return true;
}

/**
 * All distinct neighbours of a cell. Writes `(i, j)` pairs into `out`
 * (room for 12 numbers) and returns how many there are: 6, or 4 for the
 * square cells.
 */
export function hexNeighbors(i: number, j: number, level: number, out: NumberArray): number {
  const pair = [0, 0];
  let count = 0;
  for (let k = 0; k < 6; k++) {
    if (!hexNeighbor(i, j, level, k, pair)) continue;
    out[count * 2] = pair[0];
    out[count * 2 + 1] = pair[1];
    count++;
  }
  return count;
}

/**
 * Parent of a cell (at `level - 1`). Writes the canonical `(i, j)`.
 *
 * Like every hexagonal hierarchy, containment is approximate: a child's area
 * can poke slightly outside its parent. The parent is always the coarse cell
 * centred on the child, or one end of the coarse lattice edge the child sits
 * on. Every cell has exactly 4 children (the 6 square cells have 3).
 */
export function hexParent(i: number, j: number, level: number, out: NumberArray): NumberArray {
  const a = Math.abs(i);
  const b = Math.abs(j);
  // Children on a coarse lattice edge go to one of its two end cells. The
  // choice below hands every cell exactly three of its six edges (120° apart),
  // which is also consistent across the mirrored octant seams.
  const pa = (a + (a & ~b & 1)) >> 1;
  const pb = (b + (a & b & 1)) >> 1;
  return hexCanonical(i < 0 ? -pa : pa, j < 0 ? -pb : pb, level - 1, out);
}

/** Ancestor of a cell at a coarser level. Writes the canonical `(i, j)`. */
export function hexAncestor(
  i: number,
  j: number,
  level: number,
  ancestorLevel: number,
  out: NumberArray,
): NumberArray {
  out[0] = i;
  out[1] = j;
  for (let l = level; l > ancestorLevel; l--) hexParent(out[0], out[1], l, out);
  return out;
}

/** The child (at `level + 1`) that shares this cell's centre. */
export function hexCenterChild(i: number, j: number, out: NumberArray): NumberArray {
  out[0] = i * 2;
  out[1] = j * 2;
  return out;
}

/**
 * Children of a cell (at `level + 1`): every finer cell whose
 * {@link hexParent} is this cell. Writes `(i, j)` pairs into `out` (room for
 * 8 numbers) and returns the count: 4, or 3 for the square cells.
 * The centre child is always first.
 */
export function hexChildren(i: number, j: number, level: number, out: NumberArray): number {
  const pair = [0, 0];
  const parent = [0, 0];
  const ci = i * 2;
  const cj = j * 2;
  const childLevel = level + 1;
  hexCanonical(i, j, level, parent);
  const pi = parent[0];
  const pj = parent[1];
  hexCanonical(ci, cj, childLevel, pair);
  out[0] = pair[0];
  out[1] = pair[1];
  let count = 1;
  for (let k = 0; k < 6; k++) {
    hexNeighbor(ci, cj, childLevel, k, pair);
    const ni = pair[0];
    const nj = pair[1];
    hexParent(ni, nj, childLevel, parent);
    if (parent[0] !== pi || parent[1] !== pj) continue;
    let duplicate = false;
    for (let m = 0; m < count && !duplicate; m++) {
      duplicate = out[m * 2] === ni && out[m * 2 + 1] === nj;
    }
    if (duplicate) continue;
    out[count * 2] = ni;
    out[count * 2 + 1] = nj;
    count++;
  }
  return count;
}

/**
 * The three cells whose centres surround `(u, v)` — the corners of the
 * lattice triangle containing the point. Writes three canonical `(i, j)`
 * pairs (6 numbers).
 *
 * This is the fast path for "what is near this point" queries: anything
 * stored in a cell and no larger than {@link hexTriadReach} can only touch the
 * point if its cell is one of these three, so a query costs 3 cell lookups
 * instead of 7 (cell + 6 neighbours).
 */
export function hexTriadUV(u: number, v: number, level: number, out: NumberArray): NumberArray {
  const n = 2 ** level;
  const q = Math.abs(u) * n;
  const r = Math.abs(v) * n;
  let fq = Math.floor(q);
  let fr = Math.floor(r);
  if (fq > n - 1) fq = n - 1;
  if (fr > n - 1) fr = n - 1;
  const upper = q - fq + (r - fr) >= 1 ? 1 : 0;
  const su = u < 0 ? -1 : 1;
  const sv = v < 0 ? -1 : 1;
  writeFolded(fq + upper, fr + upper, su, sv, n, out, 0);
  writeFolded(fq + 1, fr, su, sv, n, out, 2);
  writeFolded(fq, fr + 1, su, sv, n, out, 4);
  return out;
}

/** Triad of a direction; see {@link hexTriadUV}. */
export function hexTriad(
  x: number,
  y: number,
  z: number,
  level: number,
  out: NumberArray,
): NumberArray {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const r = octRadius(ax, ay, Math.abs(z));
  const b = r * octTurn(ax, ay);
  const a = r - b;
  return hexTriadUV(
    (z < 0 ? 1 - b : a) * (x < 0 ? -1 : 1),
    (z < 0 ? 1 - a : b) * (y < 0 ? -1 : 1),
    level,
    out,
  );
}

function writeFolded(
  a: number,
  b: number,
  su: number,
  sv: number,
  n: number,
  out: NumberArray,
  offset: number,
): void {
  out[offset] = (b === n ? a : su * a) | 0;
  out[offset + 1] = (a === n ? b : sv * b) | 0;
}

/**
 * Fraction of {@link hexSpacing} that the triad query is guaranteed to cover.
 * Verified by brute force in the test-suite (the true worst case over the
 * whole sphere, including the poles and seams, is ~0.225).
 */
export const HEX_TRIAD_REACH = 0.2;

/**
 * Largest influence radius (as a great-circle angle in radians, i.e. metres
 * on a unit sphere) an item stored at `level` may have for {@link hexTriad}
 * queries to be exact.
 */
export function hexTriadReach(level: number): number {
  return HEX_TRIAD_REACH * hexSpacing(level);
}

/** Finest level whose {@link hexTriadReach} still covers `angularRadius`. */
export function hexLevelForReach(angularRadius: number, maxLevel = HEX_MAX_LEVEL): number {
  const level = Math.floor(Math.log2((HEX_TRIAD_REACH * hexSpacing(0)) / angularRadius));
  // hexSpacing is not an exact power-of-two ladder (4N² + 2 cells), so step
  // down until the guarantee really holds.
  let l = Math.min(maxLevel, Math.max(0, level + 1));
  while (l > 0 && hexTriadReach(l) < angularRadius) l--;
  return l;
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/**
 * 32-bit hash of a canonical cell. Bit-identical to `hexHash` in `./tsl`.
 */
export function hexHash(i: number, j: number, level: number): number {
  let h = Math.imul(i, 0x9e3779b1) ^ Math.imul(j, 0x85ebca77) ^ Math.imul(level + 1, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * Unique id of a canonical cell as a safe integer (49 bits): usable as a
 * `Map` key or sorted numerically (level-major).
 */
export function hexKey(i: number, j: number, level: number): number {
  const n = 2 ** level;
  return (level * 4194304 + (i + n)) * 4194304 + (j + n);
}

/** Inverse of {@link hexKey}. Writes `(i, j, level)`. */
export function hexFromKey(key: number, out: NumberArray): NumberArray {
  const jn = key % 4194304;
  const rest = (key - jn) / 4194304;
  const inn = rest % 4194304;
  const level = (rest - inn) / 4194304;
  const n = 2 ** level;
  out[0] = inn - n;
  out[1] = jn - n;
  out[2] = level;
  return out;
}
