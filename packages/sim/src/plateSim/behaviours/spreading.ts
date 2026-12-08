import { If, float, max, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { closingShare, packRest, turnBack } from "../crust";
import type { World } from "../world";
import { COUNTER_CRUST_MOVED, COUNTER_SEA_SEDIMENT_MOVED } from "../constants";
import type { Arrival } from "./arrivals";
import { countCrust, countSeaSediment, rockOf } from "./plateForces";

/** Plates are parting where they close at less than this share of their speed (negative: they open). */
const PARTING = -0.25;

/**
 * Spreading: nothing has arrived in this cell, so something new goes in it.
 *
 * If two plates are in sight and they are parting (`systems/faults.ts`),
 * the gap fills with new sea floor: hot, high and of age zero. Otherwise the
 * hole is a rounding artefact, inside one plate or between the ragged edges
 * of two that are sliding past each other, and is patched with the crust
 * next to it and whatever lies on that crust.
 *
 * Either way the new parcel joins the plate that last owned the cell, at the
 * rest position that puts it exactly on the cell's centre.
 */
export function fillGap(world: World, slot: Node, center: Node, home: Node, arrival: Arrival) {
  const position = turnBack(world.plateRotation(max(home, 1)), center);
  const parting = closingShare(world.fault.node.element(slot).x).lessThan(PARTING);
  If(
    arrival.strangers.lessThan(0.5).or(parting.not()).and(arrival.nearestGap.lessThan(1e8)),
    () => {
      // A stand-in for the parcel that should have been found: the crust
      // next to it, with what lies on that crust.
      const rest = packRest(position, arrival.nearestCover.x, home);
      world.rest.write[1].element(slot).assign(rest);
      world.crust.write[1].element(slot).assign(arrival.nearestCrust);
      world.tag.write[1].element(slot).assign(vec4(arrival.nearestTag.xyz, arrival.nearestCover.y));
      countCrust(world, max(home, 1), rockOf(arrival.nearestCrust, rest), COUNTER_CRUST_MOVED);
      countSeaSediment(world, max(home, 1), arrival.nearestCrust, rest, COUNTER_SEA_SEDIMENT_MOVED);
    },
  ).Else(() => {
    // No continental crust, no sediment, unsqueezed, hot, age zero.
    world.rest.write[1].element(slot).assign(packRest(position, float(0), home));
    world.crust.write[1].element(slot).assign(vec4(0, 0, 1, 0));
    world.tag.write[1].element(slot).assign(vec4(0));
  });
}
