import {
  COUNTERS_PER_PLATE,
  COUNTER_AREA,
  COUNTER_CONTINENT,
  COUNTER_CRASHES,
  COUNTER_CRUST_MOVED,
  COUNTER_CRUST_SETTLED,
  COUNTER_JOINS,
  COUNTER_ARC_LAID,
  COUNTER_ARC_SITES,
  ARC_SITE_SCALE,
  COUNTER_SEA_SEDIMENT_MOVED,
  COUNTER_SEA_SEDIMENT_SETTLED,
  SEA_SEDIMENT_SCALE,
  COUNTER_SEA_AGE,
  COUNTER_SEA_FIXED,
  RIVER_SCALE,
  SEA_AGE_UNIT,
  CRUST_COUNT_SCALE,
  COUNTER_GRIP,
  COUNTER_PULL,
  COUNTER_PUSH,
  COUNTER_PUSH_ALL,
  COUNTER_RESIST,
  COUNTER_SUCTION,
  COUNTER_SUCTION_AT,
  COUNTER_TRENCH,
  FORCE_SCALE,
  PUSH_SCALE,
  PLATE_SIM_MAX_PLATES,
} from "../constants";
import type { Clock, Plate } from "../types";

type Vec3 = [number, number, number];

/** What one plate did, per step, since the last census. */
export type PlateCount = {
  index: number;
  plate: Plate;
  /** Cells where its land pressed on another plate's land. */
  crashes: number;
  /** Cells it covers, and how many of them are continent. */
  area: number;
  continent: number;
  /** Trench its sea floor is sinking at, weighted by how old the floor is, in thousands of km. */
  trench: number;
  /** Turning force from the plate's own weight sliding off its ridges, on the scale of `pull`. */
  push: Vec3;
  /** The same push added up without regard to direction. */
  pushAll: number;
  /** Turning force from its sinking slabs, in the same units. */
  pull: Vec3;
  /** Turning force from continents gripping it, per unit of top speed. */
  grip: Vec3;
  /** Turning force from mountain belts pushing back on it, per 1000 km of front at full height. */
  resist: Vec3;
  /** Turning force towards its trenches from old floor sinking under its sea floor, in thousands of km of trench. */
  suction: Vec3;
  /** Where those trenches are: their places added up, weighted the same way. */
  suctionAt: Vec3;
  /** Continental crust the last moves lost from this plate, per step, and the weight of collision belt it has to take it back. */
  crustLost: number;
  joins: number;
  /** Crust its collision belts were handed back, per step. */
};

export type Census = {
  /** Active plates that still cover some of the planet. */
  counts: PlateCount[];
  /** Continental cells on the whole planet. */
  landCells: number;
  /**
   * Per step, over the whole planet: rock the moves lost, and the rock on
   * parcels that cells saw give way to another continent.
   */
  crustLostInAll: number;
  joins: number;
  /** Sediment the sea floor lost to the moves since the last census, in all (as heights), and what arcs laid and how many cells of arc there were, per step. */
  seaSedimentLost: number;
  arcLaid: number;
  arcSites: number;
  /** Sea-floor sediment taken back off to keep the books straight, per step. */
  seaFixed: number;
  /** Cells of sea floor. */
  seaCells: number;
};

/**
 * Census: turn the GPU's running totals into per-step figures for each plate.
 *
 * Also retires any plate that no longer covers a single cell: it has been
 * swallowed whole, and its slot is free for a new plate.
 */
