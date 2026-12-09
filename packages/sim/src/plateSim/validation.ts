import { PLANET_RADIUS_KM } from "./constants";
import type { ElevationGrid, Geography, PlateGrid, Snapshot } from "./types";

type Direction = [number, number, number];

/**
 * Where a continent ends, for counting continents: the ground standing
 * above this, in metres. It is part way down the continental slope, so a
 * shelf counts as its continent and the deep floor between two does not.
 * The same line is used for a map and for the simulation.
 */
export const CONTINENT_EDGE_METRES = -1000;
/** A body of continent smaller than this is not counted as one, in square km: about half of Greenland. */
const SMALLEST_CONTINENT_KM2 = 1e6;
/** The planet is looked at once for every degree: as fine as the maps are. */
const WIDTH = 360;
const HEIGHT = 180;
const PLANET_KM2 = 4 * Math.PI * PLANET_RADIUS_KM * PLANET_RADIUS_KM;

/**
 * A map's height at a place, in metres, blended between the four points
 * around it. The map's rows run from the north pole to the south, and its
 * columns east from longitude -180; north is +z, as everywhere here.
 */
export function gridElevation(grid: ElevationGrid, direction: Direction): number {
  const { width, height, metres } = grid;
  const latitude = Math.asin(Math.max(-1, Math.min(1, direction[2])));
  const longitude = Math.atan2(direction[1], direction[0]);
  const row = Math.min((0.5 - latitude / Math.PI) * (height - 1), height - 1 - 1e-9);
  const column = (longitude / (2 * Math.PI) + 0.5) * width;
  const r = Math.floor(row);
  const c = Math.floor(column);
  const fr = row - r;
  const fc = column - c;
  const at = (rr: number, cc: number) => metres[rr * width + (((cc % width) + width) % width)];
  return (
    at(r, c) * (1 - fr) * (1 - fc) +
    at(r, c + 1) * (1 - fr) * fc +
    at(r + 1, c) * fr * (1 - fc) +
    at(r + 1, c + 1) * fr * fc
  );
}

/** The plate a map of plates has at a place: that of its nearest point. */
export function gridPlate(grid: PlateGrid, direction: Direction): number {
  const { width, height, ids } = grid;
  const latitude = Math.asin(Math.max(-1, Math.min(1, direction[2])));
  const longitude = Math.atan2(direction[1], direction[0]);
  const row = Math.round((0.5 - latitude / Math.PI) * (height - 1));
  const column = Math.round((longitude / (2 * Math.PI) + 0.5) * width);
  return ids[row * width + (((column % width) + width) % width)];
}

/** The direction of the middle of one square of the degree-by-degree look at the planet. */
const lookAt = (row: number, column: number): Direction => {
  const latitude = (0.5 - (row + 0.5) / HEIGHT) * Math.PI;
  const longitude = ((column + 0.5) / WIDTH - 0.5) * 2 * Math.PI;
  const c = Math.cos(latitude);
  return [c * Math.cos(longitude), c * Math.sin(longitude), Math.sin(latitude)];
};
/** Each row's share of the planet's surface, for one square of it. */
const shareOf = (row: number) => {
  const top = (0.5 - row / HEIGHT) * Math.PI;
  const bottom = (0.5 - (row + 1) / HEIGHT) * Math.PI;
  return (Math.sin(top) - Math.sin(bottom)) / 2 / WIDTH;
};

/**
 * A planet's geography in numbers, from its height at every degree (and
 * the age of its sea floor, where that is known): what a simulated planet
 * and a map of a real one can be held against each other by.
 */
