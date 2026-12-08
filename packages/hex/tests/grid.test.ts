import { describe, expect, it } from "vitest";
import { hexTriadReach } from "../src/core";
import { buildHexGrid, hexGridForEachNear, hexGridLookup, hexReachLimit } from "../src/grid";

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

/** Random items with reaches spread log-uniformly over five decades. */
function makeItems(count: number, seed: number, minReach = 1e-5, maxReach = 0.6) {
  const random = mulberry32(seed);
  const items = new Float32Array(count * 4);
  for (let n = 0; n < count; n++) {
    let x: number;
    let y: number;
    let z: number;
    if (n % 5 === 0) {
      // Cluster a fifth of the items right on the poles.
      const sign = n % 10 === 0 ? 1 : -1;
      x = (random() - 0.5) * 0.02;
      y = (random() - 0.5) * 0.02;
      z = sign;
    } else {
      z = random() * 2 - 1;
      const phi = random() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      x = s * Math.cos(phi);
      y = s * Math.sin(phi);
    }
    const len = Math.hypot(x, y, z);
    items[n * 4] = x / len;
    items[n * 4 + 1] = y / len;
    items[n * 4 + 2] = z / len;
    items[n * 4 + 3] = minReach * (maxReach / minReach) ** random();
  }
  return items;
}

function angleTo(items: Float32Array, o: number, x: number, y: number, z: number) {
  const ax = items[o];
  const ay = items[o + 1];
  const az = items[o + 2];
  const cx = ay * z - az * y;
  const cy = az * x - ax * z;
  const cz = ax * y - ay * x;
  return Math.atan2(Math.hypot(cx, cy, cz), ax * x + ay * y + az * z);
}

describe("hex grid", () => {
  it("stores every item exactly once", () => {
    const source = makeItems(20000, 1);
    const grid = buildHexGrid(source);
    expect(grid.count).toBe(20000);
    expect(grid.order.length).toBe(20000);
    expect(new Set(grid.order).size).toBe(20000);
    for (let n = 0; n < grid.count; n++) {
      const o = grid.order[n] * 4;
      expect(grid.items[n * 4]).toBe(source[o]);
      expect(grid.items[n * 4 + 3]).toBe(source[o + 3]);
    }
    let inLevels = 0;
    for (const c of grid.levelCounts) inLevels += c;
    expect(inLevels + grid.globalCount).toBe(grid.count);
    expect(grid.globalCount).toBeGreaterThan(0);
    for (let n = 0; n < grid.globalCount; n++) {
      expect(grid.items[n * 4 + 3]).toBeGreaterThan(hexReachLimit());
    }
    expect(grid.capacity & grid.mask).toBe(0);
    expect(grid.maxProbe).toBeLessThan(64);
  });

  it("finds every item whose reach covers the query point", () => {
    const source = makeItems(12000, 2);
    const grid = buildHexGrid(source);
    const random = mulberry32(3);
    const visited = new Set<number>();
    let totalHits = 0;
    let totalVisited = 0;
    for (let q = 0; q < 600; q++) {
      let x: number;
      let y: number;
      let z: number;
      if (q % 4 === 0) {
        // Query on and around the poles.
        x = (random() - 0.5) * 0.02;
        y = (random() - 0.5) * 0.02;
        z = q % 8 === 0 ? 1 : -1;
        if (q < 8) x = y = 0;
      } else {
        z = random() * 2 - 1;
        const phi = random() * Math.PI * 2;
        const s = Math.sqrt(1 - z * z);
        x = s * Math.cos(phi);
        y = s * Math.sin(phi);
      }
      const len = Math.hypot(x, y, z);
      x /= len;
      y /= len;
      z /= len;
      visited.clear();
      hexGridForEachNear(grid, x, y, z, (index) => {
        expect(visited.has(index)).toBe(false);
        visited.add(index);
      });
      totalVisited += visited.size;
      for (let n = 0; n < grid.count; n++) {
        if (angleTo(grid.items, n * 4, x, y, z) <= grid.items[n * 4 + 3]) {
          totalHits++;
          if (!visited.has(n)) {
            throw new Error(`missed item ${n} at query ${q} (${x}, ${y}, ${z})`);
          }
        }
      }
    }
    expect(totalHits).toBeGreaterThan(500);
    // Far fewer candidates than a brute-force scan, even though this data set
    // is deliberately dominated by huge, overlapping items piled on the poles.
    expect(totalVisited / 600).toBeLessThan(grid.count * 0.2);
  });

  it("looks up buckets and honours maxLevel", () => {
    const source = makeItems(5000, 4, 1e-6, 1e-3);
    const grid = buildHexGrid(source, { maxLevel: 9 });
    expect(grid.maxLevel).toBeLessThanOrEqual(9);
    expect(grid.globalCount).toBe(0);
    const size = [0];
    expect(hexGridLookup(grid, 123456, -7, 3, size)).toBe(-1);
    expect(size[0]).toBe(0);
    let seen = 0;
    for (let slot = 0; slot < grid.capacity; slot++) {
      const tag = grid.table[slot * 4 + 2];
      if (tag === 0) continue;
      const level = (tag >>> 24) - 1;
      const start = hexGridLookup(
        grid,
        grid.table[slot * 4] | 0,
        grid.table[slot * 4 + 1] | 0,
        level,
        size,
      );
      expect(start).toBe(grid.table[slot * 4 + 3]);
      expect(size[0]).toBe(tag & 0xffffff);
      for (let n = 0; n < size[0]; n++) {
        expect(grid.items[(start + n) * 4 + 3]).toBeLessThanOrEqual(hexTriadReach(level));
      }
      seen += size[0];
    }
    expect(seen).toBe(5000);
    expect(grid.cellCount).toBeGreaterThan(0);
  });

  it("handles an empty grid", () => {
    const grid = buildHexGrid(new Float32Array(0));
    expect(grid.count).toBe(0);
    expect(grid.minLevel).toBe(-1);
    let visits = 0;
    hexGridForEachNear(grid, 0, 0, 1, () => visits++);
    expect(visits).toBe(0);
  });
});
