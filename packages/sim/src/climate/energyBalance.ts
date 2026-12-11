import { daylight, EARTH_ORBIT, type Orbit } from "./orbit";
import { solveMoisture, type Moisture, type Wet } from "./moisture";
import { yearOf, type Year } from "./koppen";
import { MIXED_DEPTH, solveCurrents, type Currents } from "./ocean";
import { EARTH_GLOBE, solveWinds, windsWith, type Wind, type Winds } from "./winds";

/**
 * The seasons' temperatures, from a balance of heat: each column of air and
 * the ground or sea under it is warmed by the sunlight it does not reflect,
 * cools to space the more the warmer it is, and passes heat to its
 * neighbours. The sea stores far more heat than land, so it lags the sun
 * and swings little; land follows the sun closely. This is the model of
 * North, Mengel & Short (1983), stepped through the year.
 *
 * It gives the temperature of the air at sea level. Higher ground is
 * colder by `LAPSE_RATE`.
 */

/** A planet's surface as the climate sees it: rows from the north pole to the south, columns east from longitude -180. */
export type Surface = {
  width: number;
  height: number;
  /** Share of each square that is land, 0 to 1. */
  land: Float32Array;
  /** Mean height of that land above the sea, in metres. */
  metres: Float32Array;
};

export type Month = Winds &
  Moisture & {
    /** The temperature of the sea's surface, in °C: the air's, but for what the currents do. On land, the air's. */
    sea: Float32Array;
    /** The sea's current at the surface, in m/s (nothing on land), and the water coming up from below, in m/s. */
    current: Wind;
    upwelling: Float32Array;
    /** Air temperature near the ground, as it would be at sea level, in °C. */
    temperature: Float32Array;
    /** Sunlight on the top of the air, in W per square metre, averaged over day and night. */
    insolation: Float32Array;
    /** Share of the sea that is frozen over, 0 to 1. */
    seaIce: Float32Array;
  };

export type Climate = {
  width: number;
  height: number;
  months: Month[];
  years: number;
  /** How much water the gyres carry between any two places, in millions of cubic metres a second. */
  gyres: Float32Array;
  /** What the year comes to, for telling the climate zones. */
  year: Year;
  /** Kept to carry on from: the temperature the balance of heat ended on, and the water in the soil and the air. */
  balanced: Float32Array;
  soil: Float32Array;
  water: Float32Array;
};

export const MONTHS = 12;
/** The grid the climate is worked out on: squares two degrees across, enough for fields this smooth. */
export const CLIMATE_WIDTH = 180;
export const CLIMATE_HEIGHT = 90;

/** Air cools by this much for every metre climbed: the average found in the Earth's lower air, in K. */
export const LAPSE_RATE = 0.0065;
/** Sea water freezes at this, in °C. */
export const SEA_FREEZES = -1.8;
/**
 * A month whose mean is at freezing is not all frost or all thaw: days
 * within it differ by about this much either way, in K.
 */
export const DAYS_DIFFER = 3;

/**
 * Heat lost to space, in W per square metre: `LOSS_AT_ZERO` at 0 °C and
 * `LOSS_PER_DEGREE` more for each degree. Set from Earth: a fit to what
 * satellites measure, which folds in its greenhouse gases and clouds
 * (North, Cahalan & Coakley 1981).
 */
const LOSS_AT_ZERO = 203.3;
const LOSS_PER_DEGREE = 2.09;
/**
 * How readily the air carries heat sideways, in W per square metre for a
 * degree's difference across one radian. Set from Earth: North, Mengel &
 * Short's (1983) figure.
 */
const CARRIED = 0.649;
/** The heat in a cubic metre of sea water for each degree, in J. */
const SEA_HEAT = 4.1e6;
/**
 * Share of sunlight the air and its clouds send back to space before it
 * reaches the ground: more the lower the sun, since low light crosses more
 * of them. Set from Earth: what satellites see over open ocean, about a
 * sixth under a high sun and a third at 60° south, a quarter over all. It stands in for
 * clouds until they are worked out.
 */
