import {
  If,
  atomicAdd,
  dot,
  float,
  floor,
  min,
  fract,
  select,
  sin,
  smoothstep,
  uint,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  ARC_SITE_SCALE,
  COUNTER_ARC_LAID,
  COUNTER_ARC_SITES,
  RIVER_SCALE,
  SEA_LEVEL_CRUST,
  TYPICAL_CLOSING,
} from "../constants";
import { CAUSE_UNDER_CONTINENT, CAUSE_UNDER_SEA_FLOOR } from "../crust";
import type { World } from "../world";
import type { Parcel } from "./parcel";

/**
 * Where an arc stands: over the part of the slab that has sunk deep enough
 * to melt, some 100 to 200 km in from the trench. Squeeze over a slab going
 * down at any speed is 0.7 at the trench (`subduction.ts`) and fades
 * with distance (`squeeze.ts`), so the arc is a band of squeeze: 1 inside
 * it, 0 outside, with soft edges.
 */
const ARC_NEAR = 0.48;
const ARC_FAR = 0.32;
export const arcBand = (squeeze: Node) =>
  smoothstep(ARC_FAR - 0.04, ARC_FAR + 0.04, squeeze).mul(
    float(1).sub(smoothstep(ARC_NEAR - 0.04, ARC_NEAR + 0.04, squeeze)),
  );
/** A trench closing two and a half times as fast as usual feeds its arc no more than this. */
const MOST_FED = 2.5;
/** Arc crust is not stacked higher than this, as a height: about 5,500 m. */
const HIGHEST = 0.85;
/**
 * Under water an arc is built to this, as a height: a ridge whose top is
 * about 2,000 m down, over some 24 km of crust, as under the Marianas or
 * the Aleutians. Crust that thick does not sink again, so in time an arc
 * is swept against a continent and becomes part of it.
 */
const RIDGE_TOP = -0.25;
/** Crust standing higher than this is a continent's margin, and the arc on it builds a range. */
const MARGIN = -0.05;

/**
 * Arcs: what goes down a trench comes back up behind it.
 *
 * Sediment carried under a continent on sinking sea floor does not stay in
 * the mantle. It melts out and rises under the margin as new crust: that
 * is what a volcanic arc is made of, and over hundreds of millions of years
 * it is how continents get back the rock that rivers take off them. Without
 * it a planet's land is slowly fed to its trenches.
 *
 * The move pass counts the sediment that sea floor loses (`moveCrust.ts`),
 * the plates keep it as one account (`plates/arcs.ts`), and here it is
 * added as crust to whatever has a slab under it: the margin of a
 * continent, or the sea floor of an upper plate, where it builds the thick
 * ridge an island arc stands on and, in time, new continent.
 * Both ends are counted in whole units, so nothing is made or lost.
 */
export function growArc(world: World, parcel: Parcel, closing: Node) {
  const cause = floor(parcel.tag.x);
  const overSlab = cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR));
  // On a continent's margin the arc builds a range. Under water it builds
  // a ridge that stops short of the surface: the islands along it are the
  // volcanoes that stand on the ridge (`volcanism.ts`), not the ridge.
  const height = parcel.continental.sub(SEA_LEVEL_CRUST);
  const room = height.lessThan(
    select(height.greaterThan(MARGIN), float(HIGHEST), float(RIDGE_TOP)),
  );
  If(overSlab.and(arcBand(parcel.squeeze).greaterThan(0.5)).and(room), () => {
    const row = world.counterRow(parcel.plate);
    // More melts where more floor is fed in: a cell takes its share of the
    // account in proportion to how fast the trench beside it is closing,
    // and counts as that much of a site.
    const fed = min(closing.div(TYPICAL_CLOSING), MOST_FED).toVar();
    atomicAdd(
      world.counters.node.element(row.add(uint(COUNTER_ARC_SITES))),
      uint(floor(fed.mul(ARC_SITE_SCALE).add(0.5))),
    );
    const chance = fract(
      sin(dot(parcel.position, vec3(71.917, 23.441, 5.331)).add(parcel.age.mul(13.7))).mul(
        43758.5453,
      ),
    );
    const laid = floor(world.uniforms.arcDrop.mul(fed).mul(RIVER_SCALE).add(chance)).toVar();
    If(laid.greaterThan(0), () => {
      parcel.continental.addAssign(laid.div(RIVER_SCALE));
      atomicAdd(world.counters.node.element(row.add(uint(COUNTER_ARC_LAID))), uint(laid));
    });
  });
}
