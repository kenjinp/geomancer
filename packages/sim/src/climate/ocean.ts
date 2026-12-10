import type { Surface } from "./energyBalance";
import { EARTH_GLOBE, type Globe, type Wind } from "./winds";

/**
 * The currents the winds drive in the sea's upper layer, and where the
 * winds draw cold water up from below.
 *
 * - **Gyres.** Wind that twists the water (blowing harder on one side
 *   than the other) sets whole basins turning. Because the planet's
 *   turning is felt more towards the poles, the slow return flow fills
 *   the basin and the fast one is squeezed against its western shore
 *   (Stommel 1948): the Gulf Stream and its like. Each land mass is a
 *   wall the flow cannot cross; water goes round an island, or round the
 *   planet where no land bars the way.
 * - **Drift.** The top few tens of metres are pushed along by the wind
 *   and turned aside by the planet's turning: to the right of the wind
 *   in the north, to the left in the south.
 * - **Upwelling.** Where that drift parts, along the equator and where it
 *   runs off a shore, water comes up from below to fill in.
 *
 * The gyres take years to answer the wind, so they follow the year's
 * mean wind; the drift and the upwelling follow each month's.
 */
export type Currents = {
  /** The current at the surface each month, in m/s towards the east and the north (nothing on land). */
  months: { current: Wind; upwelling: Float32Array; carries: Wind }[];
  /** How much water the gyres carry, in millions of cubic metres a second between any two places: its lines are the gyres' paths. */
  gyres: Float32Array;
  /** How fast the gyres' water moves, in m/s east and north: the same all year. */
  gyre: Wind;
};

const AIR_DENSITY = 1.2;
const SEA_DENSITY = 1025;
/** How hard the wind drags on the sea: the measured coefficient, for the wind at 10 m. */
const DRAG = 1.3e-3;
/** Gusts add this to the month's mean wind, in m/s (as for evaporation). */
const GUSTS = 3;
/**
 * How fast the gyres' water is slowed, each second. It sets the width of
 * the fast currents on the western shores, which in the sea are
 * narrower than a square of this grid: this is the least that keeps one
 * a square wide (the width is this over how fast the planet's turning
 * changes with latitude).
 */
const GYRE_DRAG = 1e-6;
/** The depth of the wind-driven layer the gyres turn in, above the thermocline, in m. Set from Earth. */
export const GYRE_DEPTH = 800;
/** The depth of the layer the wind pushes directly, in m. Set from Earth. */
export const DRIFT_DEPTH = 50;
/**
 * How fast the drift is slowed, each second. Where the planet's turning
 * is weaker than this, within about 3° of the equator, the drift runs
 * with the wind and not across it. Set from Earth: the equatorial
 * upwelling is a few degrees wide.
 */
const DRIFT_DRAG = 7.6e-6;

/**
 * The sea's surface layer, which the seasons warm and cool, is this deep
 * (m), and the currents' water is about as warm as the surface down to
 * this depth (m): so a gyre carries heat as if the surface layer moved
 * this many times faster than the gyre does. Set from Earth.
 */
export const MIXED_DEPTH = 70;
const WARM_DEPTH = 300;

/** Is a square sea? */
export const isSea = (land: number) => land < 0.5;

/** The wind's pull on the sea, in N per square metre, east and north. */
function stress(low: Wind, cell: number) {
  const pull = AIR_DENSITY * DRAG * Math.hypot(low.east[cell], low.north[cell], GUSTS);
  return [pull * low.east[cell], pull * low.north[cell]] as const;
}

