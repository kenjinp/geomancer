import type { Dice } from "./types";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A uniformly random point on the unit sphere. */
export function randomDirection(dice: Dice): [number, number, number] {
  const z = dice.next() * 2 - 1;
  const phi = dice.next() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  return [s * Math.cos(phi), s * Math.sin(phi), z];
}

/** Smooth value noise in 3D, about -1..1, for laying out the first continents. */
export function createNoise(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d) ^ seed;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
  };
  const fade = (t: number) => t * t * (3 - 2 * t);
  const single = (x: number, y: number, z: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = fade(x - ix);
    const fy = fade(y - iy);
    const fz = fade(z - iz);
    let value = 0;
    for (let c = 0; c < 8; c++) {
      const dx = c & 1;
      const dy = (c >> 1) & 1;
      const dz = c >> 2;
      value +=
        hash(ix + dx, iy + dy, iz + dz) *
        (dx ? fx : 1 - fx) *
        (dy ? fy : 1 - fy) *
        (dz ? fz : 1 - fz);
    }
    return value;
  };
  return (x: number, y: number, z: number, frequency: number, octaves: number) => {
    let value = 0;
    let amplitude = 0.5;
    for (let o = 0; o < octaves; o++) {
      const f = frequency * 2 ** o;
      value += single(x * f + o * 17.3, y * f + o * 5.1, z * f + o * 29.7) * amplitude;
      amplitude *= 0.5;
    }
    return value;
  };
}
