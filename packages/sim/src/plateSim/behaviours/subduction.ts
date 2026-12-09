import {
  If,
  atomicAdd,
  clamp,
  cross,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  normalize,
  select,
  sin,
  uint,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  COUNTER_CRUST_SETTLED,
  CRUST_COUNT_SCALE,
  COUNTER_GRIP,
  COUNTER_PULL,
  COUNTER_RESIST,
  COUNTER_SUCTION,
  COUNTER_SUCTION_AT,
  COUNTER_SEA_SEDIMENT_MOVED,
  COUNTER_TRENCH,
  FORCE_SCALE,
  OROGENY_STRESS,
  PLATE_SIM_MAX_RATE,
  RIVER_SCALE,
  SEDIMENT_PER_CRUST,
  SEA_LEVEL_CRUST,
  TYPICAL_CLOSING,
  VOLCANIC_PER_CRUST,
} from "../constants";
import {
  CAUSE_COLLISION,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  isContinent,
  packPush,
  turnBack,
} from "../crust";
import type { World } from "../world";
import { type Arrival, MOSTLY_SLIDING, facingFrom } from "./arrivals";
import { addTorque } from "./plateForces";

/**
 * The share of what rides on a sinking floor that is scraped off against
 * a continent's edge: of its sediment, and of the islands and seamounts
 * on it, whose tops are sheared off as they go under and end up as slabs
 * of basalt and reef limestone in the wedge. The rest goes down.
 */
const SCRAPED = 0.15;

/**
 * Subduction: where two plates overlap, the one underneath is lost and the
 * one on top is squeezed.
 *
 * Over sinking sea floor the squeeze is a mark of the trench, the same at
 * any speed, that fades with distance. Where land goes under it depends on
 * how fast (40% of top speed or more squeezes fully), and between
 * continents on the stress across the join, which is where squeeze is
 * hardest. The squeeze is stored with the
 * upper parcel, along with what caused it and which way it came from; the
 * ageing pass spreads it inland and turns it into mountains or island arcs.
 *
 * It is also where the plates feel each other: the pull of a sinking slab
 * and the grip of colliding continents are added up here for each plate.
 */
/** Sea floor closing at this share of top speed or more, 5 mm a year, is going under: slower, and it is a boundary that mostly slides. */
const SLAB_SINKS = 0.05;

