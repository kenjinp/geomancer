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
/** A piece of old sea floor breaks away only if it is at least this share of the planet: enough to be a plate. */
const SMALLEST_SLAB = 0.03;
/** A tear through sea floor strays this share as far as one through a continent, so as to keep off the margins it runs beside. */
const SEA_WOBBLE = 0.1;
/** A cut may trim this share of the plate's continent, or split it properly, but nothing between. */
const TRIM = 0.04;
const PROPER_SPLIT = 0.3;
/** Sea floor that breaks away to sink is this free of continent, as a share of its cells. */
const NO_CONTINENT = 0.001;

/**
 * Sea floor this old, on average over a plate, is as heavy as it gets; at
 * half this it still floats. And a plate that is all heavy sea floor gives
 * way in about `FOUNDERS_IN_MYR`. Between them they are set by the oldest
 * floor Earth has kept: next to none is older than 180 million years.
 */
const HEAVY_AT_MYR = 160;
const FOUNDERS_IN_MYR = 50;
/** How near a plate's sea floor is to sinking under its own weight, 0..1. */
const heaviness = (plate: Plate) =>
  Math.min(Math.max(((plate.seaAge ?? 0) / HEAVY_AT_MYR - 0.5) * 2, 0), 1);

/**
 * How hard a continent lifted a kilometre or so by the heat trapped under
 * it bears outward, on the scale of slab pull: about 4 x 10^12 newtons a
 * metre, once it has lost all its strength to that heat.
 */
const SWELL_PUSH = 0.15;

/**
 * How fast each half of a torn plate starts away from the other, as a
 * share of the top plate speed: about 1.5 cm a year, as young rifts open.
 * The upwelling along a tear is narrower than the mantle's grid can show
 * (`systems/mantle.ts`), so its first push is put in by hand.
 */
const PARTS_AT = 0.15;

/**
 * How much more a cold continent can carry than sea floor can. The plate
 * under an old continent is twice as thick as the plate under old sea
 * floor and as cold, and holds some 2 x 10^13 newtons a metre against
 * 10^13: no slab pulls a shield apart. Heat is what undoes it.
 */
const COLD_CONTINENT = 2;

/**
 * How fast a plate loses its strength to the heat its continents trap, as
 * a share of it each million years: all of it in 250 million years for
 * continents a tenth of the planet's surface (`share`), in proportion.
 */
export const heatTrapped = (share: number) => share / 0.1 / 250;
/**
 * How long the mantle under a continent takes to lose the heat it has
 * trapped, in Myr: the heat leaks sideways from under the lid as it builds,
 * so a continent settles at the heat its size can hold and no more. Only
 * one bigger than about a sixth of the planet's surface ever loses all its
 * strength this way; one the size of Africa settles at a third of it.
 * Pangaea's pieces went on breaking for 150 million years after the first
 * rift, which is what this is set from.
 */
const HEAT_LEAKS_IN_MYR = 150;

/**
 * How hard a plate's continent is stretched, as a share of the strength
 * it has left, and how hard its sea floor is, which the heat trapped
 * under the continent does nothing to: at 1 either tears.
 */
const continentStretched = (plate: Plate) =>
  (plate.tension ?? 0) / Math.max(LITHOSPHERE_STRENGTH * COLD_CONTINENT * (1 - plate.strain), 1e-6);
const floorStretched = (plate: Plate) => (plate.slabTension ?? 0) / LITHOSPHERE_STRENGTH;
const stretched = (plate: Plate) => Math.max(continentStretched(plate), floorStretched(plate));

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
 * - Strength. Sea floor can carry so much across each 1000 km
 *   (`LITHOSPHERE_STRENGTH`). A cold continent carries twice that
 *   (`COLD_CONTINENT`), and less the hotter it is. Continent
 *   insulates the mantle beneath it, so a supercontinent sits on a
 *   growing swell (`strain`, the share of its strength it has lost): one
 *   a tenth of the planet's surface would lose all of it in about 250
 *   million years, but the heat leaks away as it builds
 *   (`HEAT_LEAKS_IN_MYR`), so only a supercontinent gets there, and its
 *   pieces stay hot and weak for a long while after it breaks.
 *
 * A plate tears where its tension reaches the strength it has there:
 * through its sea floor, leaving its continents whole, until a continent
 * has been heated enough to be the weaker of the two. Nothing else
 * brings a rift on: not size, and not time alone.
 *
 * - Old sea floor. Floor cools and thickens as it ages until it is denser
 *   than the mantle under it, and is held up only by its own strength. A
 *   plate that is all sea floor 160 million years old is ready to give in
 *   about 50 million years; younger floor in proportion longer, and
 *   floor younger than 80 million years not at all.
 */
