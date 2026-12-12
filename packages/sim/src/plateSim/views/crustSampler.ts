import { dot, float, max, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { LAND_METRES, PLANET_RADIUS_KM } from "../constants";
import { elevationOf, one } from "../crust";
import type { CrustSample } from "../types";
import type { ViewState as World } from "./state";
import { detailAt } from "./detail";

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
  for (const cell of world.jitterNodes.surfaceCells(direction)) {
    const crust = world.crust.read[0].element(cell.slot).toVar();
    const elevation = elevationOf(
      world.rest.read[0].element(cell.slot),
      crust,
      world.tag.read[0].element(cell.slot),
      world.fault.read.element(cell.slot).z,
    ).toVar();
    sum.addAssign(
      vec4(elevation, one(elevation.greaterThan(0)), crust.y, crust.w).mul(cell.spread),
    );
    total.addAssign(cell.spread);
  }
  const blended = sum.div(total).toVar();
  return {
    elevation: blended.x,
    land: blended.y,
    squeeze: blended.z,
    age: blended.w,
  };
}

/**
 * Halvings of size below a cell that the ground is roughened by: the same
 * law of roughness as the map's (`detailAt`), carried down to what a
 * person standing on it sees (a cell over two to the twelfth is metres).
 */
const GROUND_OCTAVES = 12;

/**
 * How high the ground stands above the sea at a direction, in metres, with
 * the sea itself flat at 0: the surface the map draws, as a shape to fly
 * over and stand on. No screen is needed, so it can be worked out anywhere.
 */
export function groundMetres(world: World, direction: Node): Node {
  const cells = world.jitterNodes.surfaceCells(direction);
  const total = float(1e-20).toVar();
  // The plane that best fits the heights around, as in `sampleWorld`.
  const heights = float(0).toVar();
  const datum = float(0).toVar();
  const places = vec3(0).toVar();
  const products = vec3(0).toVar();
  const spreadOut = float(0).toVar();
  cells.forEach((cell, index) => {
    const metres = elevationOf(
      world.rest.read[0].element(cell.slot),
      world.crust.read[0].element(cell.slot),
      world.tag.read[0].element(cell.slot),
      world.fault.read.element(cell.slot).z,
    )
      .mul(LAND_METRES)
      .toVar();
    if (index === 0) datum.assign(metres);
    const above = metres.sub(datum).toVar();
    const place = cell.site.sub(direction).toVar();
    total.addAssign(cell.spread);
    heights.addAssign(above.mul(cell.spread));
    places.addAssign(place.mul(cell.spread));
    products.addAssign(place.mul(above).mul(cell.spread));
    spreadOut.addAssign(dot(place, place).mul(cell.spread));
  });
  const middle = places.div(total).toVar();
  const spread = max(spreadOut.div(total).sub(dot(middle, middle)).div(2), 1e-12);
  const slope = products
    .div(total)
    .sub(middle.mul(heights.div(total)))
    .div(spread)
    .div(PLANET_RADIUS_KM * 1000);
  const fine = detailAt(world, direction, slope, GROUND_OCTAVES).mul(LAND_METRES);
  return max(heights.div(total).add(datum).add(fine), 0);
}
