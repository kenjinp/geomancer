import type { WebGPURenderer } from "three/webgpu";
import {
  COUNTERS_PER_PLATE,
  LITHOSPHERE_STRENGTH,
  PLANET_RADIUS_KM,
  PLATE_SIM_MAX_HOTSPOTS,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
} from "../constants";
import { randomDirection } from "../random";
import type { Clock, Dice, Plate } from "../types";
import type { SurveyPlate } from "../systems/surveyPlate";
import type { World } from "../world";
import type { Census } from "./census";
import { uploadPlates } from "./motion";

type Vec3 = [number, number, number];

/** The planet's surface, in millions of square km. */
const PLANET_AREA = (4 * Math.PI * PLANET_RADIUS_KM * PLANET_RADIUS_KM) / 1e6;
/** A plate smaller than this share of the planet does not rift, however strained. */
const SMALLEST_TO_RIFT = 0.08;
/** A hotspot under a continent draws the rift to within this of itself (km). */
export const PLUME_DRAW_KM = 450;
/** A cut must leave each half at least this share of the plate. */
const SMALLEST_HALF = 0.25;
/** A cut may trim this share of the plate's continent, or split it properly, but nothing between. */
const TRIM = 0.04;
const PROPER_SPLIT = 0.3;

/** Sea floor this old, on average over a plate, is as heavy as it gets; at half this it still floats. */
const HEAVY_AT_MYR = 200;
/** A plate that is all heavy sea floor gives way in about this long. */
const FOUNDERS_IN_MYR = 150;
/** How near a plate's sea floor is to sinking under its own weight, 0..1. */
const heaviness = (plate: Plate) =>
  Math.min(Math.max(((plate.seaAge ?? 0) / HEAVY_AT_MYR - 0.5) * 2, 0), 1);

/**
 * How hard a continent lifted a kilometre or so by the heat trapped under
 * it bears outward, on the scale of slab pull: about 4 x 10^12 newtons a
 * metre, once it has lost all its strength to that heat.
 */
const SWELL_PUSH = 0.15;

/** How hard a plate is stretched, as a share of the strength it has left: at 1 it tears. */
const stretched = (plate: Plate) =>
  (plate.tension ?? 0) / Math.max(LITHOSPHERE_STRENGTH * (1 - plate.strain), 1e-6);

