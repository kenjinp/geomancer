import { If, cross, dot, float, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  elevationOf,
  isContinent,
  one,
  restPosition,
  settledTag,
  trenchBend,
  turn,
  closingShare,
} from "../crust";
import type { World } from "../world";

/** A pile of volcanic rock thicker than this, as a height (about 3 km), does not go down a trench. */
const TOO_THICK_TO_SINK = 0.35;

/**
 * Plates count as sliding past each other, not closing, when less than this
 * share of their speed against each other is head-on: more than 60 degrees
 * off (`systems/faults.ts`).
 */
export const MOSTLY_SLIDING = 0.5;

/** A parcel in or beside the cell: where it is now, whose it is, whether it is too light to sink (`land`), whether it is continent. */
export type Seen = { at: Node; plate: Node; land: Node; continent: Node };

/** What a cell found when it looked for the crust that has arrived in it. */
export type Arrival = {
  /** 1 if some parcel is within reach of the cell's centre. */
  found: Node;
  /** The parcel that stays: its rest record, crust, tag and present position. */
  rest: Node;
  crust: Node;
  tag: Node;
  at: Node;
  /** 1 if it stands above sea level. */
  land: Node;
  /** 1 if a parcel of another plate was also within reach, and lost. */
  under: Node;
  underCrust: Node;
  underPlate: Node;
  underLand: Node;
  /** The sediment and volcanic rock on the parcel that lost. */
  underSediment: Node;
  underVolcanic: Node;
  /** 1 if any parcel in sight belongs to a plate other than the cell's last owner. */
  strangers: Node;
  /** The nearest parcel of all, within reach or not. */
  nearestGap: Node;
  nearestCrust: Node;
  /** The sediment and the volcanic rock on it. */
  nearestCover: Node;
  /** Its tag: what is squeezing it and from where. Squeeze copied without it would spread as if nothing caused it. */
  nearestTag: Node;
  /** How head-on the plates are closing here: 1 to -1 (`systems/faults.ts`). */
  headOn: Node;
  /** Every parcel looked at, for working out which way a boundary faces. */
  seen: Seen[];
};

/**
 * Arrivals: which crust is in this cell now?
 *
 * The cell looks at the parcel it held and the ones its neighbours held,
 * turns each one's rest position by its plate's rotation to find where it is
 * now, and keeps the nearest one within reach. If parcels of two plates are
 * within reach the plates overlap here: the more buoyant stays on top and the
 * other is recorded as going under. Where both are continent neither can go
 * under: the plate that already held the cell keeps it, so one continent
 * never cuts into another.
 */
