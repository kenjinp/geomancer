import { exp, float } from "three/tsl";
import type { Node } from "three/webgpu";
import { HEAT_FADE_YEARS } from "../constants";
import { elevationFrom, elevationOf, isContinent, one, restPosition, trenchBend } from "../crust";
import type { World } from "../world";

/** One cell's parcel of crust, unpacked into variables the ageing behaviours change. */
export type Parcel = {
  /** Where it sits on its plate, and which plate (number + 1). Not changed by ageing. */
  position: Node;
  plate: Node;
  packedPosition: Node;
  /** The column: continental crust, sediment and volcanic rock, as the height each adds. */
  continental: Node;
  sediment: Node;
  volcanism: Node;
  /** Million years since the plate underneath formed. */
  age: Node;
  /** Height above sea level as the column stands now (sea level is 0). */
  elevation: () => Node;
  /** How far the plate is bent up or down where it lies (`systems/flex.ts`). */
  flex: Node;
  /**
   * Its height as its neighbours see it this step: from the record as it
   * was read, before it aged. What passes between two parcels is worked
   * out from this, so that both work out the same amount.
   */
  seen: Node;
  /** 1 if it was continent when the pass began. */
  continent: Node;
  /** How hard it is being squeezed, 0..1. */
  squeeze: Node;
  /** 1 when new or freshly built on, fading to 0. */
  heat: Node;
  /** (cause of the squeeze, direction it came from). */
  tag: Node;
};

/** Read a parcel from the in-between state, one step older and a little cooler. `flex` is how far the plate is bent where it lies. */
export function readParcel(world: World, slot: Node, flex: Node | number = 0): Parcel {
  const { years } = world.uniforms;
  const rest = world.rest.read[1].element(slot).toVar();
  const crust = world.crust.read[1].element(slot).toVar();
  const tag = world.tag.read[1].element(slot).toVar();
  const continental = crust.x.toVar();
  const sediment = rest.z.toVar();
  const volcanism = tag.w.toVar();
  const age = crust.w.add(years).toVar();
  const squeeze = crust.y.toVar();
  return {
    position: restPosition(rest).toVar(),
    plate: rest.w.toVar(),
    packedPosition: rest.xy,
    continental,
    sediment,
    volcanism,
    age,
    elevation: () =>
      elevationFrom(continental, age, sediment, volcanism, trenchBend(tag.x, squeeze)).add(flex),
    flex: float(0).add(flex),
    seen: elevationOf(rest, crust, tag, flex).toVar(),
    continent: one(isContinent(crust)).toVar(),
    squeeze,
    heat: crust.z.mul(exp(years.div(-HEAT_FADE_YEARS))).toVar(),
    tag,
  };
}
