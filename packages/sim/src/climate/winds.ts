import type { Surface } from "./energyBalance";

/**
 * Pressure at sea level and the winds, read off the month's temperatures.
 * Nothing is stepped through time here: each is the balance the air would
 * settle to.
 *
 * - Warm air near the ground is light and cold air heavy, so pressure is
 *   low over what is warm and high over what is cold (Lindzen & Nigam
 *   1987). This gives the trough along the warmest latitude that the
 *   trade winds blow into, the highs over winter continents and the lows
 *   over summer ones that monsoons blow into.
 * - The storms of the middle latitudes grow where temperature falls away
 *   fastest and carry the air's turning into that belt from either side,
 *   which drives the westerlies there. How hard is not a free number:
 *   the ground can give the air no turning over all, so the westerlies
 *   blow as hard as it takes to hand back what the trade winds took.
 *   Pressure stands high on their warm side and low on their cold side
 *   to match.
 * - Near the ground the wind is what pressure, the planet's turning and
 *   drag settle between them: it runs along the pressure lines and leaks
 *   across them towards the low.
 * - Aloft there is no drag and the wind runs along the pressure lines;
 *   and since warm air is thick, pressure aloft slopes down from warm to
 *   cold, which is what makes the jets.
 */

/** A planet as the winds see it. */
export type Globe = {
  /** In metres. */
  radius: number;
  /** How fast it turns, in radians a second. */
  spin: number;
};
export const EARTH_GLOBE: Globe = { radius: 6.371e6, spin: 7.292e-5 };

export type Wind = { east: Float32Array; north: Float32Array };
export type Winds = {
  /** Pressure at sea level, in hPa. */
  pressure: Float32Array;
  /** Wind near the ground, and at the heights where pressure is 500 and 250 hPa, in m/s. */
  low: Wind;
  mid: Wind;
  high: Wind;
  /**
   * How fast storms grow: the fall of temperature towards the pole, where
   * the planet's turning is felt, in K per 1,000 km. About 4 under
   * Earth's storm tracks.
   */
  storms: Float32Array;
};

/** Mean pressure at sea level, in hPa, and the air's density there, in kg per cubic metre. */
const MEAN_PRESSURE = 1013;
const AIR_DENSITY = 1.2;
/** The gas constant of dry air, in J/kg/K. */
const GAS_CONSTANT = 287;
/**
 * Pressure at the ground falls by this for each degree the air near it is
 * warmer, in Pa: the weight taken off by warming the lowest 3 km, which is
 * as deep as the ground's warmth is felt (Lindzen & Nigam's own depth).
 */
const PRESSURE_PER_DEGREE = (AIR_DENSITY * 9.81 * 3000) / (2 * 288);
/**
 * How fast drag stops the wind near the ground, each second: the drag
 * coefficient (measured: 0.0012 over sea, about three times that over
 * land) times a typical wind of 8 m/s, over a layer 1 km deep.
 */
const SEA_DRAG = 1e-5;
const LAND_DRAG = 3e-5;
/**
 * The ground's warmth sets the pressure from one latitude to the next only
 * where the planet's turning is weak, in the tropics; further out the air
 * aloft is cold too and it is the storms that set it. This is the turning
 * at the latitude where the one gives way to the other. Set from Earth:
 * the trade winds reach to about 30°.
 */
const DIRECT_WITHIN = Math.sin((20 * Math.PI) / 180);
/** How far the deep air smooths over what the ground does, in radians: about 8°. */
const DEEP_AIR_BLURS = (8 * Math.PI) / 180;
/** How far either side the storms take their turning from, in radians. Set from Earth: about 15°. */
const EDDY_REACH = (25 * Math.PI) / 180;
/**
 * Aloft the wind follows the pressure lines, a balance that fails within
 * a few degrees of the equator, where the planet's turning is not felt:
 * there the wind is tapered away. This is the turning at 8°.
 */
const NO_BALANCE_WITHIN = Math.sin((8 * Math.PI) / 180);

/**
 * Where the wind near the ground runs together the air piles up, which
 * raises the pressure there and pushes back (Lindzen & Nigam's "back
 * pressure"): the winds cannot meet along a line, only across a belt.
 * `MEETS_ACROSS` is how wide, in radians, where the planet's turning is
 * not felt; where it is felt the wind runs along the pressure lines and
 * little piles up. Set from Earth: the tropical rain belt is 10° to 20°
 * across. `PILES_UP` is the same thing as the pressure raised for each
 * unit of running together, for a planet of Earth's size.
 *
 * The air coming in also brings its own motion with it, so the trades'
 * easterly wind is carried on to the equator, where nothing else would
 * make one; the same width is used for that.
 */
