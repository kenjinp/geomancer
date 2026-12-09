/** Every fixed number the simulation is tuned with, in one place. */

export const PLATE_SIM_MAX_PLATES = 48;
/**
 * The speed a slab sinks at with nothing to drag behind it, as a rate of
 * turning in radians per million years: about 10 cm a year. No plate is
 * held to it; pulled by slabs alone none can pass it (`plates/forces.ts`),
 * and rates everywhere are kept as shares of it.
 */
export const PLATE_SIM_MAX_RATE = 0.0157;
export const PLATE_SIM_MAX_HOTSPOTS = 12;

/**
 * Running totals the GPU keeps for each plate, in this order: cells where its
 * land pressed on another plate's land; cells; continental cells; length of
 * trench its sea floor is sinking at; then the turning force (x, y, z) from
 * slab pull, from continents gripping each other, and from mountain belts
 * pushing back; then its continental crust before each move and after it,
 * and how much collision belt it has to hand crust back to (see
 * `plates/ledger.ts`). Lengths and forces are
 * whole numbers of 1/`FORCE_SCALE`.
 */
export const COUNTERS_PER_PLATE = 32;
export const COUNTER_CRASHES = 0;
export const COUNTER_AREA = 1;
export const COUNTER_CONTINENT = 2;
export const COUNTER_TRENCH = 3;
export const COUNTER_PULL = 4;
export const COUNTER_GRIP = 7;
export const COUNTER_RESIST = 10;
export const COUNTER_CRUST_SETTLED = 13;
export const COUNTER_CRUST_MOVED = 14;
export const COUNTER_JOINS = 15;
/** The ages of a plate's sea-floor cells added up, in units of `SEA_AGE_UNIT` million years. */
export const COUNTER_SEA_AGE = 16;
export const SEA_AGE_UNIT = 8;
/** Rock that erosion took off the land, sediment laid at coasts, and cells of coast with room for it (`behaviours/rivers.ts`). */
/** Units of river load in one unit of height: about a metre and a half each. */
export const RIVER_SCALE = 4096;
/** Sediment on a plate's sea floor before and after each move, and what arcs give back (`behaviours/arcs.ts`). */
/** The turning force (x, y, z) on a plate from its own weight sliding off its ridges (`systems/ageCrust.ts`). */
export const COUNTER_PUSH = 17;
/** That force is small cell by cell, so it is counted this many times finer than the others. */
export const PUSH_SCALE = 64;
export const COUNTER_SEA_SEDIMENT_SETTLED = 20;
export const COUNTER_SEA_SEDIMENT_MOVED = 21;
export const COUNTER_ARC_LAID = 22;
export const COUNTER_ARC_SITES = 23;
/** Arc sites are counted in whole numbers of 1/`ARC_SITE_SCALE` of a cell. */
export const ARC_SITE_SCALE = 16;
export const SEA_SEDIMENT_SCALE = 4096;
/** Crust handed back to a plate's collision belts, in units of `RIVER_SCALE` (`behaviours/mountains.ts`). */
/** The same push added up without regard to direction: what it would be if none of it cancelled. */
export const COUNTER_PUSH_ALL = 24;
/** Sea-floor sediment taken back off to keep the books straight (see `behaviours/seaFloor.ts`), in `RIVER_SCALE` units. */
export const COUNTER_SEA_FIXED = 25;
/** The pull on a plate of sea floor towards its trenches, where old floor sinks under it: x, y, z (`plates/backArc.ts`). */
export const COUNTER_SUCTION = 26;
/** Where those trenches are: the place of each, weighted the same way and added up, x, y, z. */
export const COUNTER_SUCTION_AT = 29;
/**
 * After every plate's totals, one more for each pair of plates: cells where
 * the continent of one pressed on the continent of the other
 * (`plates/welding.ts`). The pair (a, b), a below b, is at
 * `COUNTER_PAIRS + a * PLATE_SIM_MAX_PLATES + b`.
 */
export const COUNTER_PAIRS = PLATE_SIM_MAX_PLATES * COUNTERS_PER_PLATE;
export const COUNTERS_IN_ALL = COUNTER_PAIRS + PLATE_SIM_MAX_PLATES * PLATE_SIM_MAX_PLATES;
/** Collision belts are counted in whole numbers of 1/`JOIN_SCALE` of a cell. */
export const JOIN_SCALE = 256;
/**
 * Continental crust is counted in whole numbers of 1/`CRUST_COUNT_SCALE`:
 * fine enough that the thin crust drawn out over sea floor counts too. The
 * totals wrap round many times over; only the difference between the two
 * of them is ever used, and that comes out right (`plates/census.ts`).
 */
export const CRUST_COUNT_SCALE = 4096;
export const FORCE_SCALE = 4096;

