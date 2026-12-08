import { atomicAdd, float, floor, int, select, uint, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { CRUST_COUNT_SCALE, SEA_SEDIMENT_SCALE, FORCE_SCALE } from "../constants";
import { isContinent } from "../crust";
import type { World } from "../world";

/**
 * Add a turning force to one of a plate's running totals (`first` is where
 * its x, y, z start: `COUNTER_PULL` or `COUNTER_GRIP`).
 *
 * The totals are whole numbers that wrap, so a negative amount is added as
 * the matching large positive one; the CPU reads the change since last time
 * as a signed number.
 */
export function addTorque(world: World, plate: Node, first: number, torque: Node) {
  const row = world.counterRow(plate).add(uint(first)).toVar();
  const amount = floor(vec3(torque).mul(FORCE_SCALE).add(0.5)).toVar();
  atomicAdd(world.counters.node.element(row), uint(int(amount.x)));
  atomicAdd(world.counters.node.element(row.add(uint(1))), uint(int(amount.y)));
  atomicAdd(world.counters.node.element(row.add(uint(2))), uint(int(amount.z)));
}

/** Add a parcel's continental crust to one of its plate's running totals. */
export function countCrust(world: World, plate: Node, continental: Node, counter: number) {
  atomicAdd(
    world.counters.node.element(world.counterRow(plate).add(uint(counter))),
    uint(floor(continental.max(0).mul(CRUST_COUNT_SCALE).add(0.5))),
  );
}

/**
 * What the ledger counts for a parcel: its continental crust, and the
 * sediment on it if it is continent. Sediment on sea floor is left out, so
 * what goes down a trench is gone: that is the planet's one way of losing
 * rock, against the new crust that volcanic arcs add.
 */
export const rockOf = (crust: Node, rest: Node) =>
  crust.x.add(select(isContinent(crust), rest.z, float(0)));

/**
 * Sediment lying on sea floor, counted before and after each move. What the
 * move loses of it has gone down a trench, and comes back as arc crust
 * (`behaviours/arcs.ts`).
 */
export function countSeaSediment(
  world: World,
  plate: Node,
  crust: Node,
  rest: Node,
  counter: number,
) {
  const sediment = select(isContinent(crust), float(0), rest.z);
  atomicAdd(
    world.counters.node.element(world.counterRow(plate).add(uint(counter))),
    uint(floor(sediment.max(0).mul(SEA_SEDIMENT_SCALE).add(0.5))),
  );
}