const MEETS_ACROSS = (10 * Math.PI) / 180;
const PILES_UP = (MEETS_ACROSS * EARTH_GLOBE.radius) ** 2 * SEA_DRAG;

/**
 * Heat the ground gives the air near it (see `groundHeat` in the balance
 * of heat) is stirred evenly through the layer it fills, where the
 * warmth of the air at large fades out upward: so a degree of it lowers
 * the pressure by half as much again. Set from Earth: the low over the
 * Sahara in summer is 6 to 8 hPa deep for air about 8 °C hotter.
 */
const GROUND_HEAT_COUNTS = 0.5;

/** What the winds are worked out from besides the temperature: how much hotter the ground has made the air near it, in K, and the pressure felt last time, to start from. */
export type Drawn = { groundHeat?: ArrayLike<number>; felt?: Float64Array };

export const solveWinds = (
  surface: Surface,
  month: { temperature: Float32Array },
  globe: Globe = EARTH_GLOBE,
): Winds => windsWith(surface, month, globe).winds;

export function windsWith(
  surface: Surface,
  month: { temperature: Float32Array },
  globe: Globe = EARTH_GLOBE,
  drawn?: Drawn,
): { winds: Winds; felt: Float64Array } {
  const { width, height, land } = surface;
  const T = month.temperature;
  const cells = width * height;
  const dLat = Math.PI / height;
  const dLon = (2 * Math.PI) / width;
  const latitude = (row: number) => Math.PI / 2 - (row + 0.5) * dLat;
  const { radius, spin } = globe;

  // The mean temperature of each ring of latitude, and of the planet.
  const ring = new Float64Array(height);
  let all = 0;
  let area = 0;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) ring[row] += T[row * width + column] / width;
    all += ring[row] * Math.cos(latitude(row));
    area += Math.cos(latitude(row));
  }
  all /= area;

  // Where storms grow: the fall of temperature, where the turning is felt, in K per 1,000 km.
  // Storms feed on the whole depth of the air, which is smoother than the
  // ground: a sharp edge of snow or ice is not felt as one.
  const deep = new Float64Array(height);
  for (let row = 0; row < height; row++) {
    let sum = 0;
    let weight = 0;
    for (let other = 0; other < height; other++) {
      const apart = (latitude(row) - latitude(other)) / DEEP_AIR_BLURS;
      const w = Math.exp(-0.5 * apart * apart) * Math.cos(latitude(other));
      sum += ring[other] * w;
      weight += w;
    }
    deep[row] = sum / weight;
  }
  const grows = new Float64Array(height);
  for (let row = 0; row < height; row++) {
    const north = deep[Math.max(row - 1, 0)];
    const south = deep[Math.min(row + 1, height - 1)];
    grows[row] =
      (Math.abs(Math.sin(latitude(row))) * Math.abs(north - south) * 1e6) / (2 * dLat * radius);
  }
  // Pressure from one latitude to the next that the ground's warmth sets, and the wind it drives.
  const direct = new Float64Array(height);
  for (let row = 0; row < height; row++) {
    const sine = Math.sin(latitude(row));
    direct[row] =
      (-PRESSURE_PER_DEGREE * (ring[row] - all) * DIRECT_WITHIN * DIRECT_WITHIN) /
      (DIRECT_WITHIN * DIRECT_WITHIN + sine * sine);
  }
  // How hard each ring of latitude drags on the wind over it: land more than sea.
  const drags = new Float64Array(height);
  for (let row = 0; row < height; row++) {
    let share = 0;
    for (let column = 0; column < width; column++) share += land[row * width + column] / width;
    drags[row] = SEA_DRAG + (LAND_DRAG - SEA_DRAG) * share;
  }
  // Each half of the planet settles its own account: little turning crosses the equator.
  const half = (row: number) => (row < height / 2 ? 0 : 1);
  const taken = [0, 0];
  for (let row = 0; row < height; row++) {
    const f = 2 * spin * Math.sin(latitude(row));
    const slope =
      (direct[Math.max(row - 1, 0)] - direct[Math.min(row + 1, height - 1)]) /
      ((Math.min(row + 1, height - 1) - Math.max(row - 1, 0)) * dLat * radius * AIR_DENSITY);
    const c = Math.cos(latitude(row));
    taken[half(row)] += ((-f * slope) / (drags[row] * drags[row] + f * f)) * drags[row] * c * c;
  }
  // The westerlies the storms drive: where they grow more than around,
  // and as hard as hands back the turning those winds took from the ground.
  const westerly = new Float64Array(height);
  const given = [0, 0];
  for (let row = 0; row < height; row++) {
    let around = 0;
    let weight = 0;
    for (let other = 0; other < height; other++) {
      const apart = (latitude(row) - latitude(other)) / EDDY_REACH;
      const w = Math.exp(-0.5 * apart * apart) * Math.cos(latitude(other));
      around += grows[other] * w;
      weight += w;
    }
    westerly[row] = Math.max(grows[row] - around / weight, 0);
    const c = Math.cos(latitude(row));
    given[half(row)] += westerly[row] * drags[row] * c * c;
  }
  for (let row = 0; row < height; row++) {
    const h = half(row);
    westerly[row] *= given[h] > 0 ? Math.max(-taken[h] / given[h], 0) : 0;
  }
  // The pressure that goes with them: high to the right of the wind in the north, to the left in the south.
  const belt = new Float64Array(height);
  let mean = 0;
  for (let row = 1; row < height; row++) {
    const between = latitude(row) + dLat / 2;
    belt[row] =
      belt[row - 1] +
      AIR_DENSITY *
        2 *
        spin *
        Math.sin(between) *
        0.5 *
        (westerly[row - 1] + westerly[row]) *
        radius *
        dLat;
  }
  for (let row = 0; row < height; row++) mean += (belt[row] * Math.cos(latitude(row))) / area;

  const pressure = new Float32Array(cells);
  // Pressure's push at the ground, as a height of air times gravity (m²/s²).
  const push = new Float64Array(cells);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      const pascals =
        belt[row] -
        mean +
        direct[row] -
        PRESSURE_PER_DEGREE * (T[cell] - ring[row]) -
        GROUND_HEAT_COUNTS * PRESSURE_PER_DEGREE * (drawn?.groundHeat?.[cell] ?? 0);
      pressure[cell] = MEAN_PRESSURE + pascals / 100;
      push[cell] = pascals / AIR_DENSITY;
    }

  // Where the wind near the ground runs together, air piles up and pushes
  // back. The pressure the ground feels is the one that satisfies
  //   felt + PILES_UP × (how fast the wind it drives runs apart) = push,
  // found by going over the planet again and again until it stops changing.
  const felt = drawn?.felt ? Float64Array.from(drawn.felt) : Float64Array.from(push);
  const dragAt = (cell: number) => SEA_DRAG + (LAND_DRAG - SEA_DRAG) * land[cell];
  // How far the wind goes down the pressure's slope (a) and across it (b), for each unit of slope.
  const down = new Float64Array(cells);
  const cross = new Float64Array(cells);
  for (let row = 0; row < height; row++) {
    const f = 2 * spin * Math.sin(latitude(row));
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      const drag = dragAt(cell);
      down[cell] = drag / (drag * drag + f * f);
      cross[cell] = f / (drag * drag + f * f);
    }
  }
  const dy = radius * dLat;
  for (let sweep = 0; sweep < 300; sweep++) {
    let moved = 0;
    for (let pass = 0; pass < height; pass++) {
      const row = sweep % 2 ? height - 1 - pass : pass;
      const cosine = Math.cos(latitude(row));
      const dx = radius * cosine * dLon;
      const northEdge = row > 0 ? Math.cos(latitude(row) + dLat / 2) / cosine : 0;
      const southEdge = row < height - 1 ? Math.cos(latitude(row) - dLat / 2) / cosine : 0;
      const above = Math.max(row - 1, 0) * width;
      const below = Math.min(row + 1, height - 1) * width;
      const here = row * width;
      // The slope along a ring at a column of it, for the rings above, here and below.
      const dxOf = (r: number) => radius * Math.cos(latitude(r)) * dLon;
      const dxAbove = dxOf(Math.max(row - 1, 0));
      const dxBelow = dxOf(Math.min(row + 1, height - 1));
      for (let column = 0; column < width; column++) {
        const w = column === 0 ? width - 1 : column - 1;
        const e = column === width - 1 ? 0 : column + 1;
        const cell = here + column;
        const C = felt[cell];
        const E = felt[here + e];
        const W = felt[here + w];
        const N = felt[above + column];
        const S = felt[below + column];
        const aE = (down[cell] + down[here + e]) / 2;
        const aW = (down[cell] + down[here + w]) / 2;
        const aN = ((down[cell] + down[above + column]) / 2) * northEdge;
        const aS = ((down[cell] + down[below + column]) / 2) * southEdge;
        const bE = (cross[cell] + cross[here + e]) / 2;
        const bW = (cross[cell] + cross[here + w]) / 2;
        const bN = ((cross[cell] + cross[above + column]) / 2) * northEdge;
        const bS = ((cross[cell] + cross[below + column]) / 2) * southEdge;
        // Slopes northward at the east and west sides, and eastward at the north and south sides.
        const northAt = (c: number) => (felt[above + c] - felt[below + c]) / (2 * dy);
        const eastAt = (base: number, span: number) =>
          (felt[base + e] - felt[base + w]) / (2 * span);
        const eastHere = (E - W) / (2 * dx);
        const outEast = -aE * ((E - C) / dx) - bE * 0.5 * (northAt(column) + northAt(e));
        const outWest = -aW * ((C - W) / dx) - bW * 0.5 * (northAt(column) + northAt(w));
        const outNorth = -aN * ((N - C) / dy) + bN * 0.5 * (eastHere + eastAt(above, dxAbove));
        const outSouth = -aS * ((C - S) / dy) + bS * 0.5 * (eastHere + eastAt(below, dxBelow));
        const apart = (outEast - outWest) / dx + (outNorth - outSouth) / dy;
        const weight = 1 + PILES_UP * ((aE + aW) / (dx * dx) + (aN + aS) / (dy * dy));
        const change = (push[cell] - C - PILES_UP * apart) / weight;
        if (Math.abs(change) > moved) moved = Math.abs(change);
        felt[cell] = C + change;
      }
    }
    if (moved < 0.05) break;
  }
  for (let cell = 0; cell < cells; cell++)
    pressure[cell] = MEAN_PRESSURE + (felt[cell] * AIR_DENSITY) / 100;

  const wind = (): Wind => ({ east: new Float32Array(cells), north: new Float32Array(cells) });
  const low = wind();
  const mid = wind();
  const high = wind();
  // Warm air is thick: the push at a height is the ground's and this much more for each degree.
  const thick = (hPa: number) => GAS_CONSTANT * Math.log(1000 / hPa);
  const levels = [
    { into: low, thickness: 0 },
    { into: mid, thickness: thick(500) },
    { into: high, thickness: thick(250) },
  ];
  for (let row = 0; row < height; row++) {
    const up = Math.max(row - 1, 0);
    const down = Math.min(row + 1, height - 1);
    const sine = Math.sin(latitude(row));
    const f = 2 * spin * sine;
    const along = 2 * radius * Math.cos(latitude(row)) * dLon;
    const across = (down - up) * radius * dLat;
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      const west = row * width + (column === 0 ? width - 1 : column - 1);
      const east = row * width + (column === width - 1 ? 0 : column + 1);
      for (const { into, thickness } of levels) {
        const at = (c: number) => (into === low ? felt[c] : push[c] + thickness * T[c]);
        const eastward = (at(east) - at(west)) / along;
        const northward = (at(up * width + column) - at(down * width + column)) / across;
        if (into === low) {
          const drag = SEA_DRAG + (LAND_DRAG - SEA_DRAG) * land[cell];
          const both = drag * drag + f * f;
          into.east[cell] = -(drag * eastward + f * northward) / both;
          into.north[cell] = (f * eastward - drag * northward) / both;
        } else {
          const floor = 2 * spin * NO_BALANCE_WITHIN;
          const both = f * f + floor * floor;
          into.east[cell] = (-f * northward) / both;
          into.north[cell] = (f * eastward) / both;
        }
      }
    }
  }
  // The motion the air brings with it towards the equator, a column at a time:
  // u - d/dy(L² du/dy) = the wind the pressure alone would give.
  const lower = new Float64Array(height);
  const upper = new Float64Array(height);
  const reach = (row: number, column: number) => {
    const f = 2 * spin * Math.sin(latitude(row));
    const drag = SEA_DRAG + (LAND_DRAG - SEA_DRAG) * land[row * width + column];
    return ((MEETS_ACROSS / dLat) ** 2 * (SEA_DRAG * drag)) / (drag * drag + f * f);
  };
  const scratch = new Float64Array(height);
  const solved = new Float64Array(height);
  for (const part of [low.east])
    for (let column = 0; column < width; column++) {
      for (let row = 0; row < height; row++) {
        lower[row] = row > 0 ? (reach(row, column) + reach(row - 1, column)) / 2 : 0;
        upper[row] = row < height - 1 ? (reach(row, column) + reach(row + 1, column)) / 2 : 0;
      }
      // Thomas's method for three-in-a-row equations.
      for (let row = 0; row < height; row++) {
        const diagonal = 1 + lower[row] + upper[row];
        const under = row > 0 ? -lower[row] : 0;
        const pivot = diagonal - (row > 0 ? under * scratch[row - 1] : 0);
        scratch[row] = -upper[row] / pivot;
        solved[row] =
          (part[row * width + column] - (row > 0 ? under * solved[row - 1] : 0)) / pivot;
      }
      for (let row = height - 2; row >= 0; row--) solved[row] -= scratch[row] * solved[row + 1];
      for (let row = 0; row < height; row++) part[row * width + column] = solved[row];
    }
  const storms = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell++) storms[cell] = grows[Math.floor(cell / width)];
  return { winds: { pressure, low, mid, high, storms }, felt };
}
