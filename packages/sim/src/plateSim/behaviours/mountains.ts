import { max, min } from "three/tsl";
import type { Node } from "three/webgpu";
import type { World } from "../world";
import type { Parcel } from "./parcel";
import type { Surroundings } from "./surroundings";
import { eruptVolcanoes } from "./volcanism";

/**
 * Mountains: what happens to continental crust.
 *
 * A continent's height is its thickness (see `crust.ts`), so everything
 * here moves crust about, and the heights follow.
 *
 * - Collision. Where two continents overlap, the crust of the one that
 *   gives way is stacked onto the other in the very cell where they meet
 *   (`systems/moveCrust.ts`). Nothing here places it or limits it.
 * - Thick crust flows towards thinner under its own weight, much faster
 *   the higher it stands (`surroundings.ts`), so the stack along a join
 *   widens into a belt and then a plateau. How high it gets is not set
 *   anywhere: it rises until it flows out and wears down as fast as it
 *   is stacked, and pushes back on the plates as hard as they are driven
 *   (`forces.ts`).
 * - Over a sinking slab the margin is squeezed, and crust is drawn into
 *   it from the continent behind (`surroundings.ts`); its arc adds new
 *   rock from below (`arcs.ts`).
 * - Volcanoes. Where a hotspot breaks through, and inland of a trench where
 *   sea floor is sinking under the continent, volcanic rock piles up in
 *   patches and wears away again once it is no longer fed (`volcanism.ts`).
 *
 * - Folds. Where that flow would level a great range into a table, the
 *   crust buckles instead, along lines across the push (`folds.ts`,
 *   `surroundings.ts`): the range stands as ridges with a grain. Rivers
 *   cut the rest (`systems/grade.ts`).
 */
export function shapeContinent(
  world: World,
  parcel: Parcel,
  around: Surroundings,
  plume: Node,
  grain: Node,
) {
  const { continental, heat } = parcel;
  const before = continental.toVar();
  // Crust flowing in from thicker crust next door, less what flows out,
  // and what the squeeze over a slab draws in (`surroundings.ts`).
  continental.assign(max(continental.add(around.spreading), 0));
  eruptVolcanoes(world, parcel, plume, grain);
  // Rock being built is warm.
  const rise = max(continental.sub(before), 0);
  heat.assign(min(heat.add(rise.mul(1.5)), max(heat, 0.5)));
}
