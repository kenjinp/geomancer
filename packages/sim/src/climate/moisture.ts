import { LAPSE_RATE, type Surface } from "./energyBalance";
import { EARTH_GLOBE, type Globe, type Wind } from "./winds";

/**
 * Water in the air: where it evaporates, where the wind takes it, and
 * where it rains out. The water held in each column of air is carried by
 * the wind near the ground and mixed by storms, gains what evaporates
 * under it and loses what rains, until each month repeats.
 *
 * - Evaporation from the sea goes as the wind and as how far the air is
 *   from being full of water; from land it is that again, less as the
 *   soil dries. The soil holds what rain it can and gives it back over
 *   the dry months (Manabe's 1969 "bucket").
 * - Storms wring rain from the air along their tracks, full or not.
 * - Rain falls as the air fills: where the winds run
 *   together and pile water up (the tropical rain belt), and where air is
 *   carried into the cold. Where the winds part, the air dries out (the
 *   deserts under the subtropical highs).
 *
 * This is for flat ground. The rain that mountains wring out, and the
 * dry lee behind them, are worked out where the ground is known cell by
 * cell (`plateSim/views/rain.ts`).
 */
export type Moisture = {
  /** Rain and snow, in mm a day. */
  rain: Float32Array;
  /** Evaporation, in mm a day. */
  evaporation: Float32Array;
  /** How full of water the air is, 0 to 1 (and a little over where it is raining hard). */
  humidity: Float32Array;
  /** Water held in the column of air, in kg per square metre (mm if it all fell). */
  water: Float32Array;
  /** Share of the sky that is cloud, 0 to 1. */
  cloud: Float32Array;
  /** How freely the land gives up water to the air, 0 (dry soil) to 1. */
  wetness: Float32Array;
};

/** What the moisture is worked out from, for one month. */
export type Weather = {
  temperature: Float32Array;
  /** The sea's own surface temperature, where it differs from the air's. */
  sea?: Float32Array;
  low: Wind;
  storms: Float32Array;
};

/** What the weather is worked out from as a month goes on: how wet the land is, 0 to 1. */
export type Wet = { wetness: Float32Array };

/**
 * Water in a column of air that is full to the top, for each kg/kg its
 * lowest air holds, in kg per square metre: the weight of the air over
 * the ground, less because the air above is colder and holds less (water
 * thins out upward with a scale height of 2.5 km against the air's 8).
 */
const COLUMN = 101325 / 9.81 / (1 + 8 / 2.5);
/** The height over which air lifted up a slope has to drop its water, in m: that same 2.5 km. */
export const WATER_SCALE_HEIGHT = 2500;
/**
 * Rain from a column of air this full of water, in kg per square metre a
 * second. There is no point at which it starts: over a month, air that
 * is on the whole three fifths full has its showers, and rain grows
 * steeply as the air fills. Set from Earth: the fit of Bretherton, Peters
 * & Back (2004) to rain over the tropical seas.
 */
export const rainFrom = (fullness: number) => Math.exp(15.6 * (fullness - 0.603)) / 86400;
/**
 * Storms lift the air along their fronts and wring water out of air that
 * is nowhere near full on the month's average. This is the share of its
 * water a column loses each second for each unit of storm growth (see
 * `Winds.storms`). Set from Earth: under the storm tracks the air's water
 * falls and is replaced about every six days.
 */
const STORMS_WRING = 1 / (4 * 6 * 86400);
/** The share of the wind's water that the sea gives up to it each metre: the measured exchange coefficient, times the air's density. */
const EXCHANGE = 1.3e-3 * 1.2;
/** Gusts stir the air even when the month's mean wind is still: this much, in m/s, on top of it. */
const GUSTS = 3;
/**
 * Air at the sea's surface is fuller than the column above it: about 70%
 * full under the dry subtropical highs and 85% in the rainy tropics.
 * Set from Earth.
 */
const surfaceHumidity = (column: number) => 0.55 + 0.35 * Math.min(column, 1);
/** How fast storms and gusts mix the air's water sideways, in square metres a second: the usual figure for the lower air. */
const MIXING = 1.5e6;

const STEP = 3600;
const STEPS_PER_MONTH = 240;
/** The last of these steps of a month are what the month is taken to be. */
const COUNTED = 80;

/** The water vapour that air at this temperature holds when full, in kg for each kg of air at sea-level pressure. */
export const holds = (celsius: number) =>
  (0.622 * 611 * Math.exp((17.27 * celsius) / (celsius + 237.3))) / 101325;

