import {
  abs,
  cross,
  exp,
  float,
  floor,
  fract,
  max,
  min,
  normalize,
  select,
  sign,
  sqrt,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  CONTINENT_MIN,
  LAND_METRES,
  OCEAN_CRUST,
  OLD_FLOOR_METRES,
  RIDGE_DEPTH_METRES,
  SEA_LEVEL_CRUST,
  UNDER_WATER,
  seaFloorMetres,
} from "./constants";

/**
 * The crust column: what a parcel of crust is made of, how that is packed
 * into its three records, and what follows from it.
 *
 * A parcel is a column of rock. Three thicknesses are stored, all in the
 * same unit (the height they add to the surface; see `SEA_LEVEL_CRUST`):
 *
 * - continental crust (none under the open ocean; about 0.8 where a
 *   continent stands at sea level; more under mountains),
 * - sediment lying on top,
 * - volcanic rock piled on top,
 *
 * with the age of the plate underneath, which sets how deep bare sea floor
 * lies. Height above sea level and the kind of crust are not stored: they
 * are worked out from the column (`elevationOf`, `isContinent`), so no rule
 * can set them and leave the column disagreeing.
 *
 * The records:
 *
 * - `rest`:  (rest position as two numbers, sediment, plate number + 1)
 * - `crust`: (continental crust, squeeze 0..1, heat 0..1, age)
 * - `tag`:   (what is squeezing it, + 0.5 while right on the overlap;
 *            the direction the push came from as two numbers; volcanic rock)
 */

export const SEA_FLOOR = 0;
export const CONTINENT = 1;
/** Volcanic land: sea floor whose pile of volcanic rock breaks the surface. */
export const ISLAND = 2;

/** What is squeezing a parcel. */
export const CAUSE_COLLISION = 1;
export const CAUSE_UNDER_CONTINENT = 2;
export const CAUSE_UNDER_SEA_FLOOR = 3;
/** Sea floor bending down towards the trench it is about to go under. */
export const CAUSE_SINKING = 4;

/**
 * A direction as two numbers and back (the octahedral map). The rest
 * position never changes once a parcel exists, so nothing is lost by
 * packing it; it frees the number the sediment is kept in.
 */
