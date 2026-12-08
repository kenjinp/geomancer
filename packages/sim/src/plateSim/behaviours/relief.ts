import { mx_noise_float } from "three/tsl";
import type { Node } from "three/webgpu";
import type { World } from "../world";
import type { Parcel } from "./parcel";

/**
 * Grain: rock is not uniform. Plain noise, the same in every direction,
 * looked up at the parcel's rest position so that it belongs to the crust
 * and travels with the plate. It decides only where a volcano breaks
 * through (`volcanism.ts`); the shape of the land is left to the rivers.
 */
export function crustGrain(world: World, parcel: Parcel): Node {
  return mx_noise_float(parcel.position.mul(world.grainFrequency)).toVar();
}