/**
 * Water the soil can hold within reach of roots and the sun, in mm, and
 * how full it must be to give water as freely as open water does. The
 * usual figures (Manabe 1969); put in by hand.
 */
export const SOIL_HOLDS = 150;
const GIVES_FREELY_AT = 0.75;

/** The weather is asked for again this often, in steps: about once a day. */
const WEATHER_EVERY = 24;

/**
 * A year of moisture, month by month, carrying on from the water in the
 * soil (mm) and in the air that an earlier year ended with.
 *
 * The weather is not fixed for the month: `weatherFor` is asked for it
 * about once a day, and told the land's wetness as it then is, because
 * dry ground heats the air and turns the winds that bring the rain.
 */
export function solveMoisture(
  surface: Surface,
  seaIces: Float32Array[],
  weatherFor: (month: number, wet: Wet) => Weather,
  soilFrom?: Float32Array,
  from?: Float32Array,
  report: (done: number) => void = () => {},
  globe: Globe = EARTH_GLOBE,
): { months: Moisture[]; soil: Float32Array; water: Float32Array } {
  const { width, height, land, metres } = surface;
  const cells = width * height;
  const dLat = Math.PI / height;
  const dLon = (2 * Math.PI) / width;
  const latitude = (row: number) => Math.PI / 2 - (row + 0.5) * dLat;
  const { radius } = globe;
  const W = from ? Float64Array.from(from) : new Float64Array(cells).fill(10);
  const next = new Float64Array(cells);
  const soil = soilFrom ? Float64Array.from(soilFrom) : new Float64Array(cells).fill(SOIL_HOLDS);
  const out: Moisture[] = [];
  // How far the wind and the mixing move water across a square in a step
  // is capped, so that no square can be asked for more water than it
  // holds. Near the poles, where squares are narrow, that holds the water
  // back a little.
  const across = radius * dLat;
  const wet: Wet = { wetness: new Float32Array(cells) };
  for (let m = 0; m < seaIces.length; m++) {
    const seaIce = seaIces[m];
    let low: Wind = { east: new Float32Array(cells), north: new Float32Array(cells) };
    let storms: Float32Array = new Float32Array(cells);
    const moisture: Moisture = {
      rain: new Float32Array(cells),
      evaporation: new Float32Array(cells),
      humidity: new Float32Array(cells),
      water: new Float32Array(cells),
      cloud: new Float32Array(cells),
      wetness: new Float32Array(cells),
    };
    // What each column holds when full, and what the air would take up from open water under it.
    const full = new Float64Array(cells);
    const takes = new Float64Array(cells);
    const weather = () => {
      for (let cell = 0; cell < cells; cell++)
        wet.wetness[cell] = Math.min(soil[cell] / (GIVES_FREELY_AT * SOIL_HOLDS), 1);
      const { temperature, sea, ...air } = weatherFor(m, wet);
      ({ low, storms } = air);
      for (let cell = 0; cell < cells; cell++) {
        const ground = temperature[cell] - LAPSE_RATE * metres[cell] * land[cell];
        full[cell] = holds(ground) * COLUMN;
        const wind = Math.hypot(low.east[cell], low.north[cell], GUSTS);
        // The sea gives up water as its own surface is warm, not as the air is.
        const surface = sea
          ? land[cell] * holds(ground) + (1 - land[cell]) * holds(sea[cell])
          : holds(ground);
        takes[cell] = EXCHANGE * wind * surface;
      }
    };
    for (let step = 0; step < STEPS_PER_MONTH; step++) {
      if (step % WEATHER_EVERY === 0) {
        weather();
        report((m + step / STEPS_PER_MONTH) / seaIces.length);
      }
      const counted = step >= STEPS_PER_MONTH - COUNTED;
      for (let row = 0; row < height; row++) {
        const cosine = Math.cos(latitude(row));
        const along = radius * cosine * dLon;
        const mixAlong = Math.min((MIXING * STEP) / (along * along), 0.08);
        const mixAcross = (MIXING * STEP) / (across * across);
        const northEdge = row > 0 ? Math.cos(latitude(row) + dLat / 2) / cosine : 0;
        const southEdge = row < height - 1 ? Math.cos(latitude(row) - dLat / 2) / cosine : 0;
        for (let column = 0; column < width; column++) {
          const cell = row * width + column;
          const west = row * width + (column === 0 ? width - 1 : column - 1);
          const east = row * width + (column === width - 1 ? 0 : column + 1);
          const north = row > 0 ? cell - width : cell;
          const south = row < height - 1 ? cell + width : cell;
          // Water carried across each side, by the wind there, from whichever square it blows out of.
          const carry = (speed: number, span: number, behind: number, ahead: number) => {
            const share = Math.max(-0.15, Math.min(0.15, (speed * STEP) / span));
            return share * (share > 0 ? W[behind] : W[ahead]);
          };
          const eastward = carry((low.east[cell] + low.east[east]) / 2, along, cell, east);
          const westward = carry((low.east[west] + low.east[cell]) / 2, along, west, cell);
          const northward =
            carry((low.north[cell] + low.north[north]) / 2, across, cell, north) * northEdge;
          const southward =
            carry((low.north[south] + low.north[cell]) / 2, across, south, cell) * southEdge;
          let water =
            W[cell] -
            (eastward - westward) -
            (northward - southward) +
            mixAlong * (W[west] + W[east] - 2 * W[cell]) +
            mixAcross * (northEdge * (W[north] - W[cell]) + southEdge * (W[south] - W[cell]));
          const fullness = water / full[cell];
          const demand = takes[cell] * Math.max(1 - surfaceHumidity(fullness), 0);
          const wetness = Math.min(soil[cell] / (GIVES_FREELY_AT * SOIL_HOLDS), 1);
          const fromLand = Math.min(demand * wetness * STEP, soil[cell]);
          const evaporation =
            land[cell] * (fromLand / STEP) + (1 - land[cell]) * (1 - seaIce[cell]) * demand;
          water += evaporation * STEP;
          // No more can fall in a step than would leave the air a fifth full.
          const rain = Math.min(
            (rainFrom(water / full[cell]) + STORMS_WRING * storms[cell] * water) * STEP,
            Math.max(water - 0.2 * full[cell], 0),
          );
          water = Math.max(water - rain, 0);
          next[cell] = water;
          // What the soil cannot hold runs off.
          soil[cell] = Math.min(soil[cell] - fromLand + rain, SOIL_HOLDS);
          if (counted) {
            const perDay = 86400 / STEP / COUNTED;
            moisture.rain[cell] += rain * perDay;
            moisture.evaporation[cell] += evaporation * STEP * perDay;
            moisture.water[cell] += water / COUNTED;
            moisture.wetness[cell] += wetness / COUNTED;
          }
        }
      }
      W.set(next);
    }
    // Showers wander: over a month their rain is spread about where the
    // air was fullest, not laid down square by square.
    moisture.rain = spread(moisture.rain, width, height);
    for (let cell = 0; cell < cells; cell++) {
      const fullness = moisture.water[cell] / full[cell];
      moisture.humidity[cell] = fullness;
      // Cloud forms as the air fills: none in air a fifth full, overcast in air nine tenths full.
      moisture.cloud[cell] = Math.max(0, Math.min(1, (fullness - 0.2) / 0.7)) ** 1.5;
    }
    out.push(moisture);
  }
  return { months: out, soil: Float32Array.from(soil), water: Float32Array.from(W) };
}

