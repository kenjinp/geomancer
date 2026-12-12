/**
 * The planet's climate: what the weather comes to, month by month, for the
 * geography there is. Plain numbers on a grid of latitude and longitude,
 * with no GPU and no DOM.
 *
 * - `orbit.ts`: the sunlight each latitude gets through the year.
 * - `energyBalance.ts`: the temperatures that sunlight gives.
 * - `winds.ts`: the pressure and winds those temperatures give.
 * - `moisture.ts`: the water those winds carry, and where it rains.
 * - `ocean.ts`: the currents the winds drive in the sea.
 * - `koppen.ts`: the climate zone a year of all that comes to.
 */
export { daylight, EARTH_ORBIT, sunAt, type Orbit } from "./orbit";
export {
  CLIMATE_HEIGHT,
  CLIMATE_WIDTH,
  DAYS_DIFFER,
  frozenShare,
  LAPSE_RATE,
  MONTHS,
  SEA_FREEZES,
  solveClimate,
  type Climate,
  type ClimateProgress,
  type Month,
  type Surface,
} from "./energyBalance";
export { EARTH_GLOBE, solveWinds, type Globe, type Wind, type Winds } from "./winds";
export {
  holds,
  rainFrom,
  solveMoisture,
  WATER_SCALE_HEIGHT,
  SOIL_HOLDS,
  type Moisture,
} from "./moisture";
export { isSea, solveCurrents, type Currents } from "./ocean";
export { KOPPEN, KOPPEN_RULES, koppenAt, yearOf, type Year } from "./koppen";

export { surfaceOf, type SurfaceSource } from "./surface";
