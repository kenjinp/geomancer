import { float, floor, If, max, min, pow, select } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  MARGIN_PUSH,
  SEA_LEVEL_CRUST,
  USUAL_EROSION,
  WEIGHT_PER_HEIGHT_SQUARED,
} from "../constants";
import {
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  closingRate,
  elevationOf,
  hasPush,
  isContinent,
  restPosition,
  unpackPush,
} from "../crust";
import type { World } from "../world";
import { FOLD_SHARE, foldAt } from "./folds";
import type { Parcel } from "./parcel";

/** What a parcel has around it, gathered once and used by several behaviours. */
/**
 * The most of a difference in height that each kind of exchange may pass to
 * one neighbour in a step. A parcel has six neighbours and all three kinds
 * move its surface, so together they must stay under a sixth: past that a
 * peak can give away more than it stands above its neighbours, the surface
 * overshoots and rings, and the clamps at zero turn the ringing into rock
 * from nowhere. Where a rate asks for more than this (fine grids, long
 * steps) it is slowed to it.
 */
const MOST_CARRIED = 0.06;
const MOST_SPREAD = 0.14;
/**
 * The height at which thick crust flows out sideways as readily as the
 * collapse rate says: about 5,500 m, a high plateau. It falls off steeply
 * below that (`FLOW_POWER`), so only the very highest ground spreads and
 * a range of 4 km keeps its shape.
 */
const FLOWS_FREELY = 0.85;
/**
 * How steeply that falls off below it. It has to be steep: flow that still
 * ran at 4 km would level the ridges and valleys of a range in a million
 * years and leave a featureless table.
 */
const FLOW_POWER = 24;
/** How deep waves stir the sea bed, as a height: about 130 m. */
const WAVE_BASE = 0.02;
/**
 * The slope lava comes to rest at, as metres up for each metre along.
 * Runny basalt, which is what a plume gives, flows a long way before it
 * sets and builds a shield of about 6 degrees. The stiff lava and ash
 * of a volcano over a sinking slab pile up where they land, at the
 * slope loose rock holds: about 30 degrees, a cone.
 */
export const SHIELD_SLOPE = Math.tan((6 * Math.PI) / 180);
export const CONE_SLOPE = Math.tan((30 * Math.PI) / 180);
/**
 * The share of what stands too steep that runs to one neighbour in a
 * step. Lava runs in days, so this is no rate: only as much as six
 * neighbours can take without the surface overshooting.
 */
const LAVA_RUNS = 0.1;

export type Surroundings = {
  /** How many neighbours are continent. */
  continents: Node;
  /** How many neighbours a river could reach this parcel across: land, or shelf already filled to the waves. */
  shores: Node;
  /** Continental crust flowing in from thicker crust next door, less what flows out to thinner. */
  spreading: Node;
  /** Sediment this parcel gains from its neighbours, less what it passes on. */
  silting: Node;
  /** Volcanic rock that runs onto this parcel as lava from higher neighbours, less what runs off it. */
  lava: Node;
  /** Call for each neighbour's records. */
  visit: (
    theirRest: Node,
    theirCrust: Node,
    theirTag: Node,
    theirClosing: Node,
    theirFlexure: Node,
    /** Where their crust lies among its folds (`world.fold`). */
    theirFoldLine: Node,
  ) => void;
};

/**
 * Surroundings: take stock of the crust on each side, and work out what
 * passes between this parcel and each neighbour.
 *
 * Everything that passes is worked out from the two parcels' own state in a
 * way that reads the same from either side, so what one loses the other
 * gains and nothing is made or lost:
 *
 * - Spreading. Thick continental crust flows towards thinner, as the cube
 *   of how far the thicker stands above sea level. Out to sea as well as
 *   inland: a high range on a coast spills crust onto the floor beside it.
 *   All continental crust also creeps, very slowly, towards the continent
 *   beside it. A rift does not draw it out: where plates part the crust
 *   breaks clean, and a margin gets its shelf from the sediment laid on
 *   it afterwards.
 *
 * All of these are set as distances covered in a time (see `constants.ts`),
 * not as shares per cell, so a range is as wide in km at one level of the
 * grid as at another.
 * - Sediment moves on downhill wherever the slope is steeper than it can
 *   rest at. In shallow water that is almost no slope at all, so what
 *   rivers bring to a coast is swept outward into a flat shelf, as wide as
 *   however much has arrived; at the shelf's edge it drops down the
 *   continental slope, which is the slope it rests at in deep water.
 * - Lava runs downhill the same way, off any slope steeper than it sets
 *   at (`SHIELD_SLOPE`, `CONE_SLOPE`).
 */
