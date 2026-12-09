import { measureSeaAges, rankPlates } from "./plates/buoyancy";
import { hexCanonical, hexCenter, hexNeighbors } from "@geomancer/hex";
import {
  CONTINENT_MIN,
  CRUST_KM_PER_HEIGHT,
  LAND_METRES,
  PLATE_SIM_MAX_HOTSPOTS,
  PLATE_SIM_MAX_PLATES,
  SEA_LEVEL_CRUST,
  UNDER_WATER,
  SEDIMENT_METRES,
  seaFloorMetres,
} from "./constants";
import { packDirectionCpu } from "./crust";
import { newFlow, uploadPlates } from "./plates/motion";
import { heatTrapped } from "./plates/rifting";
import { createNoise, mulberry32, randomDirection } from "./random";
import type { Clock, Dice, Plate, PlateSimOptions, PlateSimParams, ScenarioSetup } from "./types";
import { gridElevation, gridPlate } from "./validation";
import type { World } from "./world";

/** How much continental margin lies under the sea, as a share of the land. */
const MARGIN_SHARE = 0.35;
/** A margin's sediment is laid to this far below the sea (about 100 m), in piles no thicker than this (about 3 km). */
const MARGIN_DEPTH = 0.015;
const MARGIN_PILE = 0.21;
/**
 * How strongly fine noise breaks up the outline of the starting continents,
 * beside the noise that places them, and how many octaves of detail that
 * placing noise has: each from the least (`roughness` 0) to the most (1).
 */
const COAST_NOISE = [0, 0.6];
const SHAPE_OCTAVES = [2, 8];
/** A map's ground above this is continent, in metres: the foot of the continental slope. */
const CONTINENT_FOOT_METRES = -2000;
/** How old sea floor at a depth in metres is, in million years: `seaFloorMetres` the other way round. */
const seaFloorAgeAt = (depth: number) => {
  let young = 0;
  let old = 400;
  for (let k = 0; k < 24; k++) {
    const middle = (young + old) / 2;
    if (seaFloorMetres(middle) < depth) young = middle;
    else old = middle;
  }
  return (young + old) / 2;
};
/** The roughness a planet is laid out with when none is asked for. */
export const USUAL_ROUGHNESS = 0.5;
/**
 * How high the heart of a continent stands at the start, as a height:
 * about 1,750 m, on some 44 km of crust. It is set by how much
 * continental crust a planet like Earth has, not by how its shields
 * look: Earth's land stands 840 m high on average, and a new planet has
 * no ranges yet, so the crust that will be stacked into them starts out
 * spread through its platforms. With less, the whole of a continent
 * averages hardly more crust than stands at sea level, and it takes
 * only a little worn off and laid on the sea floor to drown it.
 */
const PLATEAU = 0.27;
/** The deepest the sea stands on a continent's own platform at the start, as a height: about 250 m. */
const FLOODED = -0.04;

/**
 * Lay out a new planet: plates, continents and hotspots.
 *
 * - Plates: each cell joins the plate whose anchor is nearest, measured from
 *   a noise-bent position so that borders wander.
 * - Continents: the highest part of a noise field, however much is asked
 *   for. The field only decides where they are: they start as crust of
 *   even thickness, low and nearly flat, so every range seen later is one
 *   the plates built.
 * - Sea floor starts with no continental crust, 80 to 160 million years old.
 * - Hotspots: all twelve are placed; `params.hotspots` says how many are lit.
 */