export const packDirection = (direction: Node) => {
  const d = vec3(direction).toVar();
  const p = d.xy.div(abs(d.x).add(abs(d.y)).add(abs(d.z))).toVar();
  const side = (v: Node) => select(v.greaterThanEqual(0), float(1), float(-1));
  return select(
    d.z.greaterThanEqual(0),
    p,
    vec2(float(1).sub(abs(p.y)).mul(side(p.x)), float(1).sub(abs(p.x)).mul(side(p.y))),
  );
};
export const unpackDirection = (packed: Node) => {
  const p = vec2(packed).toVar();
  const z = float(1).sub(abs(p.x)).sub(abs(p.y)).toVar();
  const fold = max(z.negate(), 0).toVar();
  return normalize(vec3(p.x.sub(sign(p.x).mul(fold)), p.y.sub(sign(p.y).mul(fold)), z));
};
/** The same two on the CPU. */
export function packDirectionCpu(x: number, y: number, z: number): [number, number] {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  const px = x / sum;
  const py = y / sum;
  if (z >= 0) return [px, py];
  return [(1 - Math.abs(py)) * (px >= 0 ? 1 : -1), (1 - Math.abs(px)) * (py >= 0 ? 1 : -1)];
}
export function unpackDirectionCpu(px: number, py: number): [number, number, number] {
  const z = 1 - Math.abs(px) - Math.abs(py);
  const fold = Math.max(-z, 0);
  const x = px - Math.sign(px) * fold;
  const y = py - Math.sign(py) * fold;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/** A parcel's rest record, and the parts of one. */
export const packRest = (position: Node, sediment: Node, plate: Node) =>
  vec4(packDirection(position), sediment, plate);
export const restPosition = (rest: Node) => unpackDirection(rest.xy);

/**
 * How much higher a column stands for the warmth of the plate under it, as
 * a height: a plate is made hot at a ridge and sinks as it cools
 * (`seaFloorMetres`). None once it is old.
 */
export const warmthOf = (age: Node) => {
  const years = max(age, 0);
  const depth = select(
    years.lessThan(20),
    sqrt(years).mul(365).add(RIDGE_DEPTH_METRES),
    float(OLD_FLOOR_METRES).sub(exp(years.mul(-0.0278)).mul(2473)),
  );
  return float(OLD_FLOOR_METRES)
    .sub(depth)
    .div(UNDER_WATER * LAND_METRES);
};
export const warmthCpu = (age: number) =>
  (OLD_FLOOR_METRES - seaFloorMetres(age)) / (UNDER_WATER * LAND_METRES);

/**
 * Whether a column is too light to go down a trench: whether the plate
 * it is the top of, crust and cold mantle together, is lighter than the
 * hot mantle it would have to sink into.
 *
 * It is the same balance the surface stands by. A column of nothing but
 * hot mantle, as under a ridge with its crust taken off, is the mark:
 * crust on it is light and lifts it, and the plate cooling under it is
 * heavy and lowers it by as much as its sea floor has sunk since it was
 * made (`warmthOf`). A column standing above that mark is lighter than
 * the mantle and floats; one below it sinks.
 *
 * The plate is counted as cold and old, whatever its age. A slab is one
 * sheet: its young end is dragged down by the old end already sinking,
 * as a ridge is when it reaches a trench, so the warmth of a parcel's own
 * plate decides nothing. (Counting it made all sea floor younger than 18
 * million years unsinkable: it piled up at trenches into plateaus and
 * jammed every new rift.) What decides is the crust: sea floor always
 * sinks, and with it a seamount, but not a plateau or continental crust
 * some 14 km thick (Cloos 1993 finds about 17 and 15). Sediment is left
 * out: it is scraped off or dragged down, and jams nothing.
 */
export const floatsOnMantle = (crust: Node, tag: Node) =>
  max(crust.x, OCEAN_CRUST).add(max(tag.w, 0)).greaterThan(NEWLY_MADE);
const NEWLY_MADE = (OLD_FLOOR_METRES - RIDGE_DEPTH_METRES) / (UNDER_WATER * LAND_METRES);

/**
 * Height above sea level, from the column: one balance for every column
 * there is. Its layers float on the mantle, and each is kept as the height
 * it adds (`constants.ts`), so the surface is their sum: the crust (never
 * less than a ridge makes), sediment and volcanic rock on it, and the
 * warmth of the plate below, less what stands at sea level. Where that
 * comes out under the sea, the water on it presses it deeper.
 * Sea floor about to go under another plate is bent down by `bend`
 * (`trenchBend`).
 */
export const elevationFrom = (
  continental: Node,
  age: Node,
  sediment: Node,
  volcanic: Node,
  bend: Node,
) => {
  const dry = max(continental, OCEAN_CRUST)
    .add(sediment)
    .add(volcanic)
    .add(warmthOf(age))
    .sub(SEA_LEVEL_CRUST)
    .toVar();
  return select(dry.greaterThan(0), dry, dry.mul(UNDER_WATER)).sub(bend);
};
/** `flex` is how far the plate under the column is bent up or down (`systems/flex.ts`). */
export const elevationOf = (rest: Node, crust: Node, tag: Node, flex: Node | number = 0) =>
  elevationFrom(crust.x, crust.w, rest.z, tag.w, trenchBend(tag.x, crust.y)).add(flex);
export const elevationCpu = (
  continental: number,
  age: number,
  sediment: number,
  volcanic: number,
  bend: number,
) => {
  const dry =
    Math.max(continental, OCEAN_CRUST) + sediment + volcanic + warmthCpu(age) - SEA_LEVEL_CRUST;
  return (dry > 0 ? dry : dry * UNDER_WATER) - bend;
};

/**
 * A trench. A plate going under another is bent down as it nears the edge:
 * deepest at the edge itself, by about 2,800 m, and back to its own level a
 * couple of hundred km out. The squeeze on sinking floor says how near the
 * edge it is (`squeeze.ts`): it is 1 at the edge and fades with distance.
 */
const TRENCH_DEPTH = 0.35;
export const trenchBend = (cause: Node, squeeze: Node) =>
  select(
    floor(cause).equal(CAUSE_SINKING),
    squeeze.mul(squeeze).mul(squeeze).mul(TRENCH_DEPTH),
    float(0),
  );
export const trenchBendCpu = (cause: number, squeeze: number) =>
  Math.floor(cause) === CAUSE_SINKING ? squeeze ** 3 * TRENCH_DEPTH : 0;

/**
 * A boundary's two numbers in one (`world.fault`, first number): how
 * head-on the plates there close, from 1 through 0 (sliding past) to -1
 * (parting), and how fast they close, as a share of top speed. Only
 * closing plates have a rate, so a parting or sliding boundary is kept
 * as its share alone, zero or below; a closing one as its rate in whole
 * steps with half its share after the point.
 */
const CLOSING_STEPS = 1024;
const MOST_CLOSING = 15;
export const packClosing = (share: Node, rate: Node) =>
  select(
    share.greaterThan(0),
    floor(min(rate, MOST_CLOSING).mul(CLOSING_STEPS)).add(share.mul(0.5)),
    share,
  );
export const closingShare = (packed: Node) =>
  select(packed.lessThan(0), packed, fract(packed).mul(2));
export const closingRate = (packed: Node) => max(floor(packed), 0).div(CLOSING_STEPS);
export const closingShareCpu = (packed: number) =>
  packed < 0 ? packed : (packed - Math.floor(packed)) * 2;
export const closingRateCpu = (packed: number) => Math.max(Math.floor(packed), 0) / CLOSING_STEPS;

/** Continent: enough continental crust that it floats and cannot sink into the mantle. */
export const isContinent = (crust: Node) => crust.x.greaterThan(CONTINENT_MIN);
/** 0 sea floor, 1 continent, 2 volcanic island. */
export const kindFrom = (continent: Node, elevation: Node) =>
  select(
    continent,
    float(CONTINENT),
    select(elevation.greaterThan(0), float(ISLAND), float(SEA_FLOOR)),
  );

/** A tag as carried from step to step: the cause, without the "on the overlap" mark. */
export const settledTag = (tag: Node) => vec4(floor(tag.x), tag.yzw);

/**
 * A push direction as two numbers. Folds look the same pushed from either
 * side, so only the line matters: the direction is stored pointing up
 * (z >= 0) and z is left out. (0, 0) means no push.
 */
export const packPush = (direction: Node) => {
  const d = vec3(direction).toVar();
  const up = select(d.z.lessThan(0), d.negate(), d).toVar();
  const flat = abs(up.x).add(abs(up.y)).lessThan(1e-3);
  return vec2(select(flat, float(1e-3), up.x), up.y);
};
export const hasPush = (tag: Node) => abs(tag.y).add(abs(tag.z)).greaterThan(5e-4);
export const unpackPush = (tag: Node) =>
  vec3(tag.y, tag.z, sqrt(max(float(1).sub(tag.y.mul(tag.y)).sub(tag.z.mul(tag.z)), 0)));

/** Turn a vector by a quaternion, and by its inverse. */
export const turn = (q: Node, v: Node) =>
  v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
export const turnBack = (q: Node, v: Node) => turn(vec4(q.xyz.negate(), q.w), v);

export const one = (condition: Node) => select(condition, float(1), float(0));
const linear = (srgb: number) => (srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4);
/**
 * A colour written the usual way, `0xrrggbb` as the screen shows it, as the
 * linear light shaders work in. So a colour drawn is the colour written, and
 * a legend can print the same number.
 */
export const rgb = (hex: number) =>
  vec3(
    linear(((hex >> 16) & 255) / 255),
    linear(((hex >> 8) & 255) / 255),
    linear((hex & 255) / 255),
  );
