import {
  If,
  atomicAdd,
  clamp,
  cross,
  dot,
  float,
  floor,
  length,
  max,
  select,
  uint,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  COUNTER_CRUST_SETTLED,
  COUNTER_SEA_SEDIMENT_MOVED,
  CRUST_COUNT_SCALE,
  PLATE_SIM_MAX_RATE,
  SEA_SEDIMENT_SCALE,
  VOLCANIC_PER_CRUST,
} from "../constants";
import { CAUSE_COLLISION, isContinent, packPush, packRest, turnBack } from "../crust";
import type { World } from "../world";
import { type Arrival, facingFrom } from "./arrivals";

/**
 * Docking: land that runs into a bigger body of land on another plate does
 * not plough through it. It sticks, and from then on belongs to that plate.
 *
 * This is how islands and slivers of continent end up plastered along a
 * continent's edge instead of cutting a channel through it. Which body is
 * bigger is judged locally, by counting each plate's land parcels in sight.
 */
export function dock(world: World, center: Node, arrival: Arrival) {
  If(arrival.land.greaterThan(0.5), () => {
    const myPlate = arrival.rest.w;
    const otherPlate = float(0).toVar();
    for (const parcel of arrival.seen) {
      If(parcel.land.greaterThan(0.5).and(parcel.plate.notEqual(myPlate)), () => {
        otherPlate.assign(parcel.plate);
      });
    }
    If(otherPlate.greaterThan(0.5), () => {
      const mine = float(0).toVar();
      const theirs = float(0).toVar();
      for (const parcel of arrival.seen) {
        mine.addAssign(select(parcel.plate.equal(myPlate), parcel.land, float(0)));
        theirs.addAssign(select(parcel.plate.equal(otherPlate), parcel.land, float(0)));
      }
      // From their parcels towards mine.
      const facing = facingFrom(arrival.seen, center, myPlate, otherPlate);
      const closing = dot(
        cross(world.plateSpin(otherPlate).sub(world.plateSpin(myPlate)), center),
        facing.div(max(length(facing), 1e-6)),
      )
        .div(PLATE_SIM_MAX_RATE)
        .toVar();
      const outnumbered = theirs
        .greaterThan(mine)
        .or(
          theirs.equal(mine).and(world.plateRank(otherPlate).greaterThan(world.plateRank(myPlate))),
        );
      // An island is no match for a continent, however long its arc is.
      const continentThere = float(0).toVar();
      for (const parcel of arrival.seen) {
        continentThere.addAssign(
          select(parcel.plate.equal(otherPlate), parcel.continent, float(0)),
        );
      }
      const island = isContinent(arrival.crust).not().and(continentThere.greaterThan(1.5));
      If(closing.greaterThan(0.05).and(theirs.greaterThan(1.5)).and(outnumbered.or(island)), () => {
        const otherRotation = world.plateRotation(otherPlate);
        // Same place, new plate: the rest position is worked out afresh.
        arrival.rest.assign(
          packRest(turnBack(otherRotation, arrival.at), arrival.rest.z, otherPlate),
        );
        // An island welded onto a continent is continent from then on:
        // its pile of volcanic rock is counted as crust. In whole units,
        // and added to what the move started with too, so that the ledger
        // does not take it for crust come from nowhere.
        If(isContinent(arrival.crust).not(), () => {
          // The same weight of rock, which as crust stands a little higher.
          const welded = uint(
            floor(max(arrival.tag.w, 0).div(VOLCANIC_PER_CRUST).mul(CRUST_COUNT_SCALE)),
          ).toVar();
          arrival.crust.x.addAssign(float(welded).div(CRUST_COUNT_SCALE));
          arrival.tag.w.assign(0);
          // If that makes it continent, the sediment on it is now sediment
          // on a continent: not lost from the sea floor down a trench, and
          // not new to the land.
          const sediment = select(
            isContinent(arrival.crust),
            uint(floor(max(arrival.rest.z, 0).mul(SEA_SEDIMENT_SCALE).add(0.5))),
            uint(0),
          ).toVar();
          const row = world.counterRow(otherPlate);
          atomicAdd(
            world.counters.node.element(row.add(uint(COUNTER_CRUST_SETTLED))),
            welded.add(sediment),
          );
          atomicAdd(
            world.counters.node.element(row.add(uint(COUNTER_SEA_SEDIMENT_MOVED))),
            sediment,
          );
        });
        // The join is squeezed like any other collision.
        arrival.crust.y.assign(max(arrival.crust.y, clamp(closing, 0, 1)));
        arrival.tag.assign(
          vec4(
            CAUSE_COLLISION + 0.5,
            packPush(turnBack(otherRotation, facing.div(max(length(facing), 1e-6)))),
            arrival.tag.w,
          ),
        );
      });
    });
  });
}
