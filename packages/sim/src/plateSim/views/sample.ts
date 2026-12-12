import { hexLocateUV, octEncode } from "@geomancer/hex/tsl";
import {
  If,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  int,
  length,
  max,
  min,
  select,
  smoothstep,
  uint,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { LAND_METRES, PLANET_RADIUS_KM } from "../constants";
import { elevationOf, isContinent, kindFrom } from "../crust";
import type { GroundSurface } from "../types";
import type { SurfaceCell } from "../hexJitter";
import type { ViewState as World } from "./state";
import { detailAt, wanderAt } from "./detail";

/** What the simulation holds at one point on the sphere, ready for colouring. */
export type Sample = {
  direction: Node;
  /** The twelve cells about the point (`hexJitter.ts`), the nearest six first, for views to share. */
  cells: SurfaceCell[];
  /**
   * The same place nudged by a fraction of a cell (`wanderAt`): what is
   * drawn a cell at a time is looked up here, so that its borders wander
   * instead of following the cells' edges.
   */
  wandered: Node;
  /**
   * Elevation, heat and age: blended between nearby cells when jitter is
   * on, the elevation with the relief finer than a cell on top (`detail.ts`).
   */
  elevation: Node;
  heat: Node;
  age: Node;
  /**
   * Which way the ground rises here and how steeply (metres up for each
   * metre along), from the heights of the cells around: for shading relief.
   */
  slope: Node;
  /**
   * The cell whose rock, plate and records are drawn here: the one
   * nearest the wandered place. Never blended.
   */
  slot: Node;
  /** The cell the point truly belongs to: the one a click here picks. */
  picked: Node;
  plate: Node;
  /**
   * Whether the ground here stands above the sea: by the blended height
   * when jitter is on, so that coasts are curves that pass between cells,
   * and by the cell's own height otherwise.
   */
  land: Node;
  /** That cell's kind (0 sea floor, 1 continent, 2 volcanic island) and squeeze. */
  kind: Node;
  squeeze: Node;
  /** The two jittered cells nearest the wandered place: used to find plate boundaries. */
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
 * the smooth quantities are blended between them into one continuous
 * surface, which is also what decides where the coast runs, so the hex
 * lattice does not show (see `hexJitter.ts`). The cell a point belongs to
 * (`slot`) is still one cell. With jitter off, the true cell is used as is.
 */
export function sampleWorld(world: World, direction: Node, ground?: GroundSurface): Sample {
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
  // around, each counted by its nearness (as in the blend), so that the
  // slope does not jump where the six cells looked at change, which
  // showed as a toothed shadow along every steep edge. Sums of height,
  // place, their product and place squared.
  const heights = float(0).toVar();
  const datum = float(0).toVar();
  const places = vec3(0).toVar();
  const products = vec3(0).toVar();
  const spreadOut = float(0).toVar();
  const wandered = select(jitter.greaterThan(0.5), wanderAt(world, direction), direction).toVar();
  const picked = { slot: uint(0).toVar(), weight: float(-1).toVar() };
  const cells = world.jitterNodes.surfaceCells(direction);
  cells.forEach((candidate, index) => {
    // Only the first six can be nearest the point itself.
    if (index < 6) {
      If(candidate.weight.greaterThan(picked.weight), () => {
        picked.weight.assign(candidate.weight);
        picked.slot.assign(candidate.slot);
      });
    }
    // Nearness to the wandered place, as `weight` is to the point.
    const away = candidate.site.sub(wandered).toVar();
    const weight = exp(dot(away, away).mul(-4 / (world.cellAngle * world.cellAngle)))
      .mul(select(candidate.spread.greaterThan(0), float(1), float(0)))
      .toVar();
    If(weight.greaterThan(nearest.weight), () => {
      second.weight.assign(nearest.weight);
      second.slot.assign(nearest.slot);
      second.site.assign(nearest.site);
      nearest.weight.assign(weight);
      nearest.slot.assign(candidate.slot);
      nearest.site.assign(candidate.site);
    }).ElseIf(weight.greaterThan(second.weight), () => {
      second.weight.assign(weight);
      second.slot.assign(candidate.slot);
      second.site.assign(candidate.site);
    });
    total.addAssign(candidate.spread);
    const theirs = smooth(candidate.slot).toVar();
    blended.addAssign(theirs.mul(candidate.spread));
    // Places are taken from the point and heights from the first cell's:
    // as they stand, both are large numbers that differ by little, and
    // the sums below lose that little to rounding, which showed as grain
    // on gentle ground.
    if (index === 0) datum.assign(theirs.x.mul(LAND_METRES));
    const metres = theirs.x.mul(LAND_METRES).sub(datum);
    const place = candidate.site.sub(direction).toVar();
    heights.addAssign(metres.mul(candidate.spread));
    places.addAssign(place.mul(candidate.spread));
    products.addAssign(place.mul(metres).mul(candidate.spread));
    spreadOut.addAssign(dot(place, place).mul(candidate.spread));
  });
  const middle = places.div(total).toVar();
  // Around a point the places lie on the ground, two ways, so each way has half their spread.
  const spread = max(spreadOut.div(total).sub(dot(middle, middle)).div(2), 1e-12);
  const slope = products
    .div(total)
    .sub(middle.mul(heights.div(total)))
    .div(spread)
    .div(PLANET_RADIUS_KM * 1000)
    .toVar();
  blended.divAssign(total);

  const trueSlot = world.slotOfCell(hexLocateUV(octEncode(direction), int(world.level))).toVar();
  const slot = select(jitter.greaterThan(0.5), nearest.slot, trueSlot).toVar();
  const own = smooth(slot).toVar();
  // Relief finer than a cell: the roughness of any slope.
  const fine = detailAt(world, direction, slope).toVar();
  // Its own slope, for shading, from how it changes from one pixel to the
  // next: only once a pixel is small enough to show it, or it would
  // shade as speckle.
  const right = dFdx(direction).toVar();
  const up = dFdy(direction).toVar();
  const metres = fine.mul(LAND_METRES).toVar();
  const byRight = dFdx(metres).toVar();
  const byUp = dFdy(metres).toVar();
  const rr = dot(right, right);
  const uu = dot(up, up);
  const ru = dot(right, up);
  const fineSlope = right
    .mul(byRight.mul(uu).sub(byUp.mul(ru)))
    .add(up.mul(byUp.mul(rr).sub(byRight.mul(ru))))
    .div(max(rr.mul(uu).sub(ru.mul(ru)), 1e-30))
    .div(PLANET_RADIUS_KM * 1000)
    .mul(smoothstep(0.12, 0.03, length(right).div(world.cellAngle)))
    // From close to the ground a pixel is too small for the numbers to tell
    // one place from the next (a direction is good to one part in ten
    // million), and the slope they give is noise.
    .mul(smoothstep(1e-6, 4e-6, length(right)));
  const surface = vec3(blended.x.add(fine), blended.yz);
  const shown = select(jitter.greaterThan(0.5), surface, own).toVar();
  if (ground) {
    // The chart resolves fewer octaves than the displaced mesh. Use the
    // actual triangles for height and shoreline, keeping chart bathymetry
    // where the mesh has been flattened to sea level.
    const height = select(
      ground.metres.greaterThan(0),
      ground.metres.div(LAND_METRES),
      min(shown.x, 0),
    );
    shown.x.assign(select(ground.enabled, height, shown.x));
  }
  const ownCrust = crustRead.element(slot).toVar();
  // Each of these is worked out here, once, and kept (`toVar`): a view is
  // built inside a branch taken only when it is the one shown, and a value
  // first used in one view's branch would be worked out there alone and
  // read as nothing by every other view.
  return {
    direction,
    wandered,
    elevation: shown.x,
    heat: shown.y,
    age: shown.z,
    slope: select(jitter.greaterThan(0.5), slope.add(fineSlope), slope).toVar(),
    slot,
    picked: select(jitter.greaterThan(0.5), picked.slot, trueSlot).toVar(),
    plate: restRead.element(slot).w.toVar(),
    land: shown.x.greaterThan(0).toVar(),
    kind: kindFrom(isContinent(ownCrust), shown.x).toVar(),
    squeeze: ownCrust.y,
    cells,
    nearest,
    second,
  };
}