const AIR_ALBEDO_LOW_SUN = 0.5;
const AIR_ALBEDO_PER_HEIGHT = 0.4;
/** Share of the light reaching it that each kind of surface sends back: measured values. */
const SEA_ALBEDO = 0.07;
const LAND_ALBEDO = 0.17;
const SNOW_ALBEDO = 0.55;

/**
 * What the planet sends back in all: the air's share, then the ground's
 * share of what got through, which has to get out through the air again
 * (and some of that is sent back down, and so on).
 */
const planetAlbedo = (air: number, ground: number) =>
  air + ((1 - air) * (1 - air) * ground) / (1 - air * ground);

/**
 * Heat to warm a column by a degree, in J per square metre.
 *
 * Over land: the soil a year's swing reaches and the lower air that
 * follows the ground. Set from Earth: the middle of a continent is warmest
 * about a month after midsummer, and this is the store that gives that lag.
 */
const OVER_LAND = 0.55e7;
/** The air over the sea. The sea's own store is its stirred layer, whose depth changes through the year. */
const OVER_SEA_AIR = 1.02e7;
/**
 * The sea's stirred layer (Kraus & Turner 1967). The wind stirs the top
 * of the sea; warming it from above makes it lighter and harder to stir
 * down, so while the sea gains heat only a thin layer is stirred, as
 * deep as the wind's work can mix that heat: `STIRS` times the cube of
 * the wind's speed, in m³/s³, from the drag of air on water and the
 * share of the wind's work that goes into mixing (1.25 of the water's
 * own friction speed cubed, twice over). Before the winds are known a
 * typical one is used. When it loses heat the top grows heavy and sinks,
 * and the layer deepens until it is mixed to its winter depth. So the
 * sea warms fast and far in summer and cools slowly in winter.
 *
 * Set from Earth: the winter depth, about 120 m in the middle
 * latitudes. The least depth is what waves alone keep mixed.
 */
const STIRS = 4.7e-9;
const TYPICAL_WIND = 7.5;
/** Gusts add this to the month's mean wind, in m/s (as for evaporation). */
const GUSTS = 3;
const STIRRED_AT_MOST = 120;
const STIRRED_AT_LEAST = 10;
const GRAVITY = 9.81;
/** Sea ice a couple of metres thick, which cuts the air off from the water below. */
const OVER_SEA_ICE = OVER_LAND + 0.4e7;

/**
 * Over dry ground the sun's heat cannot go into evaporating water, and
 * goes into the air near the ground, which is hotter than the column
 * above it would suggest; under dry, cloudless skies the ground also
 * loses more heat at night. This is the share of sunlight that reaches
 * and is taken up by the ground, what dry nights take back (W per square
 * metre), and how freely the ground's spare heat passes up through the
 * air (W per square metre for each degree). The last two are set from
 * Earth: the Sahara is 10 °C hotter in July than the balance of heat
 * alone gives, and no hotter in January.
 */
/** How many times the year is gone round for the winds, rain and dry ground to agree. */
const ROUNDS = 2;
const REACHES_GROUND = 0.58;
const DRY_NIGHTS = 100;
const GROUND_TO_AIR = 17;

const STEPS_PER_MONTH = 4;
/** Each going-over moves the temperatures this much further than it found: they settle in far fewer goes. */
const OVERSHOOT = 1.6;
/** The year is run again until no place's yearly mean moves by more than this, in K. */
const SETTLED = 0.05;
const MOST_YEARS = 60;

/** Share of days below a freezing point in a month with this mean. */
export const frozenShare = (temperature: number, freezes: number) =>
  1 / (1 + Math.exp((temperature - freezes) / (DAYS_DIFFER / 2)));

/**
 * The share of the heat reaching wet ground that goes into drying it
 * and not into warming the air: more the warmer it is, since warm air
 * takes up water more readily (Priestley & Taylor 1972). About half at
 * freezing, all of it above 30 °C.
 */
function dries(celsius: number) {
  const full = 0.6108 * Math.exp((17.27 * celsius) / (celsius + 237.3));
  const steepens = (4098 * full) / (celsius + 237.3) ** 2;
  return Math.min((1.26 * steepens) / (steepens + 0.066), 1);
}

