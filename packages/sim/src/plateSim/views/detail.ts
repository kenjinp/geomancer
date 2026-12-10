import {
  floor,
  length,
  max,
  min,
  mx_fractal_noise_float,
  mx_fractal_noise_vec3,
  normalize,
  pow,
  select,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { LAND_METRES, PLANET_RADIUS_KM } from "../constants";
import { CONE_SLOPE } from "../behaviours/surroundings";
import { HEAT_PER_RISE } from "../behaviours/volcanism";
import { CAUSE_UNDER_CONTINENT, CAUSE_UNDER_SEA_FLOOR } from "../crust";
import type { World } from "../world";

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
/** Each halving of size below that is drawn down to here. */
const OCTAVES = 4;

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
export function detailAt(world: World, direction: Node, slope: Node): Node {
  const rise = length(slope).mul((world.cellKm * 1000) / LAND_METRES);
  const noise = mx_fractal_noise_float(
    direction.mul(PLANET_RADIUS_KM / world.cellKm),
    OCTAVES,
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
    3,
    2,
    0.5,
    1,
  );
  return normalize(direction.add(nudge.mul(world.cellAngle * WANDER)));
}

/**
 * The share of a cell's volcanic pile that stands as a cone, as a height
 * spread over the cell.
 *
 * Over a sinking slab the lava is stiff and comes with ash, and holds
 * 30 degrees (`CONE_SLOPE`): a cone a few kilometres across, far smaller
 * than a cell, which the simulation therefore cannot stand up. It keeps
 * the rock as a flat layer of the cell's column. A cone lasts only while
 * it is fed, so what stands as one is the rock laid down lately, which is
 * what the cell's heat remembers (`HEAT_PER_RISE`); the rest of the pile
 * is older rock already worn into the range around. `tag` and `crust` are
 * the cell's own.
 */
export function coneShare(tag: Node, crust: Node): Node {
  const cause = floor(tag.x);
  const overSlab = cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR));
  return select(overSlab, min(max(tag.w, 0), max(crust.z, 0).div(HEAT_PER_RISE)), 0);
}

/**
 * The cone that share makes, seen from `direction`: its height there (in
 * heights) and the slope it adds (metres up for each metre along, pointing
 * uphill). One cone to a cell, at the cell's `site`, holding all of the
 * share at its resting slope: a cone of height H at slope s holds
 * pi H^3 / (3 s^2), which gives H from the rock there is.
 */
export function coneAt(world: World, direction: Node, site: Node, share: Node) {
  const cellArea = ((world.cellKm * 1000) ** 2 * Math.sqrt(3)) / 2;
  const rock = share.mul(LAND_METRES * cellArea);
  const top = pow(rock.mul((3 * CONE_SLOPE * CONE_SLOPE) / Math.PI), 1 / 3);
  const toSite = site.sub(direction).toVar();
  const away = length(toSite).mul(PLANET_RADIUS_KM * 1000);
  const height = max(top.sub(away.mul(CONE_SLOPE)), 0).toVar();
  return {
    height: height.div(LAND_METRES),
    slope: select(height.greaterThan(0), normalize(toSite).mul(CONE_SLOPE), vec3(0)),
  };
}