export function buildStrain(world: World, census: Census, years: number) {
  const cellArea = (world.cellKm * world.cellKm) / 1e6;
  for (const { plate, area, continent, trench, pull } of census.counts) {
    const heavy = heaviness(plate);
    const insulation = heatTrapped((continent * cellArea) / PLANET_AREA);
    plate.strain = Math.min(
      plate.strain + (insulation - plate.strain / HEAT_LEAKS_IN_MYR) * years,
      1,
    );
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
    // A plate that has torn stands on one flank of the swell that tore
    // it, which now pushes it along and stretches it no more: only the
    // heat trapped since can raise a new swell under it.
    plate.relieved = (plate.relieved ?? 0) * Math.exp(-years / HEAT_LEAKS_IN_MYR);
    plate.slabTension = slabs;
    plate.tension = slabs + SWELL_PUSH * Math.max(plate.strain - plate.relieved, 0);
    // Old floor gives way only where it has nowhere to go: a plate whose
    // floor is already sinking at a trench as long as the plate is wide
    // is being drained of it, and what had built up eases off.
    const drained = Math.min(trench / width, 1);
    plate.weight = Math.max(
      (plate.weight ?? 0) +
        ((heavy * (1 - drained) - (plate.weight ?? 0) * drained) / FOUNDERS_IN_MYR) * years,
      0,
    );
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
 * up on the GPU (`systems/surveyPlate.ts`). Old floor breaks away where
 * the most of it comes free of the plate's continents. A stretched plate
 * tears across its middle: of a couple of dozen planes
 * through it, the one kept leaves two halves of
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
  // The plates strained past what they can bear, the worst first.
  const strained = census.counts
    .map(({ index, area, plate }) => ({
      index,
      area,
      strain: Math.max(stretched(plate), plate.weight ?? 0),
    }))
    .filter(({ area, strain }) => area >= world.cellCount * SMALLEST_TO_RIFT && strain >= 1)
    .sort((a, b) => b.strain - a.strain);
  if (strained.length === 0) return;
  let free = plates.findIndex((plate) => !plate.active);
  if (free < 0 && plates.length < PLATE_SIM_MAX_PLATES) free = plates.length;
  if (free < 0) return;
  // Whatever happens next, do not look again for a while.
  clock.nextSplit = clock.time + 20;

  // Where one of them would break, if there is anywhere it can.
  const breakOf = async (largest: number) => {
    // What the plate is made of and where, added up on the GPU.
    const survey = await surveyor.run(renderer, largest + 1, randomDirection(dice) as Vec3);
    if (clock.planet !== planet) return null;
    if (survey.cells < 16) return null;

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
    type Cut = { normal: Vec3; offset: number; score: number; anchors: [Vec3, Vec3] };
    const bestCut = (throughContinent: boolean): Cut | null => {
      let best: Cut | null = null;
      for (const { normal, offset, far, farContinent, anchors } of survey.cuts) {
        // A plate tears across its middle, where it is stretched hardest.
        if (offset !== 0) continue;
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
        if (!best || score > best.score) best = { normal, offset, score, anchors };
      }
      return best;
    };
    // Where old floor gives way: the cut that frees the most sea floor from
    // the plate's continents, wherever on the plate that is. It runs
    // through the open sea of a plate that is all sea, and along the
    // margin of one that carries a continent, which is how a quiet margin
    // becomes a trench.
    const sinkingCut = (): Cut | null => {
      let best: Cut | null = null;
      for (const { normal, offset, far, farContinent, anchors } of survey.cuts) {
        for (const [cells, continent] of [
          [far, farContinent],
          [survey.cells - far, survey.continentCells - farContinent],
        ]) {
          if (cells < world.cellCount * SMALLEST_SLAB || survey.cells - cells < 16) continue;
          // The piece that sinks carries no continent to speak of. Any it
          // did carry would run into the continent it broke from and jam
          // the new trench before a slab had formed.
          if (continent > cells * NO_CONTINENT) continue;
          // All sea already: break it evenly, as any plate.
          const freed =
            survey.continentCells > survey.cells * 0.01
              ? cells
              : Math.min(cells, survey.cells - cells);
          const score = freed / survey.cells + dice.next() * 0.1;
          if (!best || score > best.score) best = { normal, offset, score, anchors };
        }
      }
      return best;
    };
    // Old, heavy floor founders along a cut that misses the continents. A
    // plate with continents all over it has no such cut, however old its
    // floor; it can still tear through one of them and open like any other,
    // but only once it is strained enough without counting the floor's weight.
    // Only floor that has itself given way: a plate torn by being
    // stretched opens, however old its floor.
    const sinking = (parentNow.weight ?? 0) >= 1 ? sinkingCut() : null;
    const founders = sinking !== null;
    // A stretched plate tears through a continent only if heat has left
    // the continent weaker than the sea floor beside it.
    const weakContinent = continentStretched(parentNow) >= Math.max(floorStretched(parentNow), 1);
    const best = sinking ?? (stretched(parentNow) >= 1 ? bestCut(weakContinent) : null);
    return best ? { best, founders, survey } : null;
  };
  // A plate with nowhere to break does not hold up the others.
  const planet = clock.planet;
  let largest = -1;
  let found: Awaited<ReturnType<typeof breakOf>> = null;
  for (const { index } of strained) {
    found = await breakOf(index);
    // A new planet was laid out while this one was being surveyed.
    if (clock.planet !== planet) return;
    if (found) {
      largest = index;
      break;
    }
  }
  if (!found) return;
  const { best, founders, survey } = found;
  const { middle } = survey;

  // The mantle wells up along the tear and flows away from it on both
  // sides, give or take; the halves start out drifting with it.
  const parent = plates[largest];
  const middleNow = turned(parent.rotation, middle);
  const normalNow = turned(parent.rotation, best.normal);
  // (Or, where old floor founders, sinks along it and draws them together.)
  const outward = cross(middleNow, normalNow);
  const opening: Vec3 = founders ? [-outward[0], -outward[1], -outward[2]] : outward;
  const before = { flow: [...parent.flow], spin: [...parent.spin] };
  const flowFor = (
    sign: number,
  ): Pick<Plate, "spin" | "load" | "flow" | "flowTarget" | "strain" | "weight" | "relieved"> => {
    const sway = randomDirection(dice);
    const axis = normalised([
      opening[0] * sign + sway[0] * 0.4,
      opening[1] * sign + sway[1] * 0.4,
      opening[2] * sign + sway[2] * 0.4,
    ]);
    // Each half goes on as the whole was going, and parts from the other
    // on top of that. Slowly: what carries them apart from here is what
    // was stretching the plate, which the forces on each half now give.
    const pace = PLATE_SIM_MAX_RATE * PARTS_AT * (0.75 + 0.5 * dice.next());
    const flow: Vec3 = [
      before.flow[0] + axis[0] * pace,
      before.flow[1] + axis[1] * pace,
      before.flow[2] + axis[2] * pace,
    ];
    return {
      spin: [
        before.spin[0] + axis[0] * pace,
        before.spin[1] + axis[1] * pace,
        before.spin[2] + axis[2] * pace,
      ],
      load: [0, 0, 0],
      flow,
      flowTarget: [...flow],
      // The swell that tore the plate is the new ridge's now.
      relieved: founders ? (parent.relieved ?? 0) : parent.strain,
      // The mantle under the pieces is as hot as it was under the whole;
      // each now loses what a continent its size cannot hold.
      strain: parent.strain,
      // Old floor is no younger for a continent having torn beside it.
      weight: founders ? 0 : (parent.weight ?? 0),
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
  splitOffset.value = best.offset;
  world.uniforms.splitWobble.value = founders ? SEA_WOBBLE : 1;
  uploadPlates(world, plates);
  renderer.compute(splitPass as never);
  clock.nextSplit = clock.time + 20;
}
