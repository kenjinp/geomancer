import { Fn, If, dot, instanceIndex, mx_noise_float, vec4 } from "three/tsl";
import { restPosition } from "../crust";
import type { World } from "../world";

/**
 * Split a plate in two: every parcel of plate `splitFrom` on one side of a
 * plane through the planet's centre is handed to plate `splitTo`.
 *
 * The plane is given in rest positions, and wobbles so that the rift is not
 * a ruled line (less where it has to keep clear of a continent). Run once when the plates decide to rift (see `plates/rift.ts`).
 */
export function createSplitPlate(world: World) {
  const { splitFrom, splitTo, splitNormal, splitOffset, splitWobble } = world.uniforms;
  const rest = world.rest.write[0];
  return Fn(() => {
    const parcel = rest.element(instanceIndex).toVar();
    If(parcel.w.equal(splitFrom), () => {
      const position = restPosition(parcel).toVar();
      // Broad bends, then kinks, then a ragged edge.
      const wobble = mx_noise_float(position.mul(3))
        .mul(0.22)
        .add(mx_noise_float(position.mul(11)).mul(0.07))
        .add(mx_noise_float(position.mul(37)).mul(0.02))
        .mul(splitWobble);
      If(dot(position, splitNormal).add(wobble).greaterThan(splitOffset), () => {
        rest.element(instanceIndex).assign(vec4(parcel.xyz, splitTo));
      });
    });
  })()
    .compute(world.slotCount)
    .setName(`plateSimSplit${world.level}`);
}