export function takeCensus(
  totals: Uint32Array,
  plates: Plate[],
  clock: Clock,
  stepped: number,
): Census {
  const counts: PlateCount[] = [];
  let landCells = 0;
  let crustLostInAll = 0;
  let joins = 0;
  let seaSedimentLost = 0;
  let arcLaid = 0;
  let arcSites = 0;
  let seaFixed = 0;
  let seaCells = 0;
  for (let index = 0; index < PLATE_SIM_MAX_PLATES; index++) {
    // Totals wrap at 2^32; the change since last time survives that, and
    // read as a signed number it is right for forces too.
    const since = (k: number) => {
      const at = index * COUNTERS_PER_PLATE + k;
      const delta = (totals[at] - clock.lastCounters[at]) | 0;
      clock.lastCounters[at] = totals[at];
      return delta / stepped;
    };
    const force = (first: number): Vec3 => [
      since(first) / FORCE_SCALE,
      since(first + 1) / FORCE_SCALE,
      since(first + 2) / FORCE_SCALE,
    ];
    const crashes = since(COUNTER_CRASHES);
    const area = since(COUNTER_AREA);
    const continent = since(COUNTER_CONTINENT);
    const trench = since(COUNTER_TRENCH) / FORCE_SCALE;
    const pull = force(COUNTER_PULL);
    const push = force(COUNTER_PUSH).map((part) => part / PUSH_SCALE) as Vec3;
    const pushAll = since(COUNTER_PUSH_ALL) / FORCE_SCALE / PUSH_SCALE;
    const grip = force(COUNTER_GRIP);
    const resist = force(COUNTER_RESIST);
    const suction = force(COUNTER_SUCTION);
    const suctionAt = force(COUNTER_SUCTION_AT);
    landCells += continent;
    // How much less the second running total grew than the first since
    // the last census.
    const signedDrop = (first: number, second: number) => {
      const a = index * COUNTERS_PER_PLATE + first;
      const b = index * COUNTERS_PER_PLATE + second;
      const before = (totals[a] - clock.lastCounters[a]) | 0;
      const after = (totals[b] - clock.lastCounters[b]) | 0;
      clock.lastCounters[a] = totals[a];
      clock.lastCounters[b] = totals[b];
      return (before - after) | 0;
    };
    // These wrap as unsigned, not signed: the totals are large.
    const count = (k: number) => {
      const at = index * COUNTERS_PER_PLATE + k;
      const delta = (totals[at] - clock.lastCounters[at]) >>> 0;
      clock.lastCounters[at] = totals[at];
      return delta / stepped;
    };
    // What the moves lost of this plate's crust, per step. Each total is
    // huge and wraps; their difference is small, and comes out right when
    // taken as a signed number.
    const crustLost =
      signedDrop(COUNTER_CRUST_SETTLED, COUNTER_CRUST_MOVED) / CRUST_COUNT_SCALE / stepped;
    const plateJoins = count(COUNTER_JOINS) / CRUST_COUNT_SCALE;
    crustLostInAll += crustLost;
    joins += plateJoins;
    const seaAge = count(COUNTER_SEA_AGE) * SEA_AGE_UNIT;
    arcLaid += count(COUNTER_ARC_LAID) / RIVER_SCALE;
    arcSites += count(COUNTER_ARC_SITES) / ARC_SITE_SCALE;
    seaFixed += count(COUNTER_SEA_FIXED) / RIVER_SCALE;
    seaCells += Math.max(area - continent, 0);
    seaSedimentLost +=
      signedDrop(COUNTER_SEA_SEDIMENT_SETTLED, COUNTER_SEA_SEDIMENT_MOVED) / SEA_SEDIMENT_SCALE;
    const plate = plates[index];
    if (!plate?.active) continue;
    if (area < 1) {
      plate.active = false;
      continue;
    }
    // Rounded down cell by cell, so half a unit is added back.
    if (area - continent >= 1) plate.seaAge = seaAge / (area - continent) + SEA_AGE_UNIT / 2;
    counts.push({
      index,
      plate,
      crashes,
      area,
      continent,
      trench,
      pull,
      push,
      pushAll,
      grip,
      resist,
      suction,
      suctionAt,
      crustLost,
      joins: plateJoins,
    });
  }
  return {
    counts,
    landCells,
    crustLostInAll,
    joins,
    seaSedimentLost,
    arcLaid,
    arcSites,
    seaFixed,
    seaCells,
  };
}