export function describeGeography(
  metresAt: (direction: Direction) => number,
  seaFloorAgeAt?: (direction: Direction) => number | undefined,
): Geography {
  const heights = new Float32Array(WIDTH * HEIGHT);
  const land: [number, number][] = [];
  const ages: [number, number][] = [];
  let landShare = 0;
  let continentShare = 0;
  let above3km = 0;
  for (let row = 0; row < HEIGHT; row++) {
    const share = shareOf(row);
    for (let column = 0; column < WIDTH; column++) {
      const direction = lookAt(row, column);
      const metres = metresAt(direction);
      heights[row * WIDTH + column] = metres;
      if (metres > CONTINENT_EDGE_METRES) continentShare += share;
      if (metres > 0) {
        landShare += share;
        land.push([metres, share]);
        if (metres > 3000) above3km += share;
      } else {
        const age = seaFloorAgeAt?.(direction);
        if (age !== undefined) ages.push([age, share]);
      }
    }
  }
  // The value a given share of the weight lies below.
  const quantiles = (values: [number, number][], shares: number[]) => {
    values.sort((a, b) => a[0] - b[0]);
    const total = values.reduce((sum, [, weight]) => sum + weight, 0);
    return shares.map((wanted) => {
      let sum = 0;
      for (const [value, weight] of values) {
        sum += weight;
        if (sum >= wanted * total) return value;
      }
      return values[values.length - 1]?.[0] ?? 0;
    });
  };
  const [median, p90, p99] = quantiles(land, [0.5, 0.9, 0.99]);

  // Bodies of ground above a height, joined edge to edge: their shares of the planet, largest first.
  const bodies = (above: number) => {
    const seen = new Uint8Array(WIDTH * HEIGHT);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let start = 0; start < WIDTH * HEIGHT; start++) {
      if (seen[start] || heights[start] <= above) continue;
      let size = 0;
      seen[start] = 1;
      stack.push(start);
      while (stack.length > 0) {
        const at = stack.pop() as number;
        const column = at % WIDTH;
        const row = (at - column) / WIDTH;
        size += shareOf(row);
        for (const [dr, dc] of [
          [0, 1],
          [0, -1],
          [1, 0],
          [-1, 0],
        ]) {
          const r = row + dr;
          if (r < 0 || r >= HEIGHT) continue;
          const next = r * WIDTH + ((column + dc + WIDTH) % WIDTH);
          if (seen[next] || heights[next] <= above) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
      sizes.push(size);
    }
    return sizes.sort((x, y) => y - x);
  };
  const sizes = bodies(CONTINENT_EDGE_METRES);
  const continents = sizes.filter((size) => size * PLANET_KM2 >= SMALLEST_CONTINENT_KM2);
  const landmasses = bodies(0).filter((size) => size * PLANET_KM2 >= SMALLEST_CONTINENT_KM2);
  const [ageMedian, ageP90, ageP99] = quantiles(ages, [0.5, 0.9, 0.99]);
  return {
    landShare,
    continentShare,
    continents: continents.length,
    largestContinents: continents.slice(0, 7),
    landmasses: landmasses.length,
    largestLandmasses: landmasses.slice(0, 7),
    inFragments:
      sizes
        .filter((size) => size * PLANET_KM2 < SMALLEST_CONTINENT_KM2)
        .reduce((a, b) => a + b, 0) / Math.max(continentShare, 1e-9),
    landHeight: { median, p90, p99 },
    landAbove3km: above3km / Math.max(landShare, 1e-9),
    seaFloorAge: ages.length > 0 ? { median: ageMedian, p90: ageP90, p99: ageP99 } : undefined,
  };
}

/** The same for a map. A map of heights does not say how old its sea floor is. */
export const describeMap = (grid: ElevationGrid) =>
  describeGeography((direction) => gridElevation(grid, direction));

/** And for the simulation as it stands (`takeSnapshot`). */
export const describeSnapshot = (snapshot: Snapshot) =>
  describeGeography(
    (direction) => snapshot.at(direction).elevation,
    (direction) => {
      const column = snapshot.at(direction);
      return column.continent ? undefined : column.age;
    },
  );

/**
 * How well the simulation's land lies where a map's does: the surface that
 * is land on both, as a share of what is land on either. 1 is the same
 * map; two unrelated planets with these shares of land would score
 * `chance`.
 */
export function landOverlap(snapshot: Snapshot, grid: ElevationGrid) {
  let both = 0;
  let either = 0;
  let mine = 0;
  let theirs = 0;
  for (let row = 0; row < HEIGHT; row++) {
    const share = shareOf(row);
    for (let column = 0; column < WIDTH; column++) {
      const direction = lookAt(row, column);
      const here = snapshot.at(direction).elevation > 0;
      const there = gridElevation(grid, direction) > 0;
      if (here) mine += share;
      if (there) theirs += share;
      if (here && there) both += share;
      if (here || there) either += share;
    }
  }
  return {
    overlap: both / Math.max(either, 1e-9),
    chance: (mine * theirs) / Math.max(mine + theirs - mine * theirs, 1e-9),
  };
}
