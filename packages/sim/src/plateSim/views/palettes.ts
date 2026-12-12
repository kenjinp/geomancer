import { hexCenter, hexTriadUV, octEncode } from "@geomancer/hex/tsl";
import type { Mantle } from "../systems/mantle";
import {
  dot,
  exp,
  int,
  abs,
  clamp,
  float,
  log2,
  max,
  min,
  mix,
  select,
  smoothstep,
  uint,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { noaaRampColor } from "../noaaRamp";
import { LAND_METRES } from "../constants";
import { rgb } from "../crust";
import type { Sample } from "./sample";
import type { Grade } from "../systems/grade";

/** New crust glows red and darkens as it cools. */
export const glowColor = ({ heat }: Sample) =>
  vec3(1, 0.22, 0.04)
    .mul(heat.pow(1.5))
    .add(vec3(0.9, 0.7, 0.2).mul(heat.pow(6)));

/** Crust: bare rock, lighter where higher on land and darker where older at sea, plus the glow. */
export function crustColor(sample: Sample): Node {
  const rock = mix(rgb(0x4a463f), rgb(0xb9b2a4), smoothstep(0.1, 0.7, sample.elevation));
  const basalt = mix(rgb(0x23262d), rgb(0x0e1014), smoothstep(0, 120, sample.age));
  return select(sample.land, rock, basalt).add(glowColor(sample));
}

/** Blend along colour stops, lowest first; each blend moves only inside its own segment. */
export function ramp(value: Node, stops: [number, number][]): Node {
  let color: Node = rgb(stops[0][1]);
  for (let s = 1; s < stops.length; s++) {
    color = mix(color, rgb(stops[s][1]), smoothstep(stops[s - 1][0], stops[s][0], value));
  }
  return color;
}

/**
 * Land by height, as a physical map tints it. Most of a continent stands
 * within a kilometre of the sea, so most of the colours are spent there:
 * a few hundred metres is the difference between a coastal plain and the
 * low plateau behind it. Stops are heights (1 is 6,500 m).
 */
const LAND_TINT: [number, number][] = [
  [0, 0x3f8257],
  [0.025, 0x5f9c5c],
  [0.06, 0x93b869],
  [0.11, 0xc3cc7c],
  [0.18, 0xdccf8f],
  [0.3, 0xcdab86],
  [0.45, 0xa98672],
  [0.62, 0x9a8a8a],
  [0.78, 0xc9c4c8],
];

/**
 * Land as it might look: lowlands green, uplands tan and brown, high ground
 * bare rock, and snow only on the highest ranges (lower towards the poles).
 */
export function groundColor({ elevation, direction }: Sample): Node {
  // The snow line: about 5,500 m at the equator, 2,000 m at the poles.
  const snowLine = float(0.85).sub(direction.z.mul(direction.z).mul(0.55));
  return mix(
    ramp(elevation, LAND_TINT),
    rgb(0xf2f5f8),
    smoothstep(-0.04, 0.04, elevation.sub(snowLine)),
  );
}

/**
 * Sea by depth, as a bathymetric chart tints it. Stops are depths (1 is
 * 6,500 m). Shelves are pale; the rest of the colours are spread over the
 * 2,600 to 5,650 m that sea floor sinks through as it ages, so a ridge
 * and its flanks stand out from the old plains beside them, with the
 * darkest kept for trenches, which lie deeper than any plain.
 */
const SEA_TINT: [number, number][] = [
  [0, 0x9adcea],
  [0.037, 0x7fd0e6],
  [0.15, 0x58aede],
  [0.3, 0x4296d6],
  [0.42, 0x3683cc],
  [0.55, 0x2b6dbb],
  [0.68, 0x2157a6],
  [0.8, 0x18438d],
  [0.9, 0x113272],
  [1.05, 0x0a2052],
  [1.3, 0x040c2a],
];

/** Terrain: land as above, sea by depth. */
export function terrainColor(sample: Sample): Node {
  return select(sample.land, groundColor(sample), ramp(sample.elevation.negate(), SEA_TINT));
}

/** Land: everything above sea level as land, everything else one blue. */
export const landColor = (sample: Sample) =>
  select(sample.land, groundColor(sample), rgb(0x2f6fb3));

/** Plates: a stable colour for each, darker where it is sea floor. */
export function plateColor({ plate, land }: Sample): Node {
  const h = uint(plate).mul(uint(747796405)).add(uint(2891336453)).toVar();
  h.assign(h.bitXor(h.shiftRight(uint(16))).mul(uint(0x7feb352d)));
  h.assign(h.bitXor(h.shiftRight(uint(15))).mul(uint(0x846ca68b)));
  h.assign(h.bitXor(h.shiftRight(uint(16))));
  const color = vec3(
    float(h.bitAnd(uint(255))),
    float(h.shiftRight(uint(8)).bitAnd(uint(255))),
    float(h.shiftRight(uint(16)).bitAnd(uint(255))),
  )
    .div(255)
    .mul(0.7)
    .add(0.25);
  return color.mul(select(land, float(1), float(0.5)));
}

/** Age: sea floor from red (new) to blue (old), in bands every 20 million years. */
export function ageColor({ age, land }: Sample): Node {
  const band = age.div(20).fract().mul(0.25).add(0.75);
  const ramp = mix(
    mix(rgb(0xd7301f), rgb(0xfdcc8a), smoothstep(0, 60, age)),
    rgb(0x2b6cb0),
    smoothstep(60, 180, age),
  );
  return select(land, rgb(0x5c5a56), ramp.mul(band));
}

/**
 * Elevation on geomancer's NOAA ramp. The simulation's units become metres:
 * untouched continent sits a couple of hundred metres up, the highest ranges
 * near 6 km, the deepest sea floor near 7 km down.
 */
export const elevationColor = ({ elevation, land }: Sample) =>
  noaaRampColor(select(land, max(elevation, 0.002), min(elevation, -0.0001)).mul(LAND_METRES));

/** Stress: how hard each place is being squeezed. */
export const stressColor = ({ land, squeeze }: Sample) =>
  mix(select(land, rgb(0x3a3936), rgb(0x15171c)), rgb(0xff5a2a), clamp(squeeze, 0, 1));

/** The heat under a direction, blended between the mantle cells around it. For drawing. */
export function mantleHeatAt(mantle: Mantle, direction: Node): Node {
  const { level, cellAngle, slotOf, heat: read } = mantle;
  const around = hexTriadUV(octEncode(direction), level);
  const total = float(1e-9).toVar();
  const heat = float(0).toVar();
  for (const cell of [around.a, around.b, around.c]) {
    const off = float(1).sub(dot(hexCenter(cell, int(level)), direction));
    // 1 - cos is half the angle squared: weights fall off over one cell.
    const weight = exp(off.mul(-4 / (cellAngle * cellAngle))).toVar();
    total.addAssign(weight);
    heat.addAssign(read.element(slotOf(cell)).x.mul(weight));
  }
  return select(mantle.fresh.greaterThan(0.5), float(mantle.neutral), heat.div(total));
}

/**
 * Mantle: the heat under the plates (`systems/mantle.ts`), from blue where
 * it is cold and sinking through grey to orange where it is warm and
 * rising, in bands so that the way it flows, from warm to cold across the
 * bands, can be read. Land is a little lighter than sea.
 */
export function mantleColor({ land }: Sample, heat: Node): Node {
  const cold = rgb(0x2b6cb0);
  const even = rgb(0x4a4d55);
  const warm = rgb(0xe8662a);
  const ramp = mix(mix(cold, even, smoothstep(0.1, 0.5, heat)), warm, smoothstep(0.5, 0.9, heat));
  const band = heat.mul(20).fract().mul(0.2).add(0.8);
  return ramp.mul(band).mul(select(land, float(1.15), float(0.85)));
}

/** The slowest and fastest rates the uplift map tells apart, in metres per million years. */
export const UPLIFT_SLOWEST = 1;
export const UPLIFT_FASTEST = 1000;

/**
 * Uplift: how fast tectonics is raising the ground or letting it down,
 * leaving out what rivers cut and lay. Rising ground runs from dull
 * orange at a metre in a million years to pale yellow at a kilometre (a
 * millimetre a year, a range being built fast); sinking ground runs the
 * same way through blue. Each step of brightness is ten times faster.
 * Ground that is doing neither is dark: land grey, sea near black.
 */
export function upliftColor(grade: Grade, { slot, land }: Sample): Node {
  const rate = grade.uplift.element(slot).mul(LAND_METRES).toVar();
  const base = select(land, rgb(0x3a3936), rgb(0x15171c));
  const strength = clamp(
    log2(max(abs(rate), 1e-6).div(UPLIFT_SLOWEST)).div(Math.log2(UPLIFT_FASTEST / UPLIFT_SLOWEST)),
    0,
    1,
  ).toVar();
  const rising = mix(rgb(0xb5481a), rgb(0xfff2b0), strength);
  const sinking = mix(rgb(0x24508f), rgb(0xa8ecff), strength);
  return mix(
    base,
    select(rate.greaterThan(0), rising, sinking),
    smoothstep(0, 0.15, strength).mul(0.3).add(strength.mul(0.7)),
  );
}