/** Share a field out with the squares around (a quarter to each side's pair, twice over), losing none of it. */
function spread(field: Float32Array, width: number, height: number) {
  let from = field;
  for (let pass = 0; pass < 2; pass++) {
    const along = new Float32Array(from.length);
    for (let row = 0; row < height; row++)
      for (let column = 0; column < width; column++) {
        const base = row * width;
        const west = base + (column === 0 ? width - 1 : column - 1);
        const east = base + (column === width - 1 ? 0 : column + 1);
        along[base + column] = 0.25 * from[west] + 0.5 * from[base + column] + 0.25 * from[east];
      }
    // North and south by the squares' areas, so that what leaves one arrives in the next.
    const out = new Float32Array(from.length);
    const area = (row: number) => Math.cos(Math.PI / 2 - ((row + 0.5) * Math.PI) / height);
    for (let row = 0; row < height; row++)
      for (let column = 0; column < width; column++) {
        const cell = row * width + column;
        let kept = along[cell];
        if (row > 0) {
          const edge = 0.25 * Math.min(area(row), area(row - 1));
          kept += (edge * (along[cell - width] - along[cell])) / area(row);
        }
        if (row < height - 1) {
          const edge = 0.25 * Math.min(area(row), area(row + 1));
          kept += (edge * (along[cell + width] - along[cell])) / area(row);
        }
        out[cell] = kept;
      }
    from = out;
  }
  return from;
}
