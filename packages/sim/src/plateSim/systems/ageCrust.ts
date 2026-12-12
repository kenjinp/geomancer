import { HEAT_PER_RISE } from "../behaviours/volcanism";
import { hexCenter } from "@geomancer/hex/tsl";
import {
  If,
  atomicAdd,
  cross,
  float,
  int,
  length,
  max,
  min,
  normalize,
  storage,
  uint,
  vec3,
  vec4,
} from "three/tsl";
import { plumeAt, ventAt } from "../behaviours/hotspots";
import { shapeContinent } from "../behaviours/mountains";
import { readParcel } from "../behaviours/parcel";
import { growArc } from "../behaviours/arcs";
import { burySediment } from "../behaviours/burial";
import { crustGrain } from "../behaviours/relief";
import { shapeSeaFloor } from "../behaviours/seaFloor";
import { surveySqueeze } from "../behaviours/squeeze";
import { surveySurroundings } from "../behaviours/surroundings";
import {
  COUNTER_AREA,
  COUNTER_CONTINENT,
  COUNTER_PUSH,
  COUNTER_PUSH_ALL,
  FORCE_SCALE,
  COUNTER_SEA_AGE,
  PUSH_SCALE,
  RIDGE_PUSH,
  SEA_AGE_UNIT,
} from "../constants";
import { addTorque } from "../behaviours/plateForces";
import { closingRate, isContinent, restPosition, turn, warmthCpu, warmthOf } from "../crust";
import type { World } from "../world";

/**
 * Second pass of a step: let the crust age.
 *
 * Each parcel takes stock of its neighbours, lets squeeze spread, and is then
 * shaped by the behaviour for what it is: continent or sea floor. The
 * pass also keeps the per-plate census the plates react to.
 *
 * Reads the in-between state (`[1]`), writes the settled state (`[0]`).
 */