/** Plates closing at this share of top speed or more squeeze the crust fully. */
export const TYPICAL_CLOSING = 0.4;
/**
 * How much of the closing at a trench the plate riding over it takes up by
 * shortening, the rest going down with the slab: about a tenth, as
 * measured across the Andes (some 1 cm a year of 7).
 */
export const SHORTENING_SHARE = 0.1;
/**
 * How hard the plate going down presses on the edge of the one above, on
 * the scale of slab pull (1 is 3 x 10^13 newtons for each metre of
 * trench): about 2 x 10^12, the drag across the face where they meet.
 */
export const MARGIN_PUSH = 0.07;
/**
 * Stress across a collision that squeezes the crust fully: a plate of 10
 * million square km of sea floor's worth of hold, short of its speed by
 * 30% of top speed, bearing on 1000 km of front.
 */
export const OROGENY_STRESS = 3;
/**
 * How hard a mountain belt pushes back, on the scale of `PULL_GAIN`: high
 * ground bears outward with a force that goes as its height squared, per
 * 1000 km of front. It is the one number that ties the simulation's forces
 * to real ones, meant to hold a large plate driven hard into another
 * with a belt about 5 km high, as India is held by Tibet. Belts still
 * come out higher than that; this is not yet the number that sets them.
 */
export const RESIST_GAIN = 50;
/** How much harder the mantle holds a cell of continent, with its deep root, than one of sea floor. */
export const CONTINENT_DRAG = 3;
/**
 * Ridge push, on the scale of slab pull (1 for each 1000 km of trench that
 * 80-million-year-old floor is sinking at): a plate stands high at its
 * ridge and low where it is old and cold, and its own weight drives it
 * down that slope. About 3 x 10^12 newtons for each metre of old edge,
 * against some 3 x 10^13 for the slab hanging from it.
 */
export const RIDGE_PUSH = 0.1;
/**
 * How much force a plate can carry across each 1000 km of its width
 * before it breaks, on the scale of slab pull: about 10^13 newtons a
 * metre, a third of what a slab of old floor pulls with. A plate tears
 * where it is stretched harder than this (`plates/rifting.ts`), and a
 * join between two plates holds where it is loaded less
 * (`plates/welding.ts`).
 */
export const LITHOSPHERE_STRENGTH = 1 / 3;
/**
 * Speed slab pull adds, as a share of top speed, for each 1000 km of trench
 * per million square kilometres of plate. Set by Earth's sea-floor plates,
 * whose speed hardly depends on their size: the Pacific, 100 million
 * square km with some 12,000 km of old floor going down, and the Nazca
 * and Cocos plates, a sixth and a thirtieth of that with shorter
 * trenches and younger floor, all move at 7 to 9 cm a year. The mantle's
 * hold on a plate is small beside the pull of its slabs.
 */
export const PULL_GAIN = 15;
/**
 * The same for continents rubbing past each other, per unit of their speed
 * along the join. Slight: the faults continents slide on are weak, and
 * the plates either side of the San Andreas or the Alpine fault pass at
 * several cm a year. As much as a trench of the same length pulls is
 * already generous. It is not what stops a collision; the mountains do
 * that.
 */
export const GRIP_GAIN = 15;

/** Used to turn cells into kilometres, so the sliders read in Earth's units. */
export const PLANET_RADIUS_KM = 6371;
/** Time for new crust to lose about two thirds of its glow, in million years. */
export const HEAT_FADE_YEARS = 9;
/**
 * How fast things spread sideways, in square km per million years, so that
 * they cover the same ground at every level of the grid (see
 * `sharePerSpread` in `world.ts`).
 *
 * - Sediment transport is for the erosion slider at its usual 0.004 and
 *   scales with it.
 * - Collapse is how readily thick crust spreads under its own weight, for
 *   crust standing a full unit (6.5 km) above the sea; it goes as the cube
 *   of the height, so low ground does not move and a high plateau flattens
 *   and widens.
 * - Creep is the slow sagging of any continental crust towards the
 *   continent beside it.
 */
export const SEDIMENT_SPREAD = 15000;
export const COLLAPSE_SPREAD = 12000;
export const CREEP_SPREAD = 12;
/** The erosion slider's usual setting, which the two rates above are for. */
export const USUAL_EROSION = 0.004;
/** The share of the sediment on a sinking plate that is scraped onto the upper plate; the rest goes down. */
export const WEDGE_SHARE = 0.5;
/** How many times finer the fold pattern is along the push than across it. */
export const FOLD_STRETCH = 5;
/** How high a volcanic island builds (about 1,200 m; continents sit at about 0.1 and up). */
export const ISLAND_HEIGHT = 0.18;
/** The tallest pile of volcanic rock the sea floor carries: enough to reach the surface from the deeps. */
export const SEAMOUNT_HEIGHT = 1.2;
/** The tallest volcanic field a hotspot builds on a continent. */
export const VOLCANIC_FIELD_HEIGHT = 0.3;