export function layOutPlanet(
  world: World,
  options: PlateSimOptions,
  params: PlateSimParams,
  plates: Plate[],
  clock: Clock,
  dice: Dice,
) {
  const { level, n, width, slotCount } = world;
  dice.next = mulberry32(options.seed * 7919 + 101);
  const noise = createNoise(options.seed * 31 + 7);

  const known = options.start?.plates;
  const count = Math.max(
    2,
    Math.min(PLATE_SIM_MAX_PLATES - 8, Math.floor(known?.count ?? options.plates)),
  );
  plates.length = 0;
  for (let p = 0; p < count; p++) {
    plates.push({
      active: true,
      rotation: [0, 0, 0, 1],
      anchor: randomDirection(dice),
      ...newFlow(dice),
    });
  }

  // The grid's square of slots holds a few duplicates of edge cells; only
  // the real ones are filled in.
  const center = [0, 0, 0];
  const cell = [0, 0];
  const forEachCell = (visit: (slot: number) => void) => {
    for (let slot = 0; slot < slotCount; slot++) {
      const i = (slot % width) - n;
      const j = Math.floor(slot / width) - n;
      hexCanonical(i, j, level, cell);
      if (cell[0] !== i || cell[1] !== j) continue;
      hexCenter(i, j, level, center);
      visit(slot);
    }
  };

  const roughness = Math.max(0, Math.min(1, options.roughness ?? USUAL_ROUGHNESS));
  const between = ([least, most]: number[]) => least + (most - least) * roughness;
  const coastNoise = between(COAST_NOISE);
  const shapeOctaves = Math.round(between(SHAPE_OCTAVES));
  // Where the shore falls: the height that leaves the asked-for share above it.
  const heights = new Float32Array(slotCount);
  const sample: number[] = [];
  forEachCell((slot) => {
    // The broad shape of the continents, and fine noise on it so that their
    // outlines are ragged: bays, peninsulas and islands off the shore.
    const height =
      noise(center[0], center[1], center[2], 1.1, shapeOctaves) +
      noise(center[0] + 71, center[1] + 13, center[2] + 47, 5, 6) * coastNoise;
    heights[slot] = height;
    if (slot % 7 === 0) sample.push(height);
  });
  sample.sort((a, b) => a - b);
  const landShare = Math.max(0, Math.min(1, options.land));
  const shore = sample[Math.floor(sample.length * (1 - landShare))];
  // Continents do not end at the shore. Beyond it lies their margin: crust
  // thinning seaward, under a shelf of sediment and the slope beyond it. On
  // Earth the drowned part is about a third as large as the dry part.
  const margin =
    sample[Math.max(0, Math.floor(sample.length * (1 - landShare * (1 + MARGIN_SHARE))))];

  const highest = sample[sample.length - 1];
  world.rest.data.fill(0);
  world.crust.data.fill(0);
  forEachCell((slot) => {
    const bx = center[0] + noise(center[0] + 31, center[1], center[2], 2.5, 3) * 0.35;
    const by = center[1] + noise(center[0], center[1] + 31, center[2], 2.5, 3) * 0.35;
    const bz = center[2] + noise(center[0], center[1], center[2] + 31, 2.5, 3) * 0.35;
    let best = 0;
    let bestDot = -Infinity;
    for (let p = 0; p < count; p++) {
      const a = plates[p].anchor;
      const d = a[0] * bx + a[1] * by + a[2] * bz;
      if (d > bestDot) {
        bestDot = d;
        best = p;
      }
    }
    // A map that knows its plates says whose each place is.
    if (known) best = Math.min(gridPlate(known, center as [number, number, number]), count - 1);
    const detail = noise(center[0], center[1], center[2], 6, 3);
    if (options.start) {
      // From a map: the crust that floats at the map's height. Its ground
      // above the foot of the continental slope is continent.
      const metres = gridElevation(options.start.grid, center as [number, number, number]);
      const height = metres / LAND_METRES;
      const continent = metres > CONTINENT_FOOT_METRES;
      const floats = SEA_LEVEL_CRUST + (height > 0 ? height : height / UNDER_WATER);
      // Sea floor lies deeper the older it is, so a true depth gives its age.
      const age = options.start.seaFloorFromDepth
        ? seaFloorAgeAt(-metres)
        : 80 + (detail + 0.5) * 80;
      world.rest.data.set(
        [...packDirectionCpu(center[0], center[1], center[2]), 0, best + 1],
        slot * 4,
      );
      world.crust.data.set(
        continent ? [Math.max(floats, CONTINENT_MIN + 0.01), 0, 0, 500] : [0, 0, 0, age],
        slot * 4,
      );
      return;
    }
    const land = heights[slot] > shore;
    // How far into its continent this is: 0 at the shore, 1 at the heart.
    const inland = Math.max(0, (heights[slot] - shore) / Math.max(highest - shore, 1e-6));
    // A continent's edge lies about at sea level and its crust thickens
    // inland (`PLATEAU`), with broad swells and basins of a few hundred
    // metres.
    const swell = noise(center[0] + 17, center[1] + 5, center[2] + 29, 14, 3);
    // Fine, rough ground on top of that, which is what the shoreline follows:
    // the sea stands in the low places of a continent's edge, so a coast is
    // bays, headlands and islands and not the smooth outline of its crust.
    const rough = noise(center[0] + 3, center[1] + 41, center[2] + 13, 9, 5);
    // It is roughest at the edge, where the crust was last broken.
    const ragged = (0.04 + 0.2 * (1 - Math.min(inland / 0.3, 1))) * (roughness / USUAL_ROUGHNESS);
    const platform =
      -0.02 + PLATEAU * inland ** 0.6 + detail * 0.04 + swell * 0.025 + rough * ragged;
    // Its heart is the oldest: a shield, with younger ground round it.
    const settled = 350 + 1700 * inland ** 1.5 + detail * 150;
    // (rest position, sediment, plate) and (continental crust, squeeze, heat, age).
    // How far across the margin this is: 1 at the shore, 0 at its outer edge.
    const across = (heights[slot] - margin) / Math.max(shore - margin, 1e-6);
    const drowned = !land && across > 0;
    // Margin crust thins from what stands at sea level to the least that
    // still counts as continent, and sediment fills it towards the depth
    // waves reach, as far as a pile a few km thick will go.
    const thinned = CONTINENT_MIN + 0.01 + (SEA_LEVEL_CRUST - 0.01 - CONTINENT_MIN - 0.01) * across;
    const fill = Math.min(
      Math.max(SEA_LEVEL_CRUST - MARGIN_DEPTH / UNDER_WATER - thinned, 0),
      MARGIN_PILE,
    );
    world.rest.data.set(
      [...packDirectionCpu(center[0], center[1], center[2]), drowned ? fill : 0, best + 1],
      slot * 4,
    );
    world.crust.data.set(
      land
        ? [SEA_LEVEL_CRUST + Math.max(platform, FLOODED), 0, 0, settled]
        : drowned
          ? [thinned, 0, 0, 500]
          : [0, 0, 0, 80 + (detail + 0.5) * 80],
      slot * 4,
    );
  });

  // A continent starts out whole, on one plate. The plates above were
  // drawn without regard to the land, and a boundary left running through
  // a continent would tear it in two from the first step. So each body of
  // continental crust goes to the plate that holds the most of it, and
  // the boundaries are left to run through the sea and along its margins.
  // (Not where the plates are known: India is its own plate, hard against Asia.)
  const body = new Int32Array(slotCount).fill(-1);
  const around: number[] = Array.from({ length: 12 }, () => 0);
  const queue: number[] = [];
  for (let start = 0; start < slotCount; start++) {
    if (known) break;
    if (body[start] >= 0 || world.rest.data[start * 4 + 3] < 0.5) continue;
    if (world.crust.data[start * 4] <= CONTINENT_MIN) continue;
    const held: number[] = Array.from({ length: count }, () => 0);
    queue.length = 0;
    queue.push(start);
    body[start] = start;
    for (let at = 0; at < queue.length; at++) {
      const slot = queue[at];
      held[world.rest.data[slot * 4 + 3] - 1]++;
      const near = hexNeighbors((slot % width) - n, Math.floor(slot / width) - n, level, around);
      for (let k = 0; k < near; k++) {
        const next = (around[k * 2 + 1] + n) * width + around[k * 2] + n;
        if (body[next] >= 0 || world.crust.data[next * 4] <= CONTINENT_MIN) continue;
        body[next] = start;
        queue.push(next);
      }
    }
    const most = held.indexOf(Math.max(...held));
    for (const slot of queue) world.rest.data[slot * 4 + 3] = most + 1;
  }

  // And a plate starts out in one piece. Handing whole continents about
  // leaves bits of a plate cut off from the rest of it; each goes to the
  // plate it lies against most, until every plate is whole.
  const plateAt = (slot: number) => world.rest.data[slot * 4 + 3];
  for (let round = 0; round < 8; round++) {
    const piece = new Int32Array(slotCount).fill(-1);
    const pieces: { plate: number; slots: number[] }[] = [];
    const largest: number[] = Array.from({ length: count }, () => -1);
    for (let start = 0; start < slotCount; start++) {
      if (piece[start] >= 0 || plateAt(start) < 0.5) continue;
      const plate = plateAt(start);
      const slots = [start];
      piece[start] = pieces.length;
      for (let at = 0; at < slots.length; at++) {
        const slot = slots[at];
        const near = hexNeighbors((slot % width) - n, Math.floor(slot / width) - n, level, around);
        for (let k = 0; k < near; k++) {
          const next = (around[k * 2 + 1] + n) * width + around[k * 2] + n;
          if (piece[next] >= 0 || plateAt(next) !== plate) continue;
          piece[next] = pieces.length;
          slots.push(next);
        }
      }
      const best = largest[plate - 1];
      if (best < 0 || slots.length > pieces[best].slots.length) largest[plate - 1] = pieces.length;
      pieces.push({ plate, slots });
    }
    let moved = false;
    for (const [index, { plate, slots }] of pieces.entries()) {
      if (largest[plate - 1] === index) continue;
      const beside: number[] = Array.from({ length: count }, () => 0);
      for (const slot of slots) {
        const near = hexNeighbors((slot % width) - n, Math.floor(slot / width) - n, level, around);
        for (let k = 0; k < near; k++) {
          const next = (around[k * 2 + 1] + n) * width + around[k * 2] + n;
          const theirs = plateAt(next);
          if (theirs > 0.5 && theirs !== plate) beside[theirs - 1]++;
        }
      }
      const to = beside.indexOf(Math.max(...beside)) + 1;
      for (const slot of slots) world.rest.data[slot * 4 + 3] = to;
      moved = true;
    }
    if (!moved) break;
  }
  // Known plates are aimed at from their own middles, not from where the dice fell.
  if (known) {
    const middle = plates.map(() => [0, 0, 0]);
    forEachCell((slot) => {
      const at = middle[plateAt(slot) - 1];
      for (let k = 0; k < 3; k++) at[k] += center[k];
    });
    for (const [p, at] of middle.entries()) {
      const size = Math.hypot(at[0], at[1], at[2]);
      if (size > 0) plates[p].anchor = [at[0] / size, at[1] / size, at[2] / size];
    }
  }

  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    world.hotspots.data.set([...randomDirection(dice), h < params.hotspots ? 2 : 0], h * 4);
  }

  // A real planet's continents have a past: they have been trapping the
  // mantle's heat for as long as they have stood together, at the rate
  // `plates/rifting.ts` builds it up.
  if (options.start) {
    const continent = plates.map(() => 0);
    let cells = 0;
    for (let slot = 0; slot < slotCount; slot++) {
      const plate = world.rest.data[slot * 4 + 3] - 1;
      if (plate < 0) continue;
      cells++;
      if (world.crust.data[slot * 4] > CONTINENT_MIN) continent[plate]++;
    }
    plates.forEach((plate, p) => {
      plate.strain = Math.min(heatTrapped(continent[p] / cells) * options.start!.heatedMyr, 1);
    });
  }

  world.tag.data.fill(0);
  clock.landShare = options.land;
  clock.dynamics = { forces: true, mantle: true, rifting: true, backArcs: true };
  startClock(world, plates, clock, dice);
  // Continents that start out hot may break as soon as they are ready to.
  if (options.start && options.start.heatedMyr > 0) clock.nextSplit = 0;
}

