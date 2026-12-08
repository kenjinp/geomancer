import { max, min } from "three/tsl";
import { OCEAN_CRUST, SEDIMENT_PER_CRUST } from "../constants";
import type { World } from "../world";
import type { Parcel } from "./parcel";

/** Sediment deeper in a pile than this turns to rock: a height of 0.15, a pile about 2 km thick. */
const BURIAL = 0.15;
/** How long that takes, in million years. */
const HARDENING_MYR = 50;

/**
 * Burial: the bottom of a thick pile of sediment turns to rock.
 *
 * Sediment buried under a couple of km of more sediment is pressed and
 * cooked into rock, and from then on it is crust. This is how a continent
 * grows at a quiet coast: rivers pile sediment on its margin, the pile's
 * base hardens, and the margin thickens under the shelf until it stands as
 * coastal plain. Without it everything rivers carry off the land would lie
 * on the sea bed for ever, since only what reaches a trench comes back any
 * other way (`arcs.ts`).
 *
 * Nothing is made or lost: what leaves the sediment joins the crust, as
 * the same weight of rock (which adds less height as crust than it did as
 * a loose pile: `SEDIMENT_PER_CRUST`).
 */
export function burySediment(world: World, parcel: Parcel) {
  const { years } = world.uniforms;
  // Only on crust thicker than plain sea floor: a pile on the open sea
  // floor is turned to crust all at once when it has filled the sea
  // (`seaFloor.ts`), since the crust under it is not kept as a thickness.
  const hardened = max(parcel.sediment.sub(BURIAL), 0)
    .mul(min(years.div(HARDENING_MYR), 1))
    .mul(parcel.continental.greaterThan(OCEAN_CRUST).select(1, 0))
    .toVar();
  parcel.sediment.subAssign(hardened);
  parcel.continental.addAssign(hardened.div(SEDIMENT_PER_CRUST));
}