const normalised = (v: number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/** Turn a rest position by a plate's rotation (x, y, z, w). */
const turned = (q: number[], v: Vec3): Vec3 => {
  const u: Vec3 = [q[0], q[1], q[2]];
  const t = cross(u, v).map((c) => c * 2) as Vec3;
  const s = cross(u, t);
  return [v[0] + q[3] * t[0] + s[0], v[1] + q[3] * t[1] + s[1], v[2] + q[3] * t[2] + s[2]];
};

/**
 * What brings a plate to the point of tearing: it is stretched harder
 * than it is strong.
 *
 * - Tension. Slabs pulling a plate opposite ways do not move it; they
 *   stretch it. And a continent lifted by the hot mantle trapped under
 *   it bears outward under its own weight (`SWELL_PUSH`).
 * - Strength. A plate can carry so much across each 1000 km
 *   (`LITHOSPHERE_STRENGTH`), and less the hotter it is. Continent
 *   insulates the mantle beneath it, so a supercontinent sits on a
 *   growing swell (`strain`, the share of its strength it has lost): one
 *   a tenth of the planet's surface has lost all of it in about 250
 *   million years, smaller ones in proportion longer.
 *
 * A plate rifts when its tension reaches what strength it has left.
 * Nothing else brings one on: not size, and not time alone.
 *
 * - Old sea floor. Floor cools and thickens as it ages until it is denser
 *   than the mantle under it, and is held up only by its own strength. A
 *   plate that is all sea floor 200 million years old is ready to give in
 *   about 150 million years; younger floor, or less of it, in proportion
 *   longer, and floor younger than 100 million years not at all.
 */
export function buildStrain(world: World, census: Census, years: number) {
  const cellArea = (world.cellKm * world.cellKm) / 1e6;
  for (const { plate, area, continent, trench, pull } of census.counts) {
    const heavy = heaviness(plate) * (1 - continent / Math.max(area, 1));
    const insulation = (continent * cellArea) / (PLANET_AREA * 0.1) / 250;
    plate.strain = Math.min(plate.strain + insulation * years, 1);
    // Slabs pulling opposite ways. Only what a slab's pull has left after
    // the mantle's hold on the slab itself reaches the plate to stretch
    // it, and only the part that cancels: all of it there is, less the
    // net pull that moves the plate. Half of that is carried across the
    // plate's width (in thousands of km: the side of a square of its area).
    const passed = plate.passed ?? 1;
    const width = Math.sqrt(Math.max(area * cellArea, 1e-6));
    const slabs = (Math.max(trench - Math.hypot(...pull), 0) * passed) / 2 / width;
    // The swell. The hot mantle trapped under a continent lifts it, and
    // raised ground bears outward under its own weight.
    plate.tension = slabs + SWELL_PUSH * plate.strain;
    plate.weight = (plate.weight ?? 0) + (heavy / FOUNDERS_IN_MYR) * years;
  }
}

/**
 * Rifting: the plate stretched furthest past its strength splits in
 * two, and the mantle wells up along the tear and carries the halves apart
 * so that an ocean opens between them.
 *
 * Foundering: a plate of old, heavy sea floor breaks the other way. The
 * break does not open; one side starts to sink under the other, and the
 * halves close on it. That is how a new trench starts, in the middle of an
 * old ocean, and how the oldest floor is taken back into the mantle. The
 * cut is then never taken through a continent.
 *
 * Where to cut is chosen by looking at the plate's crust, which is added
 * up on the GPU (`systems/surveyPlate.ts`). Of a couple of dozen planes
 * through the plate's middle, the one kept leaves two halves of
 * similar size and either misses the plate's continents or splits them into
 * proper pieces; a cut that would shave a ribbon off a continent is never
 * taken. A cut that runs through a hotspot sitting under one of the plate's
 * continents is preferred: the plume has already weakened the crust there.
 * If no plane will do, the plate stays strained and tries again later.
 *
 * The new plate starts exactly where its parent is, so its crust keeps the
 * rest positions it already has; only the plate number changes, which is
 * what `splitPass` does on the GPU.
 */
export async function riftStrainedPlate(
  world: World,
  renderer: WebGPURenderer,
  splitPass: unknown,
  surveyor: SurveyPlate,
  plates: Plate[],
  census: Census,
  totals: Uint32Array,
  clock: Clock,
  dice: Dice,
) {
  if (clock.time < clock.nextSplit) return;
  let largest = -1;
  let most = 1;
  for (const { index, area, plate } of census.counts) {
    const strain = Math.max(stretched(plate), plate.weight ?? 0);
    if (area < world.cellCount * SMALLEST_TO_RIFT || strain < most) continue;
    most = strain;
    largest = index;
  }
  if (largest < 0) return;
  let free = plates.findIndex((plate) => !plate.active);
  if (free < 0 && plates.length < PLATE_SIM_MAX_PLATES) free = plates.length;
  if (free < 0) return;
  // Whatever happens next, do not look again for a while.
  clock.nextSplit = clock.time + 20;

  // What the plate is made of and where, added up on the GPU.
  const survey = await surveyor.run(renderer, largest + 1, randomDirection(dice) as Vec3);
  if (survey.cells < 16) return;
  const { middle } = survey;

  // Lit hotspots under this plate's continents, in its rest frame.
  const parentNow = plates[largest];
  const back = [
    -parentNow.rotation[0],
    -parentNow.rotation[1],
    -parentNow.rotation[2],
    parentNow.rotation[3],
  ];
  const plumes: Vec3[] = [];
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    const [x, y, z, lit] = world.hotspots.data.subarray(h * 4, h * 4 + 4);
    if (lit > 0.5 && survey.underContinent[h]) plumes.push(turned(back, [x, y, z]));
  }

  // Of the planes surveyed, keep the best.
  type Cut = { normal: Vec3; score: number; anchors: [Vec3, Vec3] };
  const bestCut = (throughContinent: boolean): Cut | null => {
    let best: Cut | null = null;
    for (const { normal, far, farContinent, anchors } of survey.cuts) {
      const balance = Math.min(far, survey.cells - far) / survey.cells;
      if (balance < SMALLEST_HALF) continue;
      const share =
        survey.continentCells > survey.cells * 0.01
          ? Math.min(farContinent, survey.continentCells - farContinent) / survey.continentCells
          : 0;
      if (share > TRIM && (!throughContinent || share < PROPER_SPLIT)) continue;
      let draw = 0;
      for (const at of plumes) {
        const off = Math.abs(at[0] * normal[0] + at[1] * normal[1] + at[2] * normal[2]);
        draw = Math.max(draw, 1 - Math.min(off / Math.sin(PLUME_DRAW_KM / PLANET_RADIUS_KM), 1));
      }
      const score = balance + draw * 0.4 + dice.next() * 0.1;
      if (!best || score > best.score) best = { normal, score, anchors };
    }
    return best;
  };
  // Old, heavy floor founders along a cut that misses the continents. A
  // plate with continents all over it has no such cut, however old its
  // floor; it can still tear through one of them and open like any other,
  // but only once it is strained enough without counting the floor's weight.
  const sinking = heaviness(parentNow) > 0.5 ? bestCut(false) : null;
  const founders = sinking !== null;
  const best = sinking ?? (stretched(parentNow) >= 1 ? bestCut(true) : null);
  if (!best) return;

  // The mantle wells up along the tear and flows away from it on both
  // sides, give or take; the halves start out drifting with it.
  const parent = plates[largest];
  const middleNow = turned(parent.rotation, middle);
  const normalNow = turned(parent.rotation, best.normal);
  // (Or, where old floor founders, sinks along it and draws them together.)
  const outward = cross(middleNow, normalNow);
  const opening: Vec3 = founders ? [-outward[0], -outward[1], -outward[2]] : outward;
  const flowFor = (
    sign: number,
  ): Pick<Plate, "spin" | "load" | "flow" | "flowTarget" | "strain" | "weight"> => {
    const sway = randomDirection(dice);
    const axis = normalised([
      opening[0] * sign + sway[0] * 0.4,
      opening[1] * sign + sway[1] * 0.4,
      opening[2] * sign + sway[2] * 0.4,
    ]);
    const pace = PLATE_SIM_MAX_RATE * (0.3 + 0.3 * dice.next());
    const flow: Vec3 = [axis[0] * pace, axis[1] * pace, axis[2] * pace];
    return {
      spin: [...flow],
      load: [0, 0, 0],
      flow,
      flowTarget: [...flow],
      strain: 0,
      weight: 0,
    };
  };
  plates[free] = {
    active: true,
    rotation: [...parent.rotation],
    anchor: best.anchors[1],
    ...flowFor(1),
  };
  parent.anchor = best.anchors[0];
  Object.assign(parent, flowFor(-1));
  // The slot may have belonged to a retired plate: start its census afresh.
  for (let k = 0; k < COUNTERS_PER_PLATE; k++)
    clock.lastCounters[free * COUNTERS_PER_PLATE + k] = totals[free * COUNTERS_PER_PLATE + k];

  const { splitFrom, splitTo, splitNormal, splitOffset } = world.uniforms;
  splitFrom.value = largest + 1;
  splitTo.value = free + 1;
  splitNormal.value.set(best.normal[0], best.normal[1], best.normal[2]);
  splitOffset.value = 0;
  uploadPlates(world, plates);
  renderer.compute(splitPass as never);
  clock.nextSplit = clock.time + 20;
}
