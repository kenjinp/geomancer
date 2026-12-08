import { hexLocateUV, octEncode } from "@geomancer/hex/tsl";
import { If, dot, float, int, max, select, uint, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { LAND_METRES, PLANET_RADIUS_KM } from "../constants";
import { elevationOf, isContinent, kindFrom } from "../crust";
import type { World } from "../world";

/** What the simulation holds at one point on the sphere, ready for colouring. */
export type Sample = {
  direction: Node;
  /** Elevation, heat and age: blended between nearby cells when jitter is on. */
  elevation: Node;
  heat: Node;
  age: Node;
  /**
   * Which way the ground rises here and how steeply (metres up for each
   * metre along), from the heights of the cells around: for shading relief.
   */
  slope: Node;
  /** The cell the point belongs to. Never blended. */
  slot: Node;
  plate: Node;
  land: Node;
  /** That cell's kind (0 sea floor, 1 continent, 2 volcanic island) and squeeze. */
  kind: Node;
  squeeze: Node;
  /** The two nearest jittered cells: used to find plate boundaries. */
  nearest: { slot: Node; weight: Node; site: Node };
  second: { slot: Node; weight: Node; site: Node };
};

/**
 * A view with a key: the colour, and which entry of the key it stands for
 * (an integer; what it counts is up to the view).
 */
export type Keyed = { color: Node; category: Node };

/**
 * Look the simulation up at a direction.
 *
 * With jitter on, cells are drawn around centres nudged by their hash and
 * the smooth quantities are blended between them, so the hex lattice does
 * not show (see `hexJitter.ts`). With it off, the true cell is used as is.
 */
export function sampleWorld(world: World, direction: Node): Sample {
  const { jitter } = world.uniforms;
  const crustRead = world.crust.read[0];
  const restRead = world.rest.read[0];
  const tagRead = world.tag.read[0];
  const faultRead = world.fault.read;
  // (elevation, heat, age) of a cell, from its column.
  const smooth = (cellSlot: Node) => {
    const crust = crustRead.element(cellSlot).toVar();
    return vec3(
      elevationOf(
        restRead.element(cellSlot),
        crust,
        tagRead.element(cellSlot),
        faultRead.element(cellSlot).z,
      ),
      crust.z,
      crust.w,
    );
  };
  const nearest = { slot: uint(0).toVar(), weight: float(-1).toVar(), site: vec3(0).toVar() };
  const second = { slot: uint(0).toVar(), weight: float(-1).toVar(), site: vec3(0).toVar() };
  const total = float(1e-20).toVar();
  const blended = vec3(0).toVar();
  // For the slope: the plane that best fits the heights of the cells
  // around, each counted alike so that it does not tilt as the nearest
  // changes. Sums of height, place, their product and place squared.
  const heights = float(0).toVar();
  const places = vec3(0).toVar();
  const products = vec3(0).toVar();
  const spreadOut = float(0).toVar();
  let count = 0;
  for (const candidate of world.jitterNodes.jitteredCells(direction)) {
    If(candidate.weight.greaterThan(nearest.weight), () => {
      second.weight.assign(nearest.weight);
      second.slot.assign(nearest.slot);
      second.site.assign(nearest.site);
      nearest.weight.assign(candidate.weight);
      nearest.slot.assign(candidate.slot);
      nearest.site.assign(candidate.site);
    }).ElseIf(candidate.weight.greaterThan(second.weight), () => {
      second.weight.assign(candidate.weight);
      second.slot.assign(candidate.slot);
      second.site.assign(candidate.site);
    });
    total.addAssign(candidate.weight);
    const theirs = smooth(candidate.slot).toVar();
    blended.addAssign(theirs.mul(candidate.weight));
    const metres = theirs.x.mul(LAND_METRES);
    heights.addAssign(metres);
    places.addAssign(candidate.site);
    products.addAssign(candidate.site.mul(metres));
    spreadOut.addAssign(dot(candidate.site, candidate.site));
    count++;
  }
  const middle = places.div(count).toVar();
  // Around a point the places lie on the ground, two ways, so each way has half their spread.
  const spread = max(spreadOut.div(count).sub(dot(middle, middle)).div(2), 1e-12);
  const slope = products
    .div(count)
    .sub(middle.mul(heights.div(count)))
    .div(spread)
    .div(PLANET_RADIUS_KM * 1000)
    .toVar();
  blended.divAssign(total);

  const trueSlot = world.slotOfCell(hexLocateUV(octEncode(direction), int(world.level))).toVar();
  const slot = select(jitter.greaterThan(0.5), nearest.slot, trueSlot).toVar();
  const own = smooth(slot).toVar();
  const shown = select(jitter.greaterThan(0.5), blended, own).toVar();
  const ownCrust = crustRead.element(slot).toVar();
  return {
    direction,
    elevation: shown.x,
    heat: shown.y,
    age: shown.z,
    slope,
    slot,
    plate: restRead.element(slot).w.toVar(),
    // Land is where the cell itself stands above the sea, so that coasts
    // follow cells and do not smear.
    land: own.x.greaterThan(0),
    kind: kindFrom(isContinent(ownCrust), own.x),
    squeeze: ownCrust.y,
    nearest,
    second,
  };
}
