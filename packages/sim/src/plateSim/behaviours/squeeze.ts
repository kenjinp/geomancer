import { If, clamp, exp, float, floor, max, select, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  CAUSE_SINKING,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  isContinent,
  settledTag,
} from "../crust";
import type { World } from "../world";
import type { Parcel } from "./parcel";

/**
 * Squeeze: pressure from a plate boundary travels into the plate and fades.
 *
 * Subduction and docking mark the parcels on a boundary as squeezed. Here
 * that passes from parcel to parcel within a plate, losing a little each
 * cell: far through continent, only a short way through sea floor. What
 * caused it and which way it came from travel with it. Once nothing feeds
 * it, squeeze relaxes in about ten million years.
 *
 * The same travelling and fading marks the bend of a plate at its trench:
 * sea floor about to go under is marked as sinking, and the mark fades out
 * across the floor behind it (see `trenchBend` in `crust.ts`).
 */
export function surveySqueeze(world: World, parcel: Parcel) {
  const { landCarry, years } = world.uniforms;
  const incoming = float(0).toVar();
  const incomingTag = vec4(0).toVar();
  return {
    /** Call for each neighbour. */
    visit(theirRest: Node, theirCrust: Node, theirTag: Node) {
      // Sea floor beside another plate's edge that is riding over sea
      // floor is next to go under: it is at the trench.
      const theirCause = floor(theirTag.x);
      If(
        theirRest.w
          .notEqual(parcel.plate)
          .and(theirTag.x.fract().greaterThan(0.25))
          .and(theirCause.equal(CAUSE_UNDER_CONTINENT).or(theirCause.equal(CAUSE_UNDER_SEA_FLOOR)))
          .and(parcel.continent.lessThan(0.5))
          .and(parcel.tag.x.fract().lessThan(0.25)),
        () => {
          incoming.assign(1);
          incomingTag.assign(vec4(CAUSE_SINKING, 0, 0, 0));
        },
      );
      If(theirRest.w.equal(parcel.plate), () => {
        const bothLand = parcel.continent.greaterThan(0.5).and(isContinent(theirCrust));
        // Squeeze from sea floor sinking under a continent reaches a third
        // as far inland as squeeze from a collision: an Andes is a narrow
        // range, a Tibet a broad one.
        const overSlab = theirCause
          .equal(CAUSE_UNDER_CONTINENT)
          .or(theirCause.equal(CAUSE_UNDER_SEA_FLOOR));
        const throughLand = select(overSlab, landCarry.mul(landCarry).mul(landCarry), landCarry);
        // The bend of a sinking plate is in its sea floor only.
        const bend = theirCause.equal(CAUSE_SINKING);
        const carried = theirCrust.y
          .mul(select(bothLand, throughLand, world.seaCarry))
          .mul(select(bend.and(parcel.continent.greaterThan(0.5)), float(0), float(1)));
        If(carried.greaterThan(incoming), () => {
          incoming.assign(carried);
          incomingTag.assign(settledTag(theirTag));
        });
      });
    },
    /** After the last neighbour: settle the parcel's squeeze and tag. */
    settle() {
      const lingering = parcel.squeeze.mul(exp(years.div(-10))).toVar();
      // Squeeze that arrived from next door brings its cause along with it,
      // unless this parcel is itself on the overlap.
      If(incoming.greaterThan(lingering).and(parcel.tag.x.fract().lessThan(0.25)), () => {
        parcel.tag.assign(vec4(incomingTag.xyz, parcel.tag.w));
      });
      parcel.squeeze.assign(clamp(max(lingering, incoming), 0, 1));
      If(parcel.squeeze.lessThan(0.03), () => {
        parcel.tag.x.assign(0);
      });
    },
  };
}
