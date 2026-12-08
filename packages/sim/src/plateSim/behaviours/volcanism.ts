import { If, clamp, float, floor, max, min, select, smoothstep } from "three/tsl";
import type { Node } from "three/webgpu";
import { ISLAND_HEIGHT, SEAMOUNT_HEIGHT, VOLCANIC_FIELD_HEIGHT } from "../constants";
import { CAUSE_UNDER_CONTINENT, CAUSE_UNDER_SEA_FLOOR } from "../crust";
import type { World } from "../world";
import { arcBand } from "./arcs";
import type { Parcel } from "./parcel";

/**
 * Volcanism: the volcanic rock piled on a parcel, one layer of its column.
 *
 * - Fed (by a plume through a vent, or by an arc), the pile grows, slower as
 *   it nears the most that kind of crust can carry.
 * - Unfed, it wears away at its own pace. So a continent that has passed
 *   over a hotspot is left with a fading string of old volcanoes, and a
 *   seamount outlasts the plume that built it but not for ever.
 * - A pile that is growing is warm: that, with the pile, is how the views
 *   tell an active volcano from an old one.
 *
 * `feed` is height per million years; `tallest` the tallest pile here;
 * `wear` height lost per million years when unfed. Returns the height added
 * this step.
 */
export function erupt(
  world: World,
  parcel: Parcel,
  feed: Node,
  tallest: Node | number,
  wear: Node,
  room: Node = float(1),
): Node {
  const { years } = world.uniforms;
  const { volcanism, heat } = parcel;
  const before = volcanism.toVar();
  volcanism.addAssign(
    feed
      .mul(years)
      .mul(room)
      .mul(max(float(1).sub(volcanism.div(tallest)), 0)),
  );
  If(feed.lessThan(0.004), () => {
    volcanism.assign(max(volcanism.sub(wear.mul(years)), 0));
  });
  const rise = max(volcanism.sub(before), 0).toVar();
  heat.assign(min(heat.add(rise.mul(6)), max(heat, 0.9)));
  return rise;
}

/**
 * Thin sea floor lets a plume's magma through ten times as readily as the
 * rate set for the planet as a whole: a volcano over a plume climbs from
 * the floor to the surface in a million years or so, as Hawaii's do. Thick
 * continent lets less than half of it through.
 */
const THROUGH_SEA_FLOOR = 10;
const THROUGH_CONTINENT = 0.4;
/** The share of a drowned volcano's pile that slumps away each million years. */
const SLUMP = 0.009;

/**
 * Volcanoes: where they are fed, and what they can build.
 *
 * Fed in two places: over a plume, where the crust has a vent, and along
 * the arc behind a trench (`arcBand`), in patches. What the pile can build
 * depends on where its top is:
 *
 * - Under water it can climb all the way from the deep floor, a seamount,
 *   and nothing much wears it: it slumps a little, and outlasts what fed it
 *   by a hundred million years.
 * - Once it breaks the surface on sea floor it is an island, which builds
 *   only to a modest height and is cut down to the waves in a few million
 *   years once it is no longer fed.
 * - On dry continent it is a volcanic field, a thinner pile.
 *
 * `grain` is the crust's own patchiness and `plume` what a plume gets
 * through here (`hotspots.ts`).
 */
export function eruptVolcanoes(world: World, parcel: Parcel, plume: Node, grain: Node) {
  const { arcRate, hotspotRate, erosionRate } = world.uniforms;
  const cause = floor(parcel.tag.x);
  const overSlab = cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR));
  const thin = parcel.continent.lessThan(0.5);
  const feed = arcBand(parcel.squeeze)
    .mul(select(overSlab, float(1), float(0)))
    .mul(arcRate)
    .mul(smoothstep(0.1, 0.4, grain))
    .add(
      plume.mul(hotspotRate).mul(select(thin, float(THROUGH_SEA_FLOOR), float(THROUGH_CONTINENT))),
    )
    .toVar();
  const height = parcel.elevation().toVar();
  const drowned = height.lessThan(0);
  const tallest = select(drowned.or(thin), float(SEAMOUNT_HEIGHT), float(VOLCANIC_FIELD_HEIGHT));
  // Under water the last climb to the surface is the slow part.
  const room = select(
    drowned,
    clamp(height.negate().div(0.3), 0.6, 1),
    select(thin, max(float(1).sub(height.div(ISLAND_HEIGHT)), 0), float(1)),
  );
  const wear = select(drowned, parcel.volcanism.mul(SLUMP), erosionRate.mul(3));
  erupt(world, parcel, feed, tallest, wear, room);
}