/** How far along the working out is: which part, and the share of it done, 0 to 1. */
export type ClimateProgress = { stage: "temperature" | "winds and rain"; done: number };

export function solveClimate(
  surface: Surface,
  orbit: Orbit = EARTH_ORBIT,
  from?: Climate,
  report: (progress: ClimateProgress) => void = () => {},
): Climate {
  const { width, height, land, metres } = surface;
  const cells = width * height;
  const dLat = Math.PI / height;
  const dLon = (2 * Math.PI) / width;
  const latitude = (row: number) => Math.PI / 2 - (row + 0.5) * dLat;
  const { radius } = EARTH_GLOBE;
  // What a square passes to its neighbours east and west, north, and south.
  const east = new Float64Array(height);
  const north = new Float64Array(height);
  const south = new Float64Array(height);
  for (let row = 0; row < height; row++) {
    const c = Math.cos(latitude(row));
    east[row] = CARRIED / (c * c * dLon * dLon);
    north[row] = (CARRIED * Math.cos(latitude(row) + dLat / 2)) / (c * dLat * dLat);
    south[row] = (CARRIED * Math.cos(latitude(row) - dLat / 2)) / (c * dLat * dLat);
  }
  north[0] = 0;
  south[height - 1] = 0;

  const steps = MONTHS * STEPS_PER_MONTH;
  const dt = orbit.yearSeconds / steps;
  const sameGrid = from && from.width === width && from.height === height;
  const T = new Float64Array(cells);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      // Carried on from the last answer, or a first guess with no ice
      // anywhere: a planet can also settle frozen over from pole to pole,
      // and stays so once it is, so it is started warm.
      T[cell] = sameGrid ? from.balanced[cell] : 30 * Math.cos(latitude(row)) ** 2;
    }
  const months = Array.from({ length: MONTHS }, () => ({
    temperature: new Float32Array(cells),
    sea: new Float32Array(cells),
    insolation: new Float32Array(cells),
    seaIce: new Float32Array(cells),
  }));
  const known = new Float64Array(cells);
  const hold = new Float64Array(cells);
  const meanBefore = new Float64Array(cells).fill(Number.NaN);
  const before = Float64Array.from(T);
  const mean = new Float64Array(cells);
  let years = 0;
  // Twice: first with a still sea, for the winds; then with the currents
  // those winds drive carrying the sea's warmth about.
  let sea: Currents | undefined;
  let lows: Wind[] | undefined;
  const deep = new Float64Array(cells).fill(Infinity);
  const from0 = new Float64Array(cells);
  const from1 = new Float64Array(cells);
  const differs = new Float64Array(cells);
  const gives = new Float64Array(cells);
  // The sea's stirred layer: how deep it is now, and the temperature of
  // the water it has left behind beneath it, down to its winter depth.
  const stirred = new Float64Array(cells).fill(MIXED_DEPTH);
  const leftBelow = Float64Array.from(T);
  const restir = (cell: number, surface: number, gains: number, stirring: number) => {
    const depth = stirred[cell];
    // Stirred to the bottom, there is nothing left below to differ.
    const below = depth >= STIRRED_AT_MOST ? surface : leftBelow[cell];
    // Sea water swells more for each degree the warmer it is, so warm water floats more firmly.
    const swells = 1e-4 * Math.max(0.52 + 0.12 * surface - 0.001 * surface * surface, 0.3);
    let next = depth;
    if (surface < below) next = STIRRED_AT_MOST;
    else if (gains > 0)
      next = Math.min(
        Math.max((stirring * SEA_HEAT) / (swells * GRAVITY * gains), STIRRED_AT_LEAST),
        STIRRED_AT_MOST,
      );
    else
      next = Math.min(
        depth + (stirring * dt) / (swells * GRAVITY * depth * Math.max(surface - below, 1e-3)),
        STIRRED_AT_MOST,
      );
    stirred[cell] = next;
    if (next < depth) {
      // The layer thins: what it leaves keeps its warmth, below.
      leftBelow[cell] =
        (below * (STIRRED_AT_MOST - depth) + surface * (depth - next)) / (STIRRED_AT_MOST - next);
      return surface;
    }
    // It deepens: the water it takes in is mixed through it.
    return (surface * depth + below * (next - depth)) / next;
  };
  // The wait, shared out as it was timed: a first pass, then the winds
  // and currents that pass gives, then a second pass with them.
  const WINDS_FROM = 0.6;
  const SECOND_FROM = 0.8;
  const along = (pass: number, share: number) =>
    report({
      stage: "temperature",
      done: pass === 0 ? WINDS_FROM * share : SECOND_FROM + (1 - SECOND_FROM) * share,
    });
  for (let pass = 0; pass < 2; pass++) {
    let first: number | undefined;
    // How far along this pass has been said to be: it is never taken back.
    let shown = 0;
    meanBefore.fill(Number.NaN);
    for (years = 0; years < MOST_YEARS; ) {
      mean.fill(0);
      for (const month of months) {
        month.temperature.fill(0);
        month.sea.fill(0);
        month.seaIce.fill(0);
      }
      for (let step = 0; step < steps; step++) {
        const month = months[Math.floor(step / STEPS_PER_MONTH)];
        const moved = sea?.months[Math.floor(step / STEPS_PER_MONTH)];
        const blows = lows?.[Math.floor(step / STEPS_PER_MONTH)];
        if (moved)
          stir(T, differs, gives, from1, from0, moved, deep, land, width, height, dt, radius);
        for (let row = 0; row < height; row++) {
          const sun = daylight(orbit, latitude(row), (step + 0.5) / steps);
          const air = Math.max(AIR_ALBEDO_LOW_SUN - AIR_ALBEDO_PER_HEIGHT * sun.height, 0);
          for (let column = 0; column < width; column++) {
            const cell = row * width + column;
            const snow = frozenShare(T[cell] - LAPSE_RATE * metres[cell], 0);
            const ice = frozenShare(T[cell], SEA_FREEZES);
            const ground =
              land[cell] * (LAND_ALBEDO + (SNOW_ALBEDO - LAND_ALBEDO) * snow) +
              (1 - land[cell]) * (SEA_ALBEDO + (SNOW_ALBEDO - SEA_ALBEDO) * ice);
            const albedo = planetAlbedo(air, ground);
            const gains = sun.insolation * (1 - albedo) - LOSS_AT_ZERO - LOSS_PER_DEGREE * T[cell];
            if (land[cell] < 0.5 && ice < 0.5) {
              const wind = blows
                ? Math.hypot(blows.east[cell], blows.north[cell], GUSTS)
                : TYPICAL_WIND;
              T[cell] = restir(cell, T[cell], gains, STIRS * wind ** 3);
            }
            const stores =
              land[cell] * OVER_LAND +
              (1 - land[cell]) *
                (ice * OVER_SEA_ICE + (1 - ice) * (stirred[cell] * SEA_HEAT + OVER_SEA_AIR));
            hold[cell] = stores / dt;
            known[cell] =
              hold[cell] * T[cell] + sun.insolation * (1 - albedo) - LOSS_AT_ZERO + gives[cell];
            month.insolation[cell] = sun.insolation;
            month.seaIce[cell] += ice / STEPS_PER_MONTH;
          }
        }
        // A first guess at the step's end: as much change again as in the last step.
        for (let cell = 0; cell < cells; cell++) {
          const now = T[cell];
          T[cell] += now - before[cell];
          before[cell] = now;
        }
        relax(T, known, hold, east, north, south, width, height);
        for (let cell = 0; cell < cells; cell++) {
          month.temperature[cell] += T[cell] / STEPS_PER_MONTH;
          month.sea[cell] += (T[cell] + differs[cell]) / STEPS_PER_MONTH;
          mean[cell] += T[cell] / steps;
        }
      }
      years++;
      let moved = 0;
      for (let cell = 0; cell < cells; cell++) {
        moved = Math.max(moved, Math.abs(mean[cell] - meanBefore[cell]));
        meanBefore[cell] = mean[cell];
      }
      // Each year closes a steady share of what is left, so how far along it is goes by the logarithm.
      // (The first year has no year before it to differ from.)
      if (Number.isFinite(moved)) {
        first ??= Math.max(moved, SETTLED);
        shown = Math.max(
          shown,
          Math.min(Math.log(first / moved) / Math.log(first / SETTLED + 1e-9), 1) || 0,
        );
      }
      along(pass, shown);
      if (sea) under(deep, months, sea, land, width, height, radius, 25);
      if (moved < SETTLED) break;
    }
    if (pass === 0) {
      const between = SECOND_FROM - WINDS_FROM;
      lows = months.map((month, index) => {
        const { low } = solveWinds(surface, month);
        report({
          stage: "temperature",
          done: WINDS_FROM + (between * 0.8 * (index + 1)) / months.length,
        });
        return low;
      });
      sea = solveCurrents(surface, lows);
      report({ stage: "temperature", done: WINDS_FROM + between * 0.9 });
      under(deep, months, sea, land, width, height, radius, 300);
    }
  }
  // Winds and moisture need each other: the winds carry the water, and
  // where the soil has dried the sun's heat goes into the air over it,
  // which lowers the pressure and draws the winds in until their rain
  // wets the soil again (a monsoon). So the year is stepped through with
  // the winds worked out again about once a day from the soil as it
  // then is, and gone round twice so that one year is like the last.
  const balanced = Float32Array.from(T);
  const base = months.map((month) => Float32Array.from(month.temperature));
  const winds: Winds[] = [];
  const felt: Float64Array[] = [];
  const groundHeat = new Float32Array(cells);
  const weatherFor = (m: number, wet: Wet) => {
    const month = months[m];
    for (let cell = 0; cell < cells; cell++) {
      const net = REACHES_GROUND * month.insolation[cell] - DRY_NIGHTS;
      // Heat the ground gains goes first into drying it, as far as it is
      // wet and the air is warm enough to take the water; heat it loses
      // comes out of the air whether it is wet or dry.
      const spare = net > 0 ? net * (1 - wet.wetness[cell] * dries(base[m][cell])) : net;
      groundHeat[cell] = (land[cell] * spare) / GROUND_TO_AIR;
      month.temperature[cell] = base[m][cell] + groundHeat[cell];
    }
    const solved = windsWith(surface, month, undefined, { felt: felt[m], groundHeat });
    winds[m] = solved.winds;
    felt[m] = solved.felt;
    return {
      temperature: month.temperature,
      sea: month.sea,
      low: solved.winds.low,
      storms: solved.winds.storms,
    };
  };
  const seaIces = months.map((month) => month.seaIce);
  let moisture = {
    soil: sameGrid ? from.soil : undefined,
    water: sameGrid ? from.water : undefined,
  };
  let solved!: ReturnType<typeof solveMoisture>;
  for (let round = 0; round < ROUNDS; round++) {
    solved = solveMoisture(surface, seaIces, weatherFor, moisture.soil, moisture.water, (done) =>
      report({ stage: "winds and rain", done: (round + done) / ROUNDS }),
    );
    moisture = solved;
  }
  return {
    width,
    height,
    months: months.map((month, m) => ({
      ...month,
      ...winds[m],
      ...solved.months[m],
      current: sea!.months[m].current,
      upwelling: sea!.months[m].upwelling,
    })),
    gyres: sea!.gyres,
    year: yearOf(
      months.map((month, m) => ({ temperature: month.temperature, rain: solved.months[m].rain })),
    ),
    years,
    balanced,
    soil: solved.soil,
    water: solved.water,
  };
}

