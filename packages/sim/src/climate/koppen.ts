/**
 * Climate zones after Köppen and Geiger, by the rules of Peel, Finlayson
 * & McMahon (2007): what a year's temperatures and rain come to, which
 * is also, near enough, what grows there. The thresholds are theirs,
 * drawn where the world's vegetation changes; nothing here is set from
 * this model.
 */

/**
 * The zones, in the order of their numbers, for classifying and for
 * drawing a legend. `color` is the map-makers' colour for the zone;
 * `ground` is about what its ground looks like from above with what
 * grows there, snow apart: by eye from satellite pictures of Earth.
 */
export const KOPPEN = [
  {
    code: "Af",
    name: "tropical rainforest",
    color: "#0000ff",
    ground: "#1f4d1c",
    note: "hot all year, no dry month",
  },
  {
    code: "Am",
    name: "tropical monsoon forest",
    color: "#0078ff",
    ground: "#2a5a22",
    note: "hot all year, a short dry season the monsoon makes up for",
  },
  {
    code: "Aw",
    name: "savanna",
    color: "#46aafa",
    ground: "#6f7f3a",
    note: "hot all year, with a long dry season",
  },
  {
    code: "BWh",
    name: "hot desert",
    color: "#ff0000",
    ground: "#d9b98a",
    note: "under half the rain the heat would take up",
  },
  {
    code: "BWk",
    name: "cold desert",
    color: "#ff9696",
    ground: "#b8a488",
    note: "as dry, and cool",
  },
  {
    code: "BSh",
    name: "hot steppe",
    color: "#f5a500",
    ground: "#b39a5e",
    note: "dry grassland and scrub",
  },
  {
    code: "BSk",
    name: "cold steppe",
    color: "#ffdc64",
    ground: "#9c9466",
    note: "dry grassland, cool",
  },
  {
    code: "Csa",
    name: "mediterranean, hot summer",
    color: "#ffff00",
    ground: "#7c8048",
    note: "dry hot summer, wet mild winter: scrub and open woodland",
  },
  {
    code: "Csb",
    name: "mediterranean, warm summer",
    color: "#c8c800",
    ground: "#687a42",
    note: "dry warm summer, wet mild winter",
  },
  {
    code: "Csc",
    name: "mediterranean, cold summer",
    color: "#969600",
    ground: "#62744a",
    note: "dry short summer, wet mild winter",
  },
  {
    code: "Cwa",
    name: "monsoon subtropical",
    color: "#96ff96",
    ground: "#4f7032",
    note: "dry winter, hot wet summer",
  },
  {
    code: "Cwb",
    name: "subtropical highland",
    color: "#64c864",
    ground: "#4a6c34",
    note: "dry winter, warm wet summer",
  },
  {
    code: "Cwc",
    name: "cold subtropical highland",
    color: "#329632",
    ground: "#52683c",
    note: "dry winter, short cool summer",
  },
  {
    code: "Cfa",
    name: "humid subtropical",
    color: "#c8ff50",
    ground: "#3f682c",
    note: "rain all year, hot summer: broadleaf forest",
  },
  {
    code: "Cfb",
    name: "oceanic",
    color: "#64ff50",
    ground: "#3a6530",
    note: "rain all year, warm summer: temperate forest",
  },
  {
    code: "Cfc",
    name: "subpolar oceanic",
    color: "#32c800",
    ground: "#4a6a3e",
    note: "rain all year, short cool summer",
  },
  {
    code: "Dsa",
    name: "continental, dry hot summer",
    color: "#ff00ff",
    ground: "#7a7f4c",
    note: "freezing winter, dry hot summer",
  },
  {
    code: "Dsb",
    name: "continental, dry warm summer",
    color: "#c800c8",
    ground: "#66763f",
    note: "freezing winter, dry warm summer",
  },
  {
    code: "Dsc",
    name: "boreal, dry summer",
    color: "#963296",
    ground: "#4c5f3a",
    note: "long freezing winter, short dry summer",
  },
  {
    code: "Dsd",
    name: "boreal, dry summer, bitter winter",
    color: "#966496",
    ground: "#4a5a3a",
    note: "coldest month under -38 °C",
  },
  {
    code: "Dwa",
    name: "continental monsoon, hot summer",
    color: "#aaafff",
    ground: "#5f7838",
    note: "freezing dry winter, hot wet summer",
  },
  {
    code: "Dwb",
    name: "continental monsoon, warm summer",
    color: "#5a78dc",
    ground: "#527036",
    note: "freezing dry winter, warm wet summer",
  },
  {
    code: "Dwc",
    name: "boreal, dry winter",
    color: "#4b50b4",
    ground: "#3e5632",
    note: "long freezing dry winter: taiga",
  },
  {
    code: "Dwd",
    name: "boreal, dry bitter winter",
    color: "#320087",
    ground: "#3c5033",
    note: "coldest month under -38 °C",
  },
  {
    code: "Dfa",
    name: "continental, hot summer",
    color: "#00ffff",
    ground: "#4d7333",
    note: "freezing winter, hot summer, rain all year: mixed forest and prairie",
  },
  {
    code: "Dfb",
    name: "continental, warm summer",
    color: "#37c8ff",
    ground: "#3f6630",
    note: "freezing winter, warm summer: mixed forest",
  },
  {
    code: "Dfc",
    name: "boreal",
    color: "#007d7d",
    ground: "#2f4f2c",
    note: "long freezing winter, short summer: taiga",
  },
  {
    code: "Dfd",
    name: "boreal, bitter winter",
    color: "#00465f",
    ground: "#34502f",
    note: "coldest month under -38 °C",
  },
  {
    code: "ET",
    name: "tundra",
    color: "#b2b2b2",
    ground: "#8a8468",
    note: "no month as warm as 10 °C",
  },
  {
    code: "EF",
    name: "ice cap",
    color: "#666666",
    ground: "#e8eef2",
    note: "no month above freezing",
  },
] as const;

