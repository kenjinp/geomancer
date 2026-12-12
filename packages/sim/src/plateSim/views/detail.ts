import { length, mx_fractal_noise_float, mx_fractal_noise_vec3, normalize } from "three/tsl";
import type { Node } from "three/webgpu";
import { LAND_METRES, PLANET_RADIUS_KM } from "../constants";
import type { ViewState as World } from "./state";

/**
 * How rough the ground is below a cell: the Hurst exponent of real
 * topography, about 0.8 (relief over half the distance is 2^-0.8 of the
 * relief over the whole). Measured on the Earth; see `docs/earthTuned.md`.
 */
export const ROUGHNESS = 0.8;
/**
 * Relief of features one cell across, as a share of the rise across that
 * cell: the same law carried one step down from the cells themselves.
 */
const SHARE = 2 ** -ROUGHNESS;
/** Each halving of size below that is drawn down to here on the map; ground to stand on carries it further. */
const OCTAVES = 3;

/**
 * Relief finer than a cell, in heights, to add to the blended height.
 *
 * A cell holds only its mean height; the ground between two cells is not
 * a smooth ramp. What is missing is drawn as noise that averages to
 * nothing over a cell (so the simulation's heights stand) and is as tall
 * as the ground is steep: `slope` is metres up for each metre along, so a
 * plain stays smooth, a range is rugged, and a coast wanders by the same
 * share of a cell wherever it lies.
 */
export function detailAt(world: World, direction: Node, slope: Node, octaves = OCTAVES): Node {
  const rise = length(slope).mul((world.cellKm * 1000) / LAND_METRES);
  const noise = mx_fractal_noise_float(
    direction.mul(PLANET_RADIUS_KM / world.cellKm),
    octaves,
    2,
    SHARE,
    1,
  );
  return noise.mul(rise).mul(SHARE);
}

/** How far a border wanders from the cells' edges, in cells, */
const WANDER = 0.6;
/** and how long its bends are, in cells. Both by eye: drawing only. */
const BEND_CELLS = 1.5;

/**
 * A place nudged by a fraction of a cell, this way and that from one
 * place to the next. Looking up what a cell holds at the nudged place
 * instead of the place itself makes the border between two cells wander
 * (and a river's course bend) without moving anything in the simulation.
 */
export function wanderAt(world: World, direction: Node): Node {
  const nudge = mx_fractal_noise_vec3(
    direction.mul(1 / (world.cellAngle * BEND_CELLS)),
    2,
    2,
    0.5,
    1,
  );
  return normalize(direction.add(nudge.mul(world.cellAngle * WANDER)));
}