/** The water under the surface layer is this thick, in m: down to where the gyres' warm water ends. */
const UNDER_DEPTH = 230;
const YEAR_SECONDS = 365.25 * 86400;

/**
 * The temperature of the water under the surface layer, which is what
 * comes up where the winds draw it.
 *
 * It is surface water that went under: at winter's end the surface is
 * at its coldest and mixed deepest, and that is the water left below
 * when spring warms the top (Stommel 1979). Where the winds push water
 * down it goes under at that temperature, and then the gyres carry it
 * along beneath the surface: towards the equator in the subtropics,
 * which is why what comes up along the equator and off the western
 * shores of the continents is cooler than the sea around it. It is
 * never warmer than the surface gets in winter where it lies, since
 * then the two would mix.
 */
function under(
  deep: Float64Array,
  months: { sea: Float32Array }[],
  sea: Currents,
  land: Float32Array,
  width: number,
  height: number,
  radius: number,
  rounds: number,
) {
  const cells = width * height;
  const winter = new Float64Array(cells);
  const down = new Float64Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    let coldest = Infinity;
    for (const month of months) coldest = Math.min(coldest, month.sea[cell]);
    winter[cell] = Math.max(coldest, SEA_FREEZES);
    for (const current of sea.months)
      down[cell] += Math.max(-current.upwelling[cell], 0) / sea.months.length;
    if (!(deep[cell] <= winter[cell])) deep[cell] = winter[cell];
  }
  const scratch = new Float64Array(cells);
  const dt = YEAR_SECONDS / 5;
  for (let round = 0; round < rounds; round++) {
    carry(deep, scratch, sea.gyre, land, width, height, dt, radius);
    for (let cell = 0; cell < cells; cell++) {
      deep[cell] += (1 - Math.exp((-down[cell] * dt) / UNDER_DEPTH)) * (winter[cell] - deep[cell]);
      if (deep[cell] > winter[cell]) deep[cell] = winter[cell];
    }
  }
}

