import { describe, expect, it } from "vitest";
import {
  HEX_TRIAD_REACH,
  hexCanonical,
  hexCellArea,
  hexCellCount,
  hexCenter,
  hexChildren,
  hexFromKey,
  hexHash,
  hexIsSingular,
  hexKey,
  hexLevelForReach,
  hexLocate,
  hexNeighbor,
  hexNeighbors,
  hexParent,
  hexSpacing,
  hexTriad,
  hexTriadReach,
  octDecode,
  octEncode,
} from "../src/core";

/** Deterministic PRNG so failures are reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDirection(random: () => number, out: number[]) {
  const z = random() * 2 - 1;
  const phi = random() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  out[0] = s * Math.cos(phi);
  out[1] = s * Math.sin(phi);
  out[2] = z;
  return out;
}

function angle(a: number[], b: number[]) {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

/** Every canonical cell of a level. */
function allCells(level: number): [number, number][] {
  const n = 2 ** level;
  const seen = new Set<number>();
  const cells: [number, number][] = [];
  const c = [0, 0];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      hexCanonical(i, j, level, c);
      const key = hexKey(c[0], c[1], level);
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push([c[0], c[1]]);
    }
  }
  return cells;
}

const AXES = [
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
];

describe("octahedral map", () => {
  it("round-trips directions", () => {
    const random = mulberry32(1);
    const d = [0, 0, 0];
    const uv = [0, 0];
    const back = [0, 0, 0];
    for (let n = 0; n < 20000; n++) {
      randomDirection(random, d);
      octEncode(d[0], d[1], d[2], uv);
      expect(Math.abs(uv[0])).toBeLessThanOrEqual(1);
      expect(Math.abs(uv[1])).toBeLessThanOrEqual(1);
      octDecode(uv[0], uv[1], back);
      // Limited by the polynomial trigonometry, far below a level-20 cell (1.5e-6).
      expect(angle(d, back)).toBeLessThan(1e-7);
    }
  });

  it("maps the poles and axes to lattice corners", () => {
    const uv = [0, 0];
    expect(Array.from(octEncode(0, 0, 1, uv))).toEqual([0, 0]);
    expect(Array.from(octEncode(0, 0, -1, uv))).toEqual([1, 1]);
    expect(octEncode(1, 0, 0, uv)[0]).toBeCloseTo(1);
    expect(octEncode(0, 1, 0, uv)[1]).toBeCloseTo(1);
    expect(octEncode(0, 0, 5, uv)[0]).toBe(0);
  });

  it("is equal-area", () => {
    // Uniform directions must land uniformly in the square.
    const random = mulberry32(2);
    const bins = new Uint32Array(64);
    const d = [0, 0, 0];
    const uv = [0, 0];
    const samples = 400000;
    for (let n = 0; n < samples; n++) {
      randomDirection(random, d);
      octEncode(d[0], d[1], d[2], uv);
      const bx = Math.min(7, Math.floor((uv[0] * 0.5 + 0.5) * 8));
      const by = Math.min(7, Math.floor((uv[1] * 0.5 + 0.5) * 8));
      bins[by * 8 + bx]++;
    }
    for (const count of bins) expect(Math.abs(count / (samples / 64) - 1)).toBeLessThan(0.06);
  });
});