/** Everything a new planet starts from zero, however it was laid out. */
function startClock(world: World, plates: Plate[], clock: Clock, dice: Dice) {
  // What the last planet left for each cell (`world.fault`) goes with it.
  const fault = world.fault.attribute.array as Float32Array;
  fault.fill(0);
  for (let slot = 0; slot < world.slotCount; slot++) fault[slot * 4] = 0.5;
  world.fault.attribute.needsUpdate = true;
  clock.planet++;
  world.counters.data.fill(0);
  clock.lastCounters.fill(0);
  clock.joinHeld.fill(0);
  clock.welds = 0;
  clock.time = 0;
  clock.steps = 0;
  clock.stepsAtLastRead = 0;
  clock.lastBalance = 0;
  clock.owed = 0;
  clock.arcOwed = 0;
  world.uniforms.arcDrop.value = 0;
  clock.repaying = 1;
  for (const plate of plates) {
    plate.owed = 0;
    plate.repaying = 1;
  }
  clock.nextSplit = 60 + dice.next() * 80;
  clock.nextTidy = 0;
  clock.nextBackArc = 0;
  clock.nextTurn = 30 + dice.next() * 40;

  world.rest.attributes[0].needsUpdate = true;
  world.crust.attributes[0].needsUpdate = true;
  world.tag.attributes[0].needsUpdate = true;
  world.hotspots.upload();
  world.counters.attribute.needsUpdate = true;
  measureSeaAges(world, plates);
  rankPlates(plates);
  uploadPlates(world, plates);
}