/**
 * How fast the sea's surface and the air over it come to the same
 * temperature, in W per square metre for each degree between them: by
 * touch, by evaporation and by their glow. Measured over whole ocean
 * basins: about 20 (Frankignoul & Kestenare 2002).
 */
const AIR_SEA = 20;

/**
 * What the currents do to the sea in one step.
 *
 * The temperature worked out above is the air's, and with a still sea
 * the sea's too. The currents make the sea's surface differ from it:
 * they carry its warmth along, and where the winds draw water up, what
 * comes up takes the place of as much of the surface layer. `differs`
 * is by how much, and it is always giving itself up to the air, which
 * is how a warm current warms the land downwind of it and a cold one
 * cools it. `gives` is that heat, in W per square metre.
 *
 * Only the differences from east to west are made: each ring of
 * latitude's sea is left, on the whole, as warm as it was. How much heat
 * goes from the tropics to the poles by air and sea together is already
 * set (from Earth's, see CARRIED), and the currents' share of it must
 * not be counted twice. What the currents add is which side of an ocean
 * gets the warmth.
 */
function stir(
  T: Float64Array,
  differs: Float64Array,
  gives: Float64Array,
  sea: Float64Array,
  scratch: Float64Array,
  moved: Currents["months"][number],
  deep: Float64Array,
  land: Float32Array,
  width: number,
  height: number,
  dt: number,
  radius: number,
) {
  const cells = width * height;
  for (let cell = 0; cell < cells; cell++) sea[cell] = T[cell] + differs[cell];
  carry(sea, scratch, moved.carries, land, width, height, dt, radius);
  const keeps = 1 / (1 + (AIR_SEA * dt) / (MIXED_DEPTH * SEA_HEAT));
  for (let row = 0; row < height; row++) {
    let sum = 0;
    let over = 0;
    for (let cell = row * width; cell < (row + 1) * width; cell++) {
      if (land[cell] >= 1) continue;
      const frozen = frozenShare(sea[cell], SEA_FREEZES);
      const risen = (Math.max(moved.upwelling[cell], 0) * dt * (1 - frozen)) / MIXED_DEPTH;
      sea[cell] += Math.min(risen, 1) * Math.min(deep[cell] - sea[cell], 0);
      sum += (1 - land[cell]) * (sea[cell] - scratch[cell]);
      over += 1 - land[cell];
    }
    for (let cell = row * width; cell < (row + 1) * width; cell++) {
      if (land[cell] >= 1) {
        differs[cell] = 0;
        gives[cell] = 0;
        continue;
      }
      const now = differs[cell] + sea[cell] - scratch[cell] - sum / over;
      differs[cell] = now * keeps;
      gives[cell] = ((1 - land[cell]) * MIXED_DEPTH * SEA_HEAT * (now - differs[cell])) / dt;
    }
  }
}