describe("cells", () => {
  it("has 4N² + 2 cells per level", () => {
    for (let level = 0; level <= 5; level++) {
      expect(allCells(level).length).toBe(hexCellCount(level));
    }
  });

  it("gives every hexagon the same area and the squares two thirds of it", () => {
    const random = mulberry32(6);
    const level = 2;
    const samples = 3_000_000;
    const counts = new Map<number, number>();
    const d = [0, 0, 0];
    const cell = [0, 0];
    for (let n = 0; n < samples; n++) {
      randomDirection(random, d);
      hexLocate(d[0], d[1], d[2], level, cell);
      const key = hexKey(cell[0], cell[1], level);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(hexCellCount(level));
    const out = [0, 0, 0];
    let squareArea = 0;
    let hexagonArea = 0;
    for (const [key, count] of counts) {
      hexFromKey(key, out);
      const square = hexIsSingular(out[0], out[1], level);
      // Share of the sphere this cell received, against what the API promises.
      const measured = (count / samples) * 4 * Math.PI;
      expect(measured / hexCellArea(level, 1, square)).toBeGreaterThan(0.97);
      expect(measured / hexCellArea(level, 1, square)).toBeLessThan(1.03);
      if (square) squareArea += measured;
      else hexagonArea += measured;
    }
    expect(squareArea / 6 / (hexagonArea / 60)).toBeCloseTo(2 / 3, 2);
    // Hexagons and squares together cover the sphere exactly.
    expect((60 * hexCellArea(level) + 6 * hexCellArea(level, 1, true)) / (4 * Math.PI)).toBeCloseTo(
      1,
      12,
    );
  });

  it("locates its own centre, including poles and seams", () => {
    const centre = [0, 0, 0];
    const found = [0, 0];
    for (let level = 0; level <= 5; level++) {
      for (const [i, j] of allCells(level)) {
        hexCenter(i, j, level, centre);
        hexLocate(centre[0], centre[1], centre[2], level, found);
        expect([found[0], found[1]]).toEqual([i, j]);
      }
    }
  });

  it("puts a square cell on each pole and axis", () => {
    const cell = [0, 0];
    for (const level of [0, 3, 12, 20]) {
      const squares = new Set<number>();
      for (const axis of AXES) {
        hexLocate(axis[0], axis[1], axis[2], level, cell);
        expect(hexIsSingular(cell[0], cell[1], level)).toBe(true);
        squares.add(hexKey(cell[0], cell[1], level));
      }
      expect(squares.size).toBe(6);
    }
  });

  it("round-trips keys", () => {
    const out = [0, 0, 0];
    const keys = new Set<number>();
    for (let level = 0; level <= 4; level++) {
      for (const [i, j] of allCells(level)) {
        const key = hexKey(i, j, level);
        expect(Number.isSafeInteger(key)).toBe(true);
        expect(keys.has(key)).toBe(false);
        keys.add(key);
        expect(Array.from(hexFromKey(key, out))).toEqual([i, j, level]);
      }
    }
    const n = 2 ** 20;
    expect(Number.isSafeInteger(hexKey(n, n, 20))).toBe(true);
    expect(Array.from(hexFromKey(hexKey(-n, 7, 20), out))).toEqual([-n, 7, 20]);
  });

  it("pins the hash (the GPU implementation must match these)", () => {
    expect(hexHash(0, 0, 0)).toBe(hexHash(0, 0, 0));
    const values = [hexHash(0, 0, 0), hexHash(1, -1, 3), hexHash(-524288, 17, 19)];
    expect(values).toMatchInlineSnapshot(`
      [
        3386576868,
        98012376,
        1656941433,
      ]
    `);
    expect(new Set(values).size).toBe(3);
  });
});

describe("neighbours", () => {
  it("gives 6 neighbours, or 4 for the six square cells", () => {
    const out = new Int32Array(12);
    for (let level = 0; level <= 5; level++) {
      let squares = 0;
      for (const [i, j] of allCells(level)) {
        const count = hexNeighbors(i, j, level, out);
        const singular = hexIsSingular(i, j, level);
        if (singular) squares++;
        expect(count).toBe(singular ? 4 : 6);
        const keys = new Set<number>();
        for (let m = 0; m < count; m++) keys.add(hexKey(out[m * 2], out[m * 2 + 1], level));
        expect(keys.size).toBe(count);
        expect(keys.has(hexKey(i, j, level))).toBe(false);
      }
      expect(squares).toBe(6);
    }
  });

  it("is symmetric and canonical", () => {
    const out = new Int32Array(12);
    const back = new Int32Array(12);
    const canonical = [0, 0];
    for (let level = 0; level <= 5; level++) {
      for (const [i, j] of allCells(level)) {
        const count = hexNeighbors(i, j, level, out);
        for (let m = 0; m < count; m++) {
          const ni = out[m * 2];
          const nj = out[m * 2 + 1];
          hexCanonical(ni, nj, level, canonical);
          expect([ni, nj]).toEqual([canonical[0], canonical[1]]);
          const backCount = hexNeighbors(ni, nj, level, back);
          let found = false;
          for (let b = 0; b < backCount; b++) {
            found ||= back[b * 2] === i && back[b * 2 + 1] === j;
          }
          expect(found).toBe(true);
        }
      }
    }
  });

  it("accepts non-canonical input", () => {
    const a = [0, 0];
    const b = [0, 0];
    const n = 8;
    for (let k = 0; k < 6; k++) {
      hexNeighbor(n, -3, 3, k, a);
      hexNeighbor(n, 3, 3, k, b);
      const fromNonCanonical = new Set<number>();
      const fromCanonical = new Set<number>();
      for (let m = 0; m < 6; m++) {
        hexNeighbor(n, -3, 3, m, a);
        hexNeighbor(n, 3, 3, m, b);
        fromNonCanonical.add(hexKey(a[0], a[1], 3));
        fromCanonical.add(hexKey(b[0], b[1], 3));
      }
      expect(fromNonCanonical).toEqual(fromCanonical);
    }
  });

  it("neighbours are geometrically adjacent everywhere", () => {
    const out = new Int32Array(12);
    const centre = [0, 0, 0];
    const other = [0, 0, 0];
    for (let level = 2; level <= 6; level++) {
      const spacing = hexSpacing(level);
      for (const [i, j] of allCells(level)) {
        hexCenter(i, j, level, centre);
        const count = hexNeighbors(i, j, level, out);
        for (let m = 0; m < count; m++) {
          hexCenter(out[m * 2], out[m * 2 + 1], level, other);
          const ratio = angle(centre, other) / spacing;
          expect(ratio).toBeGreaterThan(0.7);
          expect(ratio).toBeLessThan(1.45);
        }
      }
    }
  });

  it("walking any great circle only ever steps to a neighbour (poles and seams included)", () => {
    const random = mulberry32(3);
    const out = new Int32Array(12);
    const cell = [0, 0];
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    const isNeighbour = (i: number, j: number, ni: number, nj: number, level: number) => {
      const count = hexNeighbors(i, j, level, out);
      for (let m = 0; m < count; m++) if (out[m * 2] === ni && out[m * 2 + 1] === nj) return true;
      return false;
    };
    for (const level of [1, 4, 9]) {
      const steps = 600 * 2 ** level;
      for (let circle = 0; circle < 16; circle++) {
        // Half of the circles pass exactly through a pole or an equatorial vertex.
        if (circle < 8) {
          const axis = AXES[circle % 6];
          a[0] = axis[0];
          a[1] = axis[1];
          a[2] = axis[2];
        } else {
          randomDirection(random, a);
        }
        randomDirection(random, b);
        const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        b[0] -= a[0] * dot;
        b[1] -= a[1] * dot;
        b[2] -= a[2] * dot;
        const len = Math.hypot(b[0], b[1], b[2]);
        b[0] /= len;
        b[1] /= len;
        b[2] /= len;
        let pi = 0;
        let pj = 0;
        let jumps = 0;
        for (let s = 0; s <= steps; s++) {
          const t = (s / steps) * Math.PI * 2;
          const c = Math.cos(t);
          const sn = Math.sin(t);
          hexLocate(a[0] * c + b[0] * sn, a[1] * c + b[1] * sn, a[2] * c + b[2] * sn, level, cell);
          if (s > 0 && (cell[0] !== pi || cell[1] !== pj)) {
            if (!isNeighbour(pi, pj, cell[0], cell[1], level)) jumps++;
          }
          pi = cell[0];
          pj = cell[1];
        }
        // A step can only skip a cell when it clips a hexagon corner by less
        // than one step length, which essentially never happens.
        expect(jumps).toBeLessThanOrEqual(1);
      }
    }
  }, 60_000);
});

describe("hierarchy", () => {
  it("every cell has one parent that lists it as a child", () => {
    const parent = [0, 0];
    const children = new Int32Array(8);
    for (let level = 1; level <= 5; level++) {
      let total = 0;
      for (const [i, j] of allCells(level - 1)) {
        const count = hexChildren(i, j, level - 1, children);
        expect(count).toBe(hexIsSingular(i, j, level - 1) ? 3 : 4);
        expect([children[0], children[1]]).toEqual(
          Array.from(hexCanonical(i * 2, j * 2, level, [0, 0])),
        );
        const keys = new Set<number>();
        for (let m = 0; m < count; m++) {
          keys.add(hexKey(children[m * 2], children[m * 2 + 1], level));
          hexParent(children[m * 2], children[m * 2 + 1], level, parent);
          expect([parent[0], parent[1]]).toEqual([i, j]);
        }
        expect(keys.size).toBe(count);
        total += count;
      }
      // The children of a level partition the next level exactly.
      expect(total).toBe(hexCellCount(level));
    }
  });

  it("keeps children next to their parent", () => {
    const parent = [0, 0];
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    for (let level = 2; level <= 6; level++) {
      const spacing = hexSpacing(level);
      for (const [i, j] of allCells(level)) {
        hexParent(i, j, level, parent);
        hexCenter(i, j, level, a);
        hexCenter(parent[0], parent[1], level - 1, b);
        expect(angle(a, b)).toBeLessThan(1.45 * spacing);
      }
    }
  });

  it("works across the poles at the finest level", () => {
    const parent = [0, 0];
    const n = 2 ** 20;
    expect(Array.from(hexParent(0, 0, 20, parent))).toEqual([0, 0]);
    expect(Array.from(hexParent(n, n, 20, parent))).toEqual([n / 2, n / 2]);
    expect(Array.from(hexParent(-n, n, 20, parent))).toEqual([n / 2, n / 2]);
    expect(Array.from(hexParent(-1, -1, 20, parent))).toEqual([0, -1]);
    expect(Array.from(hexParent(-1, 0, 20, parent))).toEqual([-1, 0]);
  });
});

describe("triad", () => {
  it("contains the cell of the point", () => {
    const random = mulberry32(4);
    const d = [0, 0, 0];
    const triad = new Int32Array(6);
    const cell = [0, 0];
    for (const level of [0, 1, 5, 14, 20]) {
      for (let n = 0; n < 20000; n++) {
        randomDirection(random, d);
        hexTriad(d[0], d[1], d[2], level, triad);
        hexLocate(d[0], d[1], d[2], level, cell);
        const hit =
          (triad[0] === cell[0] && triad[1] === cell[1]) ||
          (triad[2] === cell[0] && triad[3] === cell[1]) ||
          (triad[4] === cell[0] && triad[5] === cell[1]);
        expect(hit).toBe(true);
        const keys = new Set([
          hexKey(triad[0], triad[1], level),
          hexKey(triad[2], triad[3], level),
          hexKey(triad[4], triad[5], level),
        ]);
        expect(keys.size).toBe(3);
      }
    }
  });

  it("finds everything within hexTriadReach, with emphasis on poles and seams", () => {
    const random = mulberry32(5);
    const p = [0, 0, 0];
    const q = [0, 0, 0];
    const offset = [0, 0, 0];
    const triad = new Int32Array(6);
    const cell = [0, 0];
    for (const level of [0, 1, 2, 3, 6, 11, 17]) {
      const spacing = hexSpacing(level);
      const reach = hexTriadReach(level);
      expect(reach).toBeCloseTo(HEX_TRIAD_REACH * spacing);
      for (let n = 0; n < 150000; n++) {
        randomDirection(random, p);
        const mode = n % 3;
        if (mode === 0) {
          // Within a few cells of an octahedron vertex (the poles are two of them).
          const axis = AXES[n % 6];
          const jitter = spacing * 3 * random();
          for (let c = 0; c < 3; c++) p[c] = axis[c] + p[c] * jitter;
        } else if (mode === 1) {
          // Hugging an octant seam.
          p[n % 9 < 3 ? 0 : n % 9 < 6 ? 1 : 2] *= spacing * random();
        }
        const len = Math.hypot(p[0], p[1], p[2]);
        p[0] /= len;
        p[1] /= len;
        p[2] /= len;
        // A neighbouring point at exactly the guaranteed reach.
        randomDirection(random, offset);
        const dot = offset[0] * p[0] + offset[1] * p[1] + offset[2] * p[2];
        for (let c = 0; c < 3; c++) offset[c] -= p[c] * dot;
        const olen = Math.hypot(offset[0], offset[1], offset[2]);
        const c = Math.cos(reach);
        const s = Math.sin(reach) / olen;
        for (let k = 0; k < 3; k++) q[k] = p[k] * c + offset[k] * s;
        hexTriad(p[0], p[1], p[2], level, triad);
        hexLocate(q[0], q[1], q[2], level, cell);
        const hit =
          (triad[0] === cell[0] && triad[1] === cell[1]) ||
          (triad[2] === cell[0] && triad[3] === cell[1]) ||
          (triad[4] === cell[0] && triad[5] === cell[1]);
        if (!hit) throw new Error(`triad missed at level ${level}: p=${p} q=${q}`);
      }
    }
  });

  it("picks the finest level whose reach covers a radius", () => {
    for (let level = 0; level <= 20; level++) {
      const reach = hexTriadReach(level);
      expect(hexLevelForReach(reach)).toBe(level);
      expect(hexLevelForReach(reach * 0.999)).toBe(level);
      expect(hexLevelForReach(reach * 1.001)).toBe(Math.max(0, level - 1));
    }
    expect(hexLevelForReach(1e-12)).toBe(20);
    expect(hexLevelForReach(1e-12, 9)).toBe(9);
    expect(hexLevelForReach(10)).toBe(0);
  });
});
