import { float, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { elevationOf, one } from "../crust";
import type { CrustSample } from "../types";
import type { World } from "../world";

/**
 * Read the crust at any direction as smooth quantities, for building things
 * on top of the simulation (terrain, for one).
 *
 * Height is worked out from each cell's column and only then blended between
 * the jittered cells around the point, so "how much of this is land" and
 * "how squeezed is it" vary smoothly from one cell to the next and the hex
 * lattice does not show. Call inside a `Fn`, from any shader stage.
 */
export function sampleCrust(world: World, direction: Node): CrustSample {
  const total = float(1e-20).toVar();
  // (elevation, land, squeeze, age)
  const sum = vec4(0).toVar();
  for (const cell of world.jitterNodes.jitteredCells(direction)) {
    const crust = world.crust.read[0].element(cell.slot).toVar();
    const elevation = elevationOf(
      world.rest.read[0].element(cell.slot),
      crust,
      world.tag.read[0].element(cell.slot),
      world.fault.read.element(cell.slot).z,
    ).toVar();
    sum.addAssign(
      vec4(elevation, one(elevation.greaterThan(0)), crust.y, crust.w).mul(cell.weight),
    );
    total.addAssign(cell.weight);
  }
  const blended = sum.div(total).toVar();
  return {
    elevation: blended.x,
    land: blended.y,
    squeeze: blended.z,
    age: blended.w,
  };
}