/**
 * Move the sea's warmth with the currents for one step: each square of
 * sea takes the temperature of the water that the current brings to it,
 * found by looking back up the current.
 */
function carry(
  T: Float64Array,
  scratch: Float64Array,
  carries: Wind,
  land: Float32Array,
  width: number,
  height: number,
  dt: number,
  radius: number,
) {
  scratch.set(T);
  const dLat = Math.PI / height;
  const dLon = (2 * Math.PI) / width;
  for (let row = 0; row < height; row++) {
    const cosine = Math.cos(Math.PI / 2 - (row + 0.5) * dLat);
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      if (land[cell] >= 1) continue;
      // Where the water was a step ago, in squares: rows count southward.
      const y = Math.min(
        Math.max(row + (carries.north[cell] * dt) / (radius * dLat), 0),
        height - 1,
      );
      const x = column - (carries.east[cell] * dt) / (radius * cosine * dLon);
      const row0 = Math.min(Math.floor(y), height - 2);
      const column0 = Math.floor(x);
      const fy = y - row0;
      const fx = x - column0;
      let sum = 0;
      let weight = 0;
      for (let dr = 0; dr < 2; dr++)
        for (let dc = 0; dc < 2; dc++) {
          const at = (row0 + dr) * width + ((((column0 + dc) % width) + width) % width);
          const w = (dr ? fy : 1 - fy) * (dc ? fx : 1 - fx) * (1 - land[at]);
          sum += w * scratch[at];
          weight += w;
        }
      if (weight > 0.3) T[cell] = sum / weight;
    }
  }
}