/** The numbers the rules are drawn at (Peel et al. 2007): °C, and mm of rain. */
export const KOPPEN_RULES = {
  tropical: 18,
  summer: 10,
  freezing: 0,
  hotSummer: 22,
  bitter: -38,
  warmMonths: 4,
  hotDry: 18,
  /** Rain is "in one season" when this share of it is. */
  inOneSeason: 0.7,
  noDryMonth: 60,
  drySummerUnder: 40,
} as const;

/**
 * What the rules need of a year, for each square of the climate's grid.
 * Temperatures are at sea level, in °C, and all of them come down
 * together with the ground's height. Summer is the warmer half of the
 * year (April to September, or October to March).
 */
export type Year = {
  /** The coldest and the warmest month, the year's mean, and the fourth warmest month (four months are over 10 °C when it is). */
  coldest: Float32Array;
  warmest: Float32Array;
  mean: Float32Array;
  fourth: Float32Array;
  /** The year's rain, in mm; the driest month's; and the share of the year's that falls in summer. */
  rain: Float32Array;
  driest: Float32Array;
  summerShare: Float32Array;
  /** The driest and wettest month of summer and of winter, in mm. */
  summerDriest: Float32Array;
  summerWettest: Float32Array;
  winterDriest: Float32Array;
  winterWettest: Float32Array;
};

const DAYS_IN_MONTH = 365.25 / 12;

/** A year's figures from its twelve months (temperature in °C, rain in mm a day). */
export function yearOf(months: { temperature: Float32Array; rain: Float32Array }[]): Year {
  const cells = months[0].temperature.length;
  const field = () => new Float32Array(cells);
  const year: Year = {
    coldest: field(),
    warmest: field(),
    mean: field(),
    fourth: field(),
    rain: field(),
    driest: field(),
    summerShare: field(),
    summerDriest: field(),
    summerWettest: field(),
    winterDriest: field(),
    winterWettest: field(),
  };
  const warm = new Float64Array(months.length);
  for (let cell = 0; cell < cells; cell++) {
    let mean = 0;
    let midYear = 0;
    for (let m = 0; m < months.length; m++) {
      warm[m] = months[m].temperature[cell];
      mean += warm[m] / months.length;
      // Months 3 to 8 are April to September.
      midYear += m >= 3 && m <= 8 ? warm[m] : -warm[m];
    }
    let rain = 0;
    let inSummer = 0;
    let driest = Infinity;
    let summerDriest = Infinity;
    let winterDriest = Infinity;
    let summerWettest = 0;
    let winterWettest = 0;
    for (let m = 0; m < months.length; m++) {
      const fell = months[m].rain[cell] * DAYS_IN_MONTH;
      rain += fell;
      driest = Math.min(driest, fell);
      if (m >= 3 && m <= 8 === midYear >= 0) {
        inSummer += fell;
        summerDriest = Math.min(summerDriest, fell);
        summerWettest = Math.max(summerWettest, fell);
      } else {
        winterDriest = Math.min(winterDriest, fell);
        winterWettest = Math.max(winterWettest, fell);
      }
    }
    warm.sort();
    year.coldest[cell] = warm[0];
    year.warmest[cell] = warm[months.length - 1];
    year.fourth[cell] = warm[months.length - 4];
    year.mean[cell] = mean;
    year.rain[cell] = rain;
    year.driest[cell] = driest;
    year.summerShare[cell] = rain > 0 ? inSummer / rain : 0.5;
    year.summerDriest[cell] = summerDriest;
    year.summerWettest[cell] = summerWettest;
    year.winterDriest[cell] = winterDriest;
    year.winterWettest[cell] = winterWettest;
  }
  return year;
}

/**
 * The zone of one square: its number in `KOPPEN`. `colder` is how much
 * colder the ground is than sea level, in °C. The view does the same sums
 * for every pixel (`views/koppen.ts`); this is for reading zones off the grid.
 */
export function koppenAt(year: Year, cell: number, colder = 0): number {
  const R = KOPPEN_RULES;
  const coldest = year.coldest[cell] - colder;
  const warmest = year.warmest[cell] - colder;
  const mean = year.mean[cell] - colder;
  const fourth = year.fourth[cell] - colder;
  const rain = year.rain[cell];
  const share = year.summerShare[cell];
  // How much rain the heat would take up, in mm a year, over ten.
  const needs = 2 * mean + (share >= R.inOneSeason ? 28 : share <= 1 - R.inOneSeason ? 0 : 14);
  if (rain < 10 * needs) return (rain < 5 * needs ? 3 : 5) + (mean >= R.hotDry ? 0 : 1);
  if (warmest < R.summer) return warmest > R.freezing ? 28 : 29;
  if (coldest >= R.tropical)
    return year.driest[cell] >= R.noDryMonth ? 0 : year.driest[cell] >= 100 - rain / 25 ? 1 : 2;
  const drySummer =
    year.summerDriest[cell] < R.drySummerUnder &&
    year.summerDriest[cell] < year.winterWettest[cell] / 3;
  const dryWinter = year.winterDriest[cell] < year.summerWettest[cell] / 10;
  const season = drySummer && (!dryWinter || share < 0.5) ? 0 : dryWinter ? 1 : 2;
  const cold = coldest <= R.freezing;
  const heat =
    warmest >= R.hotSummer ? 0 : fourth >= R.summer ? 1 : cold && coldest < R.bitter ? 3 : 2;
  return cold ? 16 + 4 * season + heat : 7 + 3 * season + heat;
}