export function findArrivals(
  world: World,
  slot: Node,
  cell: Node,
  center: Node,
  home: Node,
): Arrival {
  const found = float(0).toVar();
  const bestRest = vec4(0).toVar();
  const bestCrust = vec4(0).toVar();
  const bestTag = vec4(0).toVar();
  const bestAt = vec3(0).toVar();
  const bestGap = float(1e9).toVar();
  const bestLift = float(0).toVar();
  const bestLand = float(0).toVar();
  const under = float(0).toVar();
  const underLand = float(0).toVar();
  const underSediment = float(0).toVar();
  const underVolcanic = float(0).toVar();
  const bestSediment = float(0).toVar();
  const bestVolcanic = float(0).toVar();
  const underCrust = vec4(0).toVar();
  const underPlate = float(0).toVar();
  const strangers = float(0).toVar();
  const nearestGap = float(1e9).toVar();
  const nearestCrust = vec4(0).toVar();
  const nearestCover = vec2(0).toVar();
  const nearestTag = vec4(0).toVar();
  const seen: Seen[] = [];

  // Where plates close, one goes under the other. Where they slide past or
  // part, neither does. Without this the ragged edge of a sliding boundary
  // works as a string of small trenches and ridges, swallowing old floor
  // and making new along a fault where nothing should be made or lost.
  const headOn = closingShare(world.fault.node.element(slot).x).toVar();
  const slides = headOn.lessThan(MOSTLY_SLIDING).toVar();

  // What each of the seven cells held is noted for later (which way a
  // boundary faces, what is docking against what). The notes are declared
  // here, at the top: a neighbour is looked at inside a branch, and a
  // variable first declared inside a branch is not seen outside it.
  for (let k = 0; k < 7; k++) {
    seen.push({
      at: vec3(0).toVar(),
      plate: float(0).toVar(),
      land: float(0).toVar(),
      continent: float(0).toVar(),
    });
  }
  const consider = (theirSlot: Node, which: number) => {
    const rest = world.rest.read[0].element(theirSlot).toVar();
    const note = seen[which];
    const seenAt = note.at;
    const seenPlate = note.plate;
    const seenLand = note.land;
    const seenContinent = note.continent;
    If(rest.w.greaterThan(0.5), () => {
      const crust = world.crust.read[0].element(theirSlot).toVar();
      const tag = world.tag.read[0].element(theirSlot).toVar();
      const at = turn(world.plateRotation(rest.w), restPosition(rest)).toVar();
      // Land, for the purposes of who can go under whom: continent,
      // drowned or dry; anything that stands above the sea (or would, were
      // it not being bent down into a trench); and any pile of volcanic
      // rock some 3 km thick, an island arc or an ocean plateau. All are
      // too thick and light to sink.
      const land = one(
        isContinent(crust)
          .or(elevationOf(rest, crust, tag).add(trenchBend(tag.x, crust.y)).greaterThan(0))
          .or(tag.w.greaterThan(TOO_THICK_TO_SINK)),
      ).toVar();
      seenAt.assign(at);
      seenPlate.assign(rest.w);
      seenLand.assign(land);
      seenContinent.assign(one(isContinent(crust)));
      const offset = at.sub(center).toVar();
      const gap = dot(offset, offset).toVar();
      If(rest.w.notEqual(home), () => {
        strangers.assign(1);
      });
      // For patching a hole: the nearest parcel, but one still on its way
      // here before one that has already gone past. A hole just behind a
      // plate's trailing edge is then filled with what is arriving, not
      // with a second copy of what has left.
      const gonePast = dot(offset, cross(world.plateSpin(rest.w), center)).greaterThan(0);
      const patchGap = gap.add(one(gonePast).mul(world.reach * world.reach * 4)).toVar();
      If(patchGap.lessThan(nearestGap), () => {
        nearestGap.assign(patchGap);
        nearestCrust.assign(crust);
        nearestCover.assign(vec2(rest.z, tag.w));
        nearestTag.assign(settledTag(tag));
      });
      If(gap.lessThan(world.reach * world.reach), () => {
        // What stays is what floats highest. Continent always rides over
        // sea floor. Continent cannot ride over continent, so where two
        // meet the one already holding the cell keeps it, and the boundary
        // stays where it is while the incoming crust piles up against it.
        // Wherever the plates are sliding past each other or parting, not
        // closing (`slides`), the holder keeps its cell whatever it is.
        // Between two sea floors the plate with the younger floor rides
        // over the one with the older, which is colder and denser. That
        // is decided for a whole plate at a time (`plates/buoyancy.ts`):
        // decided cell by cell, the two would interleave and shred each
        // other.
        const continent = land.greaterThan(0.5);
        const lift = one(continent)
          .mul(4194304)
          .add(one(continent.and(rest.w.equal(home))).mul(2097152))
          .add(one(slides.and(rest.w.equal(home))).mul(8388608))
          .add(world.plateRank(rest.w))
          .toVar();
        const take = () => {
          found.assign(1);
          bestRest.assign(rest);
          bestCrust.assign(crust);
          bestTag.assign(settledTag(tag));
          bestAt.assign(at);
          bestGap.assign(gap);
          bestLift.assign(lift);
          bestLand.assign(land);
          bestSediment.assign(rest.z);
          bestVolcanic.assign(tag.w);
        };
        const sink = (
          crustDown: Node,
          plateDown: Node,
          landDown: Node,
          sedimentDown: Node,
          volcanicDown: Node,
        ) => {
          under.assign(1);
          underCrust.assign(crustDown);
          underPlate.assign(plateDown);
          underLand.assign(landDown);
          underSediment.assign(sedimentDown);
          underVolcanic.assign(volcanicDown);
        };
        If(found.lessThan(0.5), take)
          .ElseIf(rest.w.equal(bestRest.w), () => {
            // Same plate: simply the nearer parcel.
            If(gap.lessThan(bestGap), take);
          })
          .ElseIf(lift.greaterThan(bestLift), () => {
            sink(bestCrust, bestRest.w, bestLand, bestSediment, bestVolcanic);
            take();
          })
          .Else(() => {
            sink(crust, rest.w, land, rest.z, tag.w);
          });
      });
    });
  };

  consider(slot, 0);
  world.forEachNeighbour(cell, (theirSlot, k) => consider(theirSlot, k + 1));

  return {
    found,
    rest: bestRest,
    crust: bestCrust,
    tag: bestTag,
    at: bestAt,
    land: bestLand,
    under,
    underCrust,
    underPlate,
    underLand,
    underSediment,
    underVolcanic,
    strangers,
    nearestGap,
    nearestCrust,
    nearestCover,
    nearestTag,
    headOn,
    seen,
  };
}

/**
 * Which way a boundary faces at a cell: from the parcels of one plate
 * towards the parcels of another. Not normalised.
 */
export function facingFrom(seen: Seen[], center: Node, toPlate: Node, fromPlate: Node): Node {
  const facing = vec3(0).toVar();
  for (const parcel of seen) {
    const side = one(parcel.plate.equal(toPlate)).sub(
      one(parcel.plate.equal(toPlate).not().and(parcel.plate.equal(fromPlate))),
    );
    facing.addAssign(parcel.at.sub(center).mul(side));
  }
  return facing;
}