/** Metres in one unit of height, above the sea and below it alike. */
export const LAND_METRES = 6500;
/**
 * Isostasy: every column of rock floats on the mantle, and the surface
 * stands where the column's weight is carried.
 *
 * A layer of thickness t and density d, floating on mantle of density m,
 * adds t * (1 - d / m) to the height of the surface: the rest of it is
 * root. Every layer is kept as that height, so a column's surface is the
 * sum of its layers (`crust.ts`), and a layer's thickness and mass follow
 * from its density. Densities are in kg per cubic metre.
 */
export const MANTLE_DENSITY = 3300;
export const CRUST_DENSITY = 2800;
export const SEDIMENT_DENSITY = 2300;
export const VOLCANIC_DENSITY = 2900;
export const WATER_DENSITY = 1030;
const floats = (density: number) => 1 - density / MANTLE_DENSITY;
/** How much of a pile of sediment shows as height: the rest is the rock beneath sinking under it. */
export const SEDIMENT_FLOATS = floats(SEDIMENT_DENSITY);
/** Metres of sediment in a pile that adds a height of 1. */
export const SEDIMENT_METRES = LAND_METRES / SEDIMENT_FLOATS;
/** Metres of volcanic rock in a pile that adds a height of 1. */
export const VOLCANIC_METRES = LAND_METRES / floats(VOLCANIC_DENSITY);
/** Kilometres of crust under each unit of height. */
export const CRUST_KM_PER_HEIGHT = LAND_METRES / 1000 / floats(CRUST_DENSITY);
/**
 * The same rock is a different height as a different layer. A unit of
 * height of crust weighs as much as this many units of height of sediment,
 * or of volcanic rock: what is worn off bedrock is laid as that much more
 * sediment, and a pile that hardens into crust adds that much less.
 */
const massPerHeight = (density: number) => density / floats(density);
export const SEDIMENT_PER_CRUST = massPerHeight(CRUST_DENSITY) / massPerHeight(SEDIMENT_DENSITY);
export const VOLCANIC_PER_CRUST = massPerHeight(CRUST_DENSITY) / massPerHeight(VOLCANIC_DENSITY);
/**
 * Where a column's surface is under the sea, the water on it weighs it
 * down: it lies this many times deeper than it would with no sea.
 */
export const UNDER_WATER = MANTLE_DENSITY / (MANTLE_DENSITY - WATER_DENSITY);
/** A ridge makes crust about this thick, in km, and no column has less. */
export const OCEAN_CRUST_KM = 7;
export const OCEAN_CRUST = OCEAN_CRUST_KM / CRUST_KM_PER_HEIGHT;
/**
 * How deep sea floor lies as its plate cools, in metres (Stein and Stein's
 * fit to the world's oceans): as the square root of its age while it is
 * young, levelling off once the plate is cold right through.
 */
export const RIDGE_DEPTH_METRES = 2600;
export const OLD_FLOOR_METRES = 5651;
export const seaFloorMetres = (age: number) =>
  age < 20
    ? RIDGE_DEPTH_METRES + 365 * Math.sqrt(Math.max(age, 0))
    : OLD_FLOOR_METRES - 2473 * Math.exp(-0.0278 * age);
/**
 * The thickness of crust that stands at sea level on a plate that has
 * cooled, as a height: what a ridge makes, and as much again as old sea
 * floor lies deep once the sea is taken off it. About 33 km.
 */
/**
 * How hard a range bears outward under its own weight, on the same scale,
 * for each unit of its height squared: its crust's weight over its height
 * and over the root that floats it, (rho g h^2 / 2) x rho_m / (rho_m -
 * rho), about 9 x 10^4 newtons a metre for each metre of height squared.
 */
export const WEIGHT_PER_HEIGHT_SQUARED =
  (((CRUST_DENSITY * 9.8) / 2) *
    (MANTLE_DENSITY / (MANTLE_DENSITY - CRUST_DENSITY)) *
    LAND_METRES *
    LAND_METRES) /
  3e13;
export const SEA_LEVEL_CRUST = OCEAN_CRUST + OLD_FLOOR_METRES / UNDER_WATER / LAND_METRES;
export const NORMAL_CRUST_KM = SEA_LEVEL_CRUST * CRUST_KM_PER_HEIGHT;
/**
 * The least continental crust that makes a parcel continent: about 15 km.
 * Thinner than this it is sea floor with a little continental rock in it.
 * Between this and `SEA_LEVEL_CRUST` it is continent standing under water:
 * a stretched margin.
 */
export const CONTINENT_MIN = 0.35;