export function solveCurrents(
  surface: Surface,
  winds: Wind[],
  globe: Globe = EARTH_GLOBE,
): Currents {
  const { width, height, land } = surface;
  const cells = width * height;
  const dLat = Math.PI / height;
  const dLon = (2 * Math.PI) / width;
  const latitude = (row: number) => Math.PI / 2 - (row + 0.5) * dLat;
  const { radius, spin } = globe;
  const westOf = (cell: number) => (cell % width === 0 ? cell + width - 1 : cell - 1);
  const eastOf = (cell: number) => (cell % width === width - 1 ? cell - width + 1 : cell + 1);

  // The year's mean pull of the wind.
  const pullEast = new Float64Array(cells);
  const pullNorth = new Float64Array(cells);
  for (const low of winds)
    for (let cell = 0; cell < cells; cell++) {
      const [east, north] = stress(low, cell);
      pullEast[cell] += east / winds.length;
      pullNorth[cell] += north / winds.length;
    }

  // Each land mass by number (from 1), joined through sides and round the back of the planet.
  const mass = new Int32Array(cells);
  let masses = 0;
  const sizes: number[] = [0];
  const stack: number[] = [];
  for (let start = 0; start < cells; start++) {
    if (isSea(land[start]) || mass[start]) continue;
    masses++;
    sizes.push(0);
    stack.push(start);
    mass[start] = masses;
    while (stack.length) {
      const cell = stack.pop()!;
      sizes[masses]++;
      const row = Math.floor(cell / width);
      for (const beside of [
        westOf(cell),
        eastOf(cell),
        row > 0 ? cell - width : -1,
        row < height - 1 ? cell + width : -1,
      ]) {
        if (beside < 0 || isSea(land[beside]) || mass[beside]) continue;
        mass[beside] = masses;
        stack.push(beside);
      }
    }
  }
  // The flow is measured from the largest land mass; with no land at all, from the north pole.
  let anchor = 0;
  for (let m = 1; m <= masses; m++) if (sizes[m] > (sizes[anchor] ?? 0) || !anchor) anchor = m;

  // The gyres: how much water passes between a square and the anchor,
  //   drag × (how it curves) + (the change of turning with latitude) × (its slope eastward) = the wind's twist,
  // gone over until it settles. The slope is taken from the east side,
  // which is where news of the far shore comes from.
  const flow = new Float64Array(cells);
  const shore = new Float64Array(masses + 1);
  const twist = new Float64Array(cells);
  for (let row = 0; row < height; row++) {
    const cosine = Math.cos(latitude(row));
    const up = Math.max(row - 1, 0);
    const down = Math.min(row + 1, height - 1);
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      const east = eastOf(cell);
      const west = westOf(cell);
      const northward = (pullNorth[east] - pullNorth[west]) / (2 * dLon);
      const eastward =
        (pullEast[up * width + column] * Math.cos(latitude(up)) -
          pullEast[down * width + column] * Math.cos(latitude(down))) /
        ((down - up) * dLat);
      // Times the planet's radius squared, as the rest of the equation is.
      twist[cell] = ((northward - eastward) / (radius * cosine) / SEA_DENSITY) * radius * radius;
    }
  }
  const beta = 2 * spin;
  const at = (cell: number) => (mass[cell] ? shore[mass[cell]] : flow[cell]);
  const toShore = new Float64Array(masses + 1);
  const weights = new Float64Array(masses + 1);
  for (let sweep = 0; sweep < 20000; sweep++) {
    let moved = 0;
    let most = 1;
    toShore.fill(0);
    weights.fill(0);
    for (let pass = 0; pass < height; pass++) {
      const row = sweep % 2 ? height - 1 - pass : pass;
      const cosine = Math.cos(latitude(row));
      const along = GYRE_DRAG / (cosine * cosine * dLon * dLon);
      const north =
        row > 0 ? (GYRE_DRAG * Math.cos(latitude(row) + dLat / 2)) / (cosine * dLat * dLat) : 0;
      const south =
        row < height - 1
          ? (GYRE_DRAG * Math.cos(latitude(row) - dLat / 2)) / (cosine * dLat * dLat)
          : 0;
      for (let column = width - 1; column >= 0; column--) {
        const cell = row * width + column;
        const sides: [number, number][] = [
          [eastOf(cell), along],
          [westOf(cell), along],
          [row > 0 ? cell - width : cell, north],
          [row < height - 1 ? cell + width : cell, south],
        ];
        if (mass[cell]) {
          // A shore takes the one value at which no more water presses on it than leaves.
          for (const [beside, weight] of sides)
            if (!mass[beside]) {
              toShore[mass[cell]] += weight * flow[beside];
              weights[mass[cell]] += weight;
            }
          continue;
        }
        const east = eastOf(cell);
        const settled =
          (along * (at(east) + at(sides[1][0])) +
            north * at(sides[2][0]) +
            south * at(sides[3][0]) +
            (beta / dLon) * at(east) -
            twist[cell]) /
          (2 * along + north + south + beta / dLon);
        const change = settled - flow[cell];
        flow[cell] += change;
        moved = Math.max(moved, Math.abs(change));
        most = Math.max(most, Math.abs(flow[cell]));
      }
    }
    for (let m = 1; m <= masses; m++)
      if (m !== anchor && weights[m] > 0) {
        const change = toShore[m] / weights[m] - shore[m];
        shore[m] += change;
        moved = Math.max(moved, Math.abs(change));
      }
    if (moved < 1e-4 * most) break;
  }

  const gyres = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell++) gyres[cell] = at(cell) / 1e6;
  const gyreEast = new Float32Array(cells);
  const gyreNorth = new Float32Array(cells);
  for (let row = 0; row < height; row++) {
    const cosine = Math.cos(latitude(row));
    const up = Math.max(row - 1, 0);
    const down = Math.min(row + 1, height - 1);
    for (let column = 0; column < width; column++) {
      const cell = row * width + column;
      if (mass[cell]) continue;
      // The flow runs along the lines of equal `flow`, the higher on its right... as the signs here have it.
      gyreEast[cell] =
        -(at(up * width + column) - at(down * width + column)) /
        ((down - up) * dLat * radius) /
        GYRE_DEPTH;
      gyreNorth[cell] =
        (at(eastOf(cell)) - at(westOf(cell))) / (2 * dLon * radius * cosine) / GYRE_DEPTH;
    }
  }

  // The drift, month by month, and the water that comes up where it parts.
  const months = winds.map((low) => {
    const driftEast = new Float64Array(cells);
    const driftNorth = new Float64Array(cells);
    for (let row = 0; row < height; row++) {
      const f = 2 * spin * Math.sin(latitude(row));
      const both = SEA_DENSITY * (DRIFT_DRAG * DRIFT_DRAG + f * f);
      for (let column = 0; column < width; column++) {
        const cell = row * width + column;
        if (mass[cell]) continue;
        const [east, north] = stress(low, cell);
        // Square metres a second: the drift through the whole of its layer.
        driftEast[cell] = (DRIFT_DRAG * east + f * north) / both;
        driftNorth[cell] = (DRIFT_DRAG * north - f * east) / both;
      }
    }
    const current: Wind = { east: new Float32Array(cells), north: new Float32Array(cells) };
    // How fast the surface layer's warmth is carried: by the gyres through their warm depth, and by the drift.
    const carries: Wind = { east: new Float32Array(cells), north: new Float32Array(cells) };
    const upwelling = new Float32Array(cells);
    for (let row = 0; row < height; row++) {
      const cosine = Math.cos(latitude(row));
      const dx = radius * cosine * dLon;
      const dy = radius * dLat;
      for (let column = 0; column < width; column++) {
        const cell = row * width + column;
        if (mass[cell]) continue;
        current.east[cell] = gyreEast[cell] + driftEast[cell] / DRIFT_DEPTH;
        current.north[cell] = gyreNorth[cell] + driftNorth[cell] / DRIFT_DEPTH;
        carries.east[cell] = (gyreEast[cell] * WARM_DEPTH + driftEast[cell]) / MIXED_DEPTH;
        carries.north[cell] = (gyreNorth[cell] * WARM_DEPTH + driftNorth[cell]) / MIXED_DEPTH;
        // Across each side: the mean of the two squares' drift, and none across a shore.
        const across = (beside: number, drift: Float64Array) =>
          beside < 0 || mass[beside] ? 0 : (drift[cell] + drift[beside]) / 2;
        const outEast = across(eastOf(cell), driftEast);
        const outWest = across(westOf(cell), driftEast);
        const outNorth =
          (across(row > 0 ? cell - width : -1, driftNorth) * Math.cos(latitude(row) + dLat / 2)) /
          cosine;
        const outSouth =
          (across(row < height - 1 ? cell + width : -1, driftNorth) *
            Math.cos(latitude(row) - dLat / 2)) /
          cosine;
        upwelling[cell] = (outEast - outWest) / dx + (outNorth - outSouth) / dy;
      }
    }
    return { current, upwelling, carries };
  });
  return { months, gyres, gyre: { east: gyreEast, north: gyreNorth } };
}