/**
 * Lay out a planet by hand, to look at one thing in isolation: the scenario
 * says which plate and what crust is at every cell, how each plate turns,
 * and where the hotspots are. Returns how many hotspots it lit.
 */
export function layOutScenario(
  world: World,
  setup: ScenarioSetup,
  plates: Plate[],
  clock: Clock,
  dice: Dice,
): number {
  const { level, n, width, slotCount } = world;
  dice.next = mulberry32(1);
  plates.length = 0;
  for (const { spin } of setup.plates) {
    plates.push({
      active: true,
      rotation: [0, 0, 0, 1],
      anchor: [0, 0, 1],
      spin: [...spin],
      load: [0, 0, 0],
      // With forces on, a plate is driven towards the spin it was given.
      flow: [...spin],
      flowTarget: [...spin],
      strain: 0,
    });
  }
  world.rest.data.fill(0);
  world.crust.data.fill(0);
  world.tag.data.fill(0);
  const center: [number, number, number] = [0, 0, 0];
  const cell = [0, 0];
  let land = 0;
  let cells = 0;
  for (let slot = 0; slot < slotCount; slot++) {
    const i = (slot % width) - n;
    const j = Math.floor(slot / width) - n;
    hexCanonical(i, j, level, cell);
    if (cell[0] !== i || cell[1] !== j) continue;
    hexCenter(i, j, level, center);
    const column = setup.paint(center);
    const continental =
      column.crustKm !== undefined
        ? column.crustKm / CRUST_KM_PER_HEIGHT
        : column.height === undefined
          ? 0
          : SEA_LEVEL_CRUST + column.height / LAND_METRES;
    world.rest.data.set(
      [
        ...packDirectionCpu(center[0], center[1], center[2]),
        (column.sediment ?? 0) / SEDIMENT_METRES,
        Math.min(Math.max(Math.floor(column.plate), 0), plates.length - 1) + 1,
      ],
      slot * 4,
    );
    world.crust.data.set(
      [continental, 0, 0, column.age ?? (continental > 0 ? 500 : 100)],
      slot * 4,
    );
    world.tag.data[slot * 4 + 3] = (column.volcanic ?? 0) / LAND_METRES;
    cells++;
    if (continental > 0) land++;
  }
  const hotspots = setup.hotspots ?? [];
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    const at = hotspots[h] ?? [0, 0, 1];
    world.hotspots.data.set([at[0], at[1], at[2], h < hotspots.length ? 2 : 0], h * 4);
  }
  clock.landShare = land / Math.max(cells, 1);
  clock.dynamics = {
    forces: false,
    mantle: false,
    rifting: false,
    backArcs: false,
    ...setup.dynamics,
  };
  startClock(world, plates, clock, dice);
  return Math.min(hotspots.length, PLATE_SIM_MAX_HOTSPOTS);
}