export function subduct(world: World, center: Node, arrival: Arrival) {
  const upperPlate = arrival.rest.w;
  const relative = cross(
    world.plateSpin(arrival.underPlate).sub(world.plateSpin(upperPlate)),
    center,
  ).toVar();
  // From the lower plate's parcels towards the upper plate's.
  const facing = facingFrom(arrival.seen, center, upperPlate, arrival.underPlate);
  // How fast they close, going by which way the boundary faces from here.
  // A ragged edge can seem to face any way, so where the plates are known
  // to be sliding past each other along the boundary as a whole
  // (`systems/faults.ts`) this counts for nothing.
  const closing = select(
    length(facing).greaterThan(world.cellAngle * 0.05),
    dot(relative, normalize(facing)),
    float(0),
  )
    .mul(clamp(arrival.headOn.mul(2), 0, 1))
    .toVar();
  const upperLand = arrival.land.greaterThan(0.5);
  const lowerLand = arrival.underLand.greaterThan(0.5);
  // Land going under squeezes by how fast it goes.
  const byRate = closing.div(PLATE_SIM_MAX_RATE * TYPICAL_CLOSING);
  // Colliding continents hold each other nearly still, so their speed says
  // little. What crumples them is the stress across the join: the load each
  // plate is putting on its collisions (see `plates/forces.ts`), taken
  // across this boundary and averaged between the two.
  const stress = select(
    length(facing).greaterThan(world.cellAngle * 0.05),
    dot(
      cross(world.plateLoad(arrival.underPlate).sub(world.plateLoad(upperPlate)), center),
      normalize(facing),
    ).mul(0.5),
    float(0),
  );
  const force = select(lowerLand.and(upperLand), max(byRate, stress.div(OROGENY_STRESS)), byRate);
  // Over a slab of sea floor the squeeze is not a force but a mark of the
  // trench: it fades with distance from here (`squeeze.ts`), and the arc
  // stands where it has faded so far (`arcs.ts`). A slab sinks to where it
  // melts however slowly it goes down, so the mark is the same at any
  // speed that is going under at all. How much melts goes with how much
  // floor is fed in, and that is counted where the floor is lost
  // (`plates/arcs.ts`).
  const slab = clamp(closing.div(PLATE_SIM_MAX_RATE * SLAB_SINKS), 0, 1).mul(0.7);
  const squeeze = select(lowerLand, clamp(force, 0, 1), slab).toVar();
  arrival.crust.y.assign(max(arrival.crust.y, squeeze));

  // Worked out here, once: an expression first used inside a branch is
  // not there for the branches after it.
  const upperContinent = isContinent(arrival.crust).toVar();
  const lowerContinent = isContinent(arrival.underCrust).toVar();
  If(squeeze.greaterThan(0.02), () => {
    // Remember which way the push came from, in the plate's own frame so
    // that it turns with the plate. The extra 0.5 marks the overlap itself.
    const pushFrom = turnBack(
      world.plateRotation(upperPlate),
      facing.div(max(length(facing), 1e-6)),
    );
    arrival.tag.assign(
      vec4(
        select(
          upperContinent,
          select(lowerContinent, float(CAUSE_COLLISION + 0.5), float(CAUSE_UNDER_CONTINENT + 0.5)),
          float(CAUSE_UNDER_SEA_FLOOR + 0.5),
        ),
        packPush(pushFrom),
        arrival.tag.w,
      ),
    );
  });

  // Scraped off. A share of the sediment riding on the sinking floor is
  // scraped off against a continent's edge and pressed into rock there:
  // the wedge, which is how a margin over a trench grows seaward and
  // builds its coastal ranges. So is a share of any island or seamount
  // riding on the floor; a pile too thick to sink at all does not get
  // this far (`floatsOnMantle`, and it docks: `docking.ts`).
  If(lowerContinent.not().and(closing.greaterThan(0)), () => {
    const consumed = clamp(closing.mul(world.uniforms.years).div(world.cellAngle), 0, 0.5);
    // Only where floor is really going under: along a boundary that
    // mostly slides, each plate keeps its cells and nothing is consumed.
    If(upperContinent.and(arrival.headOn.greaterThanEqual(MOSTLY_SLIDING)), () => {
      // In whole units, rounded up or down by chance so small amounts add
      // up right. The move pass will count this sediment as lost by the
      // sea floor and gained by the continent; it has only changed
      // hands, so it is added to the other side of both counts as well.
      const chance = fract(
        sin(dot(center, vec3(39.346, 11.135, 83.155)).add(arrival.crust.w.mul(57.3))).mul(
          43758.5453,
        ),
      );
      const scraped = uint(
        floor(
          max(arrival.underSediment, 0).mul(consumed).mul(SCRAPED).mul(RIVER_SCALE).add(chance),
        ),
      ).toVar();
      // Pressed into rock it is the same weight and less height.
      const pressed = uint(floor(float(scraped).div(SEDIMENT_PER_CRUST))).toVar();
      arrival.crust.x.addAssign(float(pressed).div(RIVER_SCALE));
      const row = world.counterRow(upperPlate);
      // And of the volcanic rock: the same weight of it as crust
      // (`VOLCANIC_PER_CRUST`). No account is kept of the rock of islands,
      // so it is only told to the ledger as crust the continent now has.
      const sheared = uint(
        floor(
          max(arrival.underVolcanic, 0)
            .mul(consumed)
            .mul(SCRAPED / VOLCANIC_PER_CRUST)
            .mul(CRUST_COUNT_SCALE)
            .add(chance),
        ),
      ).toVar();
      arrival.crust.x.addAssign(float(sheared).div(CRUST_COUNT_SCALE));
      atomicAdd(
        world.counters.node.element(row.add(uint(COUNTER_CRUST_SETTLED))),
        pressed.add(sheared),
      );
      atomicAdd(world.counters.node.element(row.add(uint(COUNTER_SEA_SEDIMENT_MOVED))), scraped);
    });
  });

  // The forces this meeting puts on the two plates (see `plates/forces.ts`).
  // A cell stands for its own width of boundary, in thousands of km.
  const boundary = world.cellKm / 1000;
  If(squeeze.greaterThan(0), () => {
    If(lowerContinent.and(upperContinent), () => {
      // Continent pressed on continent. (An island or a seamount caught
      // at a trench is too small to hold a plate back.) The join is strong against sliding: each
      // drags on the other in proportion to how fast they are moving past
      // each other along it. Closing head on is not held back this way;
      // that is the mountains' job, below.
      const towards = facing.div(max(length(facing), 1e-6)).toVar();
      const sliding = relative.sub(towards.mul(max(dot(relative, towards), 0)));
      const grip = cross(center, sliding.div(PLATE_SIM_MAX_RATE)).mul(boundary).toVar();
      addTorque(world, upperPlate, COUNTER_GRIP, grip);
      addTorque(world, arrival.underPlate, COUNTER_GRIP, grip.negate());
      // And the belt pushes back: high ground bears outward on both plates
      // with a force that goes as its height squared. This is what brings a
      // collision to a halt, once the mountains are high enough.
      const height = max(arrival.crust.x.sub(SEA_LEVEL_CRUST), 0);
      const outward = cross(center, towards).mul(height.mul(height).mul(boundary)).toVar();
      addTorque(world, upperPlate, COUNTER_RESIST, outward);
      addTorque(world, arrival.underPlate, COUNTER_RESIST, outward.negate());
      atomicAdd(world.counters.node.element(world.counterRow(upperPlate)), uint(1));
      atomicAdd(world.counters.node.element(world.counterRow(arrival.underPlate)), uint(1));
      // And for the pair of them, to tell when a join has set (`plates/welding.ts`).
      atomicAdd(
        world.counters.node.element(world.counterOfPair(upperPlate, arrival.underPlate)),
        uint(1),
      );
    }).ElseIf(lowerLand.not(), () => {
      // Sea floor going under: the sinking slab pulls the rest of its plate
      // towards the trench, harder the older and denser it is.
      const sinking = clamp(arrival.underCrust.w.div(80), 0.3, 1.5).mul(boundary).toVar();
      // Old floor sinks straight down as well, so its hinge backs away and
      // draws the edge of the plate above after it. Where that edge is
      // sea floor it can give (`plates/backArc.ts`).
      If(upperContinent.not(), () => {
        const rollback = clamp(arrival.underCrust.w.sub(60).div(60), 0, 1).mul(boundary);
        addTorque(
          world,
          upperPlate,
          COUNTER_SUCTION,
          cross(center, facing.div(max(length(facing), 1e-6)))
            .mul(rollback)
            .negate(),
        );
        addTorque(world, upperPlate, COUNTER_SUCTION_AT, center.mul(rollback));
      });
      addTorque(
        world,
        arrival.underPlate,
        COUNTER_PULL,
        cross(center, facing.div(max(length(facing), 1e-6))).mul(sinking),
      );
      atomicAdd(
        world.counters.node.element(world.counterRow(arrival.underPlate).add(uint(COUNTER_TRENCH))),
        uint(sinking.mul(FORCE_SCALE)),
      );
    });
  });
}
