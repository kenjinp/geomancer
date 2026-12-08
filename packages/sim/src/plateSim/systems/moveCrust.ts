import { hexCenter } from "@geomancer/hex/tsl";
import { If, float, int, max, vec4 } from "three/tsl";
import { findArrivals } from "../behaviours/arrivals";
import { dock } from "../behaviours/docking";
import { fillGap } from "../behaviours/spreading";
import { subduct } from "../behaviours/subduction";
import {
  COUNTER_CRUST_MOVED,
  COUNTER_CRUST_SETTLED,
  COUNTER_JOINS,
  COUNTER_SEA_SEDIMENT_MOVED,
  COUNTER_SEA_SEDIMENT_SETTLED,
} from "../constants";
import { closingRate, isContinent } from "../crust";
import type { World } from "../world";
import { countCrust, countSeaSediment, rockOf } from "../behaviours/plateForces";

/**
 * First pass of a step: move the crust.
 *
 * The grid stays fixed in space. Every cell holds one parcel of crust, and a
 * parcel remembers its rest position: where it sits on its plate. Each cell
 * works out which parcel has arrived in it now that the plates have turned,
 * and what follows from that.
 *
 * Reads the settled state (`[0]`), writes the in-between state (`[1]`).
 */
export function createMoveCrust(world: World) {
  return world
    .forEachCell((slot, cell) => {
      const center = hexCenter(cell, int(world.level)).toVar();
      // The plate that owned this cell before the step.
      const home = world.rest.read[0].element(slot).w.toVar();
      // For the ledger: the continental crust and sediment here before anything moves.
      If(home.greaterThan(0.5), () => {
        countCrust(
          world,
          home,
          rockOf(world.crust.read[0].element(slot), world.rest.read[0].element(slot)),
          COUNTER_CRUST_SETTLED,
        );
        countSeaSediment(
          world,
          home,
          world.crust.read[0].element(slot),
          world.rest.read[0].element(slot),
          COUNTER_SEA_SEDIMENT_SETTLED,
        );
      });
      const arrival = findArrivals(world, slot, cell, center, home);
      // For the uplift map: what a collision stacks on this cell in this move.
      const stacked = float(0).toVar();

      If(arrival.found.greaterThan(0.5), () => {
        If(arrival.under.greaterThan(0.5), () => {
          subduct(world, center, arrival);
        });
        dock(world, center, arrival);
        // Collision. Continent cannot go under continent: where two
        // overlap, the crust of the one that gives way is stacked onto
        // the one that stays, here, in the cell where they met, with
        // the sediment that was on it: each step, as much as the plates
        // closed by in that step, as a share of a cell. The grid loses
        // the crust in whole parcels, not smoothly, so that share is
        // scaled by a number near one (`plates/ledger.ts`) that makes the
        // planet's total come out right; where it goes is decided only
        // here.
        If(
          arrival.under
            .greaterThan(0.5)
            .and(isContinent(arrival.underCrust))
            .and(isContinent(arrival.crust)),
          () => {
            const share = world
              .plateRepay(arrival.rest.w)
              .mul(closingRate(world.fault.node.element(slot).x))
              .mul(world.uniforms.years)
              .mul(world.closePerRate)
              .toVar();
            const closed = share.div(max(world.plateRepay(arrival.rest.w), 1e-6)).toVar();
            arrival.crust.x.addAssign(arrival.underCrust.x.mul(share));
            arrival.rest.z.addAssign(arrival.underSediment.mul(share));
            stacked.assign(arrival.underCrust.x.add(arrival.underSediment).mul(share));
            // Rock being stacked is warm.
            arrival.crust.z.assign(max(arrival.crust.z, 0.5));
            countCrust(
              world,
              arrival.rest.w,
              arrival.underCrust.x.add(arrival.underSediment).mul(closed),
              COUNTER_JOINS,
            );
          },
        );
        world.rest.write[1].element(slot).assign(arrival.rest);
        world.crust.write[1].element(slot).assign(arrival.crust);
        world.tag.write[1].element(slot).assign(arrival.tag);
        countCrust(world, arrival.rest.w, rockOf(arrival.crust, arrival.rest), COUNTER_CRUST_MOVED);
        countSeaSediment(
          world,
          arrival.rest.w,
          arrival.crust,
          arrival.rest,
          COUNTER_SEA_SEDIMENT_MOVED,
        );
      }).Else(() => {
        fillGap(world, slot, center, home, arrival);
      });
      const boundary = world.fault.node.element(slot);
      boundary.assign(vec4(boundary.xyz, stacked));
    })
    .setName(`plateSimMove${world.level}`);
}