export function surveySurroundings(world: World, parcel: Parcel, closing: Node): Surroundings {
  const { years, erosionRate, shelfDrop } = world.uniforms;
  const continents = float(0).toVar();
  const shores = float(0).toVar();
  const spreading = float(0).toVar();

  const silting = float(0).toVar();
  const lava = float(0).toVar();
  const mine = parcel.seen;
  const onArc = (tag: Node) =>
    floor(tag.x).equal(CAUSE_UNDER_CONTINENT).or(floor(tag.x).equal(CAUSE_UNDER_SEA_FLOOR));
  const myLava = select(
    onArc(parcel.tag),
    world.lavaStep(CONE_SLOPE),
    world.lavaStep(SHIELD_SLOPE),
  ).toVar();
  const myPile = max(parcel.tag.w, 0).toVar();
  // Shares of a difference that pass between two neighbours this step. All
  // are rates per km turned into rates per cell, and capped so that six
  // neighbours together never move more than there is.
  // These are worked out here, once, and not where they are first used. An
  // expression first used inside a branch is only worked out if that branch
  // is taken, and a neighbour that takes another branch then reads nothing:
  // that once made a parcel give to all six neighbours and receive from one.
  const share = years.mul(world.sharePerSpread).toVar();
  const erosion = erosionRate.div(USUAL_EROSION).toVar();
  const carry = min(share.mul(erosion).mul(world.spreads.sediment), MOST_CARRIED).toVar();
  // Where this parcel lies among the folds of its pushed crust (`folds.ts`).
  const folding = parcel.continent.greaterThan(0.5).and(hasPush(parcel.tag)).toVar();
  const myFold = float(0).toVar();
  If(folding, () => {
    myFold.assign(foldAt(world, parcel.position, unpackPush(parcel.tag)));
  });
  return {
    continents,
    shores,
    spreading,
    silting,
    lava,
    visit(theirRest, theirCrust, theirTag, theirClosing, theirFlexure, theirFoldLine) {
      If(isContinent(theirCrust), () => {
        continents.addAssign(1);
      });
      const higher = max(max(theirCrust.x, parcel.continental).sub(SEA_LEVEL_CRUST), 0);
      // Creep only within a continent, or coasts would leak into the sea.
      const creep = select(
        isContinent(theirCrust).and(parcel.continent.greaterThan(0.5)),
        float(world.spreads.creep),
        float(0),
      );
      const ease = min(
        share.mul(
          creep.add(
            pow(higher.div(FLOWS_FREELY), FLOW_POWER).mul(
              world.spreads.collapse * FLOWS_FREELY ** 3,
            ),
          ),
        ),
        MOST_SPREAD,
      );
      // Folding. Crust stacked too high to stand does not flow out into
      // a level table: it buckles along lines across the push
      // (`folds.ts`). So the flow above does not even the two parcels
      // out; it settles them with the one nearer a fold line standing
      // higher, by `FOLD_SHARE` of how high the range stands. Only a
      // range near as high as the plates can hold up does this (by the
      // same measure the margin's shortening stops by, below): lower
      // ground has not been pressed hard enough to break, and lies
      // smooth. It is the same flow, to another resting shape, so
      // nothing is made and it is as steady as before.
      const fold = float(0).toVar();
      const buckles = float(0).toVar();
      If(
        folding
          .and(isContinent(theirCrust))
          .and(hasPush(theirTag))
          .and(theirRest.w.equal(parcel.plate)),
        () => {
          // Theirs is worked out once for all who ask, where it can be (`systems/foldLines.ts`).
          const theirFold = world.foldLinesKept
            ? theirFoldLine
            : foldAt(world, restPosition(theirRest), unpackPush(theirTag));
          const stands = max(
            theirCrust.x.add(parcel.continental).mul(0.5).sub(SEA_LEVEL_CRUST),
            0,
          ).toVar();
          const pressed = min(
            stands.mul(stands).mul(WEIGHT_PER_HEIGHT_SQUARED / MARGIN_PUSH),
            1,
          ).toVar();
          fold.assign(
            theirFold
              .sub(myFold)
              .mul(stands)
              .mul(pressed)
              .mul(FOLD_SHARE / 2),
          );
          // It buckles as fast as the push shortens it, whether or not
          // it stands high enough to flow of its own weight: a valley
          // between two folds is low, and would otherwise stop
          // deepening as soon as it began.
          buckles.assign(
            min(parcel.squeeze, theirCrust.y).mul(years).mul(world.shortenPerRate).mul(pressed),
          );
        },
      );
      spreading.addAssign(
        theirCrust.x
          .sub(parcel.continental)
          .sub(fold)
          .mul(min(ease.add(buckles), MOST_SPREAD)),
      );
      // Shortening. A continent riding over a sinking slab is pressed
      // against it, and takes up a share of the closing by shortening:
      // its crust is carried towards the trench, where the squeeze is
      // greatest, and stacks up there. What the margin gains the ground
      // behind it loses, so nothing is made: the range is paid for with
      // a thinner hinterland.
      const overSlab = floor(parcel.tag.x)
        .equal(CAUSE_UNDER_CONTINENT)
        .or(floor(theirTag.x).equal(CAUSE_UNDER_CONTINENT));
      const shortens = overSlab
        .and(isContinent(theirCrust))
        .and(parcel.continent.greaterThan(0.5))
        .and(theirRest.w.equal(parcel.plate));
      const carried = min(
        closing.add(closingRate(theirClosing)).mul(0.5).mul(years).mul(world.shortenPerRate),
        MOST_SPREAD,
      );
      // It goes from the less squeezed of the two to the more, and it is
      // the giver's crust that moves. A range pushes back with its own
      // weight, as its height squared, and when that matches the push
      // across the trench (`MARGIN_PUSH`) the shortening stops: the
      // range has reached the height the plates can hold up, some 4 to
      // 5 km, and what closing is left all goes down with the slab.
      const toMe = parcel.squeeze.greaterThan(theirCrust.y);
      const giver = select(toMe, theirCrust.x, parcel.continental);
      const taker = max(select(toMe, parcel.continental, theirCrust.x).sub(SEA_LEVEL_CRUST), 0);
      const held = max(
        float(1).sub(taker.mul(taker).mul(WEIGHT_PER_HEIGHT_SQUARED / MARGIN_PUSH)),
        0,
      );
      spreading.addAssign(
        select(
          shortens,
          parcel.squeeze.sub(theirCrust.y).mul(giver).mul(carried).mul(held),
          float(0),
        ),
      );

      const theirs = elevationOf(theirRest, theirCrust, theirTag, theirFlexure).toVar();
      const fall = mine.sub(theirs).toVar();
      // A river reaches the sea across land, and across a shelf it has
      // already filled. A volcanic island has no river to speak of.
      If(
        theirs
          .greaterThan(-WAVE_BASE)
          .and(isContinent(theirCrust).or(theirRest.z.greaterThan(theirTag.w))),
        () => {
          shores.addAssign(1);
        },
      );
      // Sediment: down any slope steeper than it rests at, and never more
      // than a sixth of what is there, so six neighbours cannot overdraw it.
      // Rivers carry it across land on a gentle slope. In water shallower
      // than the waves reach it is swept on until it finds deeper water,
      // which is what keeps a shelf flat and ends it at a sharp edge. Below
      // that it rests on the continental slope.
      const top = max(mine, theirs);
      const rests = select(
        top.greaterThan(0),
        shelfDrop.mul(0.03),
        select(top.greaterThan(-WAVE_BASE), float(world.sweptStep), shelfDrop),
      );
      silting.subAssign(min(max(fall.sub(rests), 0).mul(carry), parcel.sediment.div(6)));
      silting.addAssign(
        min(max(fall.negate().sub(rests), 0).mul(carry), max(theirRest.z, 0).div(6)),
      );
      // Lava: a volcano's rock runs down any slope steeper than it sets
      // at, the slope of whichever of the two it runs from. So a pile fed
      // at its top spreads into a shield, and is never a tower.
      const theirLava = select(
        onArc(theirTag),
        world.lavaStep(CONE_SLOPE),
        world.lavaStep(SHIELD_SLOPE),
      );
      lava.subAssign(min(max(fall.sub(myLava), 0).mul(LAVA_RUNS), myPile.div(6)));
      lava.addAssign(
        min(max(fall.negate().sub(theirLava), 0).mul(LAVA_RUNS), max(theirTag.w, 0).div(6)),
      );
    },
  };
}
