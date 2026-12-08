import { If, atomicAdd, dot, floor, fract, max, sin, uint, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  COUNTER_SEA_FIXED,
  OCEAN_CRUST,
  RIVER_SCALE,
  SEDIMENT_PER_CRUST,
  VOLCANIC_PER_CRUST,
} from "../constants";
import type { World } from "../world";
import type { Parcel } from "./parcel";
import type { Surroundings } from "./surroundings";
import { eruptVolcanoes } from "./volcanism";

/**
 * Sea floor: what happens to crust with little or no continent in it.
 *
 * The floor itself needs no rule: how deep it lies follows from its age
 * (`oceanDepth`). What changes is what lies on it.
 *
 * - Volcanoes. Close behind a trench, and where a hotspot breaks through,
 *   volcanic rock piles up (`volcanism.ts`): seamounts, and where a pile
 *   breaks the surface, an island. An island is not a kind of crust here,
 *   only sea floor with enough on it; it builds to a modest height while it
 *   is fed and wears back under the sea when it is not.
 * - Margins. A high range on a coast spreads continental crust onto the
 *   floor beside it. Enough of it and the floor is continent, at first
 *   still under water.
 * - Joining a continent. Floor that sediment has built up above the sea
 *   (see `surroundings.ts` for where the sediment comes from), and an
 *   island arc caught hard against a continent, become continental crust
 *   of the same height.
 */
export function shapeSeaFloor(
  world: World,
  parcel: Parcel,
  around: Surroundings,
  plume: Node,
  grain: Node,
) {
  const { squeeze, sediment, volcanism, continental } = parcel;

  // Continental crust spilling off high ground next door (`surroundings.ts`).
  continental.assign(max(continental.add(around.spreading), 0));

  eruptVolcanoes(world, parcel, plume, grain);

  // Joining a continent: what has been piled on the sea floor until it
  // stands above the sea hardens into continental crust, the same weight
  // of it. That is denser rock than the loose pile was, so it stands
  // lower: a new coastal plain sinks as it hardens, and takes several
  // fillings before it stays dry.
  const surfaced = parcel.elevation().toVar();
  // Built up above the sea mostly by sediment: new coastal plain.
  const silted = surfaced.greaterThan(0.02).and(sediment.greaterThan(volcanism));
  const caught = surfaced
    .greaterThan(0)
    .and(around.continents.greaterThan(2.5))
    .and(squeeze.greaterThan(0.3));
  If(silted.or(caught), () => {
    continental.assign(
      max(continental, OCEAN_CRUST)
        .add(max(sediment, 0).div(SEDIMENT_PER_CRUST))
        .add(max(volcanism, 0).div(VOLCANIC_PER_CRUST)),
    );
    sediment.assign(0);
    volcanism.assign(0);
  });

  // Keeping the books straight. Crust is carried by taking, for each cell,
  // the nearest parcel that has arrived, and that does not keep amounts
  // exactly: here a parcel lands in two cells, there in none. Both are
  // counted, and when the sea floor comes out with more sediment than it
  // had, the surplus is taken back off all of it, a little from every
  // cell (`plates/arcs.ts` sets how much).
  const fix = world.uniforms.seaFix;
  If(fix.greaterThan(0).and(sediment.greaterThan(fix.add(2 / RIVER_SCALE))), () => {
    const chance = fract(
      sin(dot(parcel.position, vec3(12.989, 78.233, 37.719)).add(parcel.age.mul(7.1))).mul(
        43758.5453,
      ),
    );
    const taken = floor(fix.mul(RIVER_SCALE).add(chance)).toVar();
    If(taken.greaterThan(0), () => {
      sediment.subAssign(taken.div(RIVER_SCALE));
      atomicAdd(
        world.counters.node.element(world.counterRow(parcel.plate).add(uint(COUNTER_SEA_FIXED))),
        uint(taken),
      );
    });
  });
}