export function createAgeCrust(world: World) {
  // This dispatch reads neighbouring closing rates and flexure, but only
  // writes its own uplift. Address scalar words so a vec4 store cannot race
  // those reads. The other passes keep the same packed vec4 layout.
  const fault = storage(world.fault.attribute, "float", world.slotCount * 4);
  return world
    .forEachCell((slot, cell) => {
      const center = hexCenter(cell, int(world.level)).toVar();
      const base = slot.mul(uint(4)).toVar();
      const uplift = fault.element(base.add(uint(3)));
      const stacked = uplift.toVar();
      const parcel = readParcel(world, slot, fault.element(base.add(uint(2))));

      const closing = closingRate(fault.element(base)).toVar();
      const around = surveySurroundings(world, parcel, closing);
      const squeeze = surveySqueeze(world, parcel);
      // Which way this plate's edge faces from here, if this cell is on it.
      const edge = vec3(0).toVar();
      world.forEachNeighbour(cell, (found) => {
        const theirSlot = found.toVar();
        const theirRest = world.rest.read[1].element(theirSlot).toVar();
        const theirCrust = world.crust.read[1].element(theirSlot).toVar();
        const theirTag = world.tag.read[1].element(theirSlot).toVar();
        const offset = theirSlot.mul(uint(4)).toVar();
        around.visit(
          theirRest,
          theirCrust,
          theirTag,
          fault.element(offset),
          fault.element(offset.add(uint(2))),
          world.foldLinesKept ? world.fold.read.element(theirSlot) : float(0),
        );
        squeeze.visit(theirRest, theirCrust, theirTag);
        If(theirRest.w.greaterThan(0.5).and(theirRest.w.notEqual(parcel.plate)), () => {
          edge.addAssign(
            normalize(turn(world.plateRotation(theirRest.w), restPosition(theirRest)).sub(center)),
          );
        });
      });
      squeeze.settle();
      // Sediment moving between neighbours, and what the rivers do
      // (`systems/grade.ts`): on land they cut, taking sediment first and
      // bedrock only where that has run out; in the sea they lay down
      // what they carried there.
      parcel.sediment.assign(max(parcel.sediment.add(around.silting), 0));
      // Lava run in from higher ground is new rock, and warm.
      parcel.volcanism.assign(max(parcel.volcanism.add(around.lava), 0));
      parcel.heat.assign(
        min(parcel.heat.add(max(around.lava, 0).mul(HEAT_PER_RISE)), max(parcel.heat, 0.9)),
      );
      const rivers = fault
        .element(base.add(uint(1)))
        .mul(world.uniforms.years)
        .toVar();
      const taken = max(rivers.negate(), 0).toVar();
      const fromSediment = min(parcel.sediment, taken).toVar();
      parcel.sediment.subAssign(fromSediment);
      parcel.continental.assign(max(parcel.continental.sub(taken.sub(fromSediment)), 0));
      parcel.sediment.addAssign(max(rivers, 0));
      // From here on nothing is carried over the surface: whatever changes
      // the column's height now is tectonics.
      const columnBefore = parcel.continental.add(parcel.sediment).add(parcel.volcanism).toVar();
      burySediment(world, parcel);

      // What the plume under this cell gets through this piece of crust.
      const reach = plumeAt(world, center).toVar();
      const plume = reach.mul(ventAt(world, parcel.position)).toVar();
      const grain = crustGrain(world, parcel);

      growArc(world, parcel, closing);
      If(parcel.continent.greaterThan(0.5), () => {
        shapeContinent(world, parcel, around, plume, grain);
      }).Else(() => {
        shapeSeaFloor(world, parcel, around, plume, grain);
      });
      // Crust over a plume glows whatever it is.
      parcel.heat.assign(max(parcel.heat, min(reach, 1).mul(0.5), min(plume, 1).mul(0.9)));

      world.rest.write[0]
        .element(slot)
        .assign(vec4(parcel.packedPosition, parcel.sediment, parcel.plate));
      const settled = vec4(parcel.continental, parcel.squeeze, parcel.heat, parcel.age).toVar();
      world.crust.write[0].element(slot).assign(settled);
      world.tag.write[0].element(slot).assign(vec4(parcel.tag.xyz, parcel.volcanism));

      // Uplift, for the map of it: how fast the column's height changed by
      // anything but rivers and sediment moving over it, with what a
      // collision stacked on it in the move (`systems/moveCrust.ts`), in
      // heights per million years.
      uplift.assign(
        parcel.continental
          .add(parcel.sediment)
          .add(parcel.volcanism)
          .sub(columnBefore)
          .add(stacked)
          .div(max(world.uniforms.years, 1e-6)),
      );

      // Ridge push. A plate stands high where it is young and warm and
      // low where it is old and cold, and its weight drives it down that
      // slope: a push on every cell, towards older floor. Added up over
      // a whole plate, all of it cancels but what is on the plate's edge,
      // so that is where it is counted: each edge cell is pushed outward
      // by how far its plate has sunk there, squared (nothing at a ridge,
      // the most where the floor is old). A continent's edge counts as
      // old plate: its plate is as cold and thick as any.
      If(length(edge).greaterThan(0.01), () => {
        const sunk = max(float(warmthCpu(0)).sub(warmthOf(parcel.age)).div(warmthCpu(0)), 0);
        const weight = parcel.continent.greaterThan(0.5).select(1, sunk.mul(sunk));
        // A cell's side is its width over the square root of three.
        const side = (world.cellKm / 1000 / Math.sqrt(3)) * RIDGE_PUSH * PUSH_SCALE;
        addTorque(world, parcel.plate, COUNTER_PUSH, cross(center, edge).mul(weight).mul(side));
        atomicAdd(
          world.counters.node.element(world.counterRow(parcel.plate).add(uint(COUNTER_PUSH_ALL))),
          uint(
            length(edge)
              .mul(weight)
              .mul(side * FORCE_SCALE),
          ),
        );
      });
      // Census: every cell counts towards its plate's area, and continent
      // towards its continental area.
      const row = world.counterRow(parcel.plate);
      atomicAdd(world.counters.node.element(row.add(uint(COUNTER_AREA))), uint(1));
      If(isContinent(settled), () => {
        atomicAdd(world.counters.node.element(row.add(uint(COUNTER_CONTINENT))), uint(1));
      }).Else(() => {
        // For which plate rides over which (`plates/buoyancy.ts`).
        atomicAdd(
          world.counters.node.element(row.add(uint(COUNTER_SEA_AGE))),
          uint(min(settled.w, 300).div(SEA_AGE_UNIT)),
        );
      });
    })
    .setName(`plateSimAge${world.level}`);
}