/**
 * Find the temperatures at the end of a step: each square's own balance
 * with its neighbours' new temperatures. A whole ring of latitude is
 * solved at once (its squares are tightly bound to each other near the
 * poles, where they are narrow), and the rings gone over until they stop
 * moving.
 */
function relax(
  T: Float64Array,
  known: Float64Array,
  hold: Float64Array,
  east: Float64Array,
  north: Float64Array,
  south: Float64Array,
  width: number,
  height: number,
) {
  const diagonal = new Float64Array(width);
  const right = new Float64Array(width);
  const y = new Float64Array(width);
  const z = new Float64Array(width);
  for (let sweep = 0; sweep < 400; sweep++) {
    let moved = 0;
    // Down the planet and back up, so that news travels both ways alike.
    for (let pass = 0; pass < height; pass++) {
      const row = sweep % 2 ? height - 1 - pass : pass;
      const e = east[row];
      const n = north[row];
      const s = south[row];
      const base = row * width;
      // A ring: -e T[c-1] + d T[c] - e T[c+1] = r, joined end to end.
      // Solved as a chain with the join put back after (Sherman-Morrison).
      for (let c = 0; c < width; c++) {
        const cell = base + c;
        diagonal[c] = hold[cell] + LOSS_PER_DEGREE + 2 * e + n + s;
        right[c] =
          known[cell] + (n > 0 ? n * T[cell - width] : 0) + (s > 0 ? s * T[cell + width] : 0);
        z[c] = 0;
      }
      const gamma = -diagonal[0];
      diagonal[0] -= gamma;
      diagonal[width - 1] -= (e * e) / gamma;
      z[0] = gamma;
      z[width - 1] = -e;
      for (let c = 1; c < width; c++) {
        const m = -e / diagonal[c - 1];
        diagonal[c] += m * e;
        right[c] -= m * right[c - 1];
        z[c] -= m * z[c - 1];
      }
      y[width - 1] = right[width - 1] / diagonal[width - 1];
      z[width - 1] /= diagonal[width - 1];
      for (let c = width - 2; c >= 0; c--) {
        y[c] = (right[c] + e * y[c + 1]) / diagonal[c];
        z[c] = (z[c] + e * z[c + 1]) / diagonal[c];
      }
      const factor = (y[0] - (e * y[width - 1]) / gamma) / (1 + z[0] - (e * z[width - 1]) / gamma);
      for (let c = 0; c < width; c++) {
        const change = OVERSHOOT * (y[c] - factor * z[c] - T[base + c]);
        if (Math.abs(change) > moved) moved = Math.abs(change);
        T[base + c] += change;
      }
    }
    if (moved < 1e-3) return;
  }
}
