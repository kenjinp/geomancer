import { clamp, cross, dot, floor, int, length, max, mix, select } from "three/tsl";
import type { Node } from "three/webgpu";
import { PLATE_SIM_MAX_RATE } from "../constants";
import {
  CAUSE_COLLISION,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  ISLAND,
  rgb,
} from "../crust";
import { overHotspot } from "../behaviours/hotspots";
import { PLATE_SIM_FEATURES } from "../types";
import type { ViewState as World } from "./state";
import type { Keyed, Sample } from "./sample";

type FeatureName = (typeof PLATE_SIM_FEATURES)[number]["name"];
/** Each feature's place in `PLATE_SIM_FEATURES`. */
export const FEATURE = Object.fromEntries(
  PLATE_SIM_FEATURES.map((feature, index) => [feature.name, index]),
) as Record<FeatureName, number>;

/**
 * Features: label each place by what tectonics is doing to it.
 *
 * Later labels are drawn over earlier ones, so the order below is the order
 * of precedence, lowest first. The colours come from `PLATE_SIM_FEATURES`,
 * which the page also uses for its legend.
 */
export function featuresColor(world: World, sample: Sample): Keyed {
  const [
    ridge,
    front,
    continentalArc,
    islandArc,
    collision,
    hotspot,
    island,
    transform,
    boundary,
    oldVolcano,
    activeVolcano,
  ] = PLATE_SIM_FEATURES.map((feature) => rgb(Number.parseInt(feature.color.slice(1), 16)));
  const { land, age, nearest, second } = sample;
  const record = world.tag.read[0].element(sample.slot).toVar();
  const tag = record.x;
  const pile = record.w;
  const cause = floor(tag);
  const onOverlap = tag.fract().greaterThan(0.25);
  const strength = clamp(sample.squeeze.mul(1.6).add(0.25), 0, 1);
  const color = select(land, rgb(0x3d3c39), rgb(0x12151b)).toVar();
  // The feature's place in `PLATE_SIM_FEATURES`, or -1 where there is none.
  const feature = int(-1).toVar();
  const paint = (where: Node, what: Node, which: Node | number) => {
    color.assign(select(where, what, color));
    feature.assign(select(where, typeof which === "number" ? int(which) : which, feature));
  };
  const tint = (where: Node, what: Node, which: number) =>
    paint(where, mix(color, what, strength), which);

  // Plate boundaries: a line wherever the two nearest cells belong to
  // different plates. A transform if the plates are clearly moving against
  // each other and mostly sideways; otherwise just a boundary.
  const plateHere = world.rest.read[0].element(nearest.slot).w.toVar();
  const plateThere = world.rest.read[0].element(second.slot).w.toVar();
  const edge = plateThere
    .notEqual(plateHere)
    .and(second.weight.greaterThan(nearest.weight.mul(0.45)));
  const slip = cross(
    world.plateSpin(max(plateHere, 1)).sub(world.plateSpin(max(plateThere, 1))),
    sample.direction,
  ).toVar();
  const acrossEdge = second.site.sub(nearest.site).toVar();
  const across = dot(slip, acrossEdge.div(max(length(acrossEdge), 1e-6)))
    .abs()
    .toVar();
  const along = length(slip).mul(length(slip)).sub(across.mul(across)).max(0).sqrt();
  const sliding = length(slip)
    .greaterThan(PLATE_SIM_MAX_RATE * 0.12)
    .and(along.greaterThan(across.mul(1.5)));
  paint(
    edge,
    select(sliding, transform, boundary),
    select(sliding, int(FEATURE["transform boundary"]), int(FEATURE["other plate boundary"])),
  );

  paint(sample.kind.equal(ISLAND), island, FEATURE["volcanic islands"]);
  // Volcanoes: a pile of volcanic rock, warm if it is still growing. Drawn
  // under the squeeze labels, so an arc's volcanoes read as the arc.
  paint(pile.greaterThan(0.05), oldVolcano, FEATURE["old volcano"]);
  paint(
    pile.greaterThan(0.03).and(sample.heat.greaterThan(0.6)),
    activeVolcano,
    FEATURE["active volcano"],
  );
  // Squeezed crust, tinted by what is squeezing it and how hard.
  tint(cause.equal(CAUSE_COLLISION), collision, FEATURE["collision belt"]);
  tint(cause.equal(CAUSE_UNDER_CONTINENT), continentalArc, FEATURE["continental arc"]);
  tint(cause.equal(CAUSE_UNDER_SEA_FLOOR), islandArc, FEATURE["island arc"]);
  // The overlap itself, where sea floor is going under right now.
  paint(onOverlap.and(cause.greaterThan(1.5)), front, FEATURE["subduction front"]);
  paint(land.not().and(age.lessThan(6)), ridge, FEATURE["spreading ridge"]);
  // Hotspots are fixed in space, so they are drawn whatever is above them.
  paint(overHotspot(world, sample.direction), hotspot, FEATURE.hotspot);
  return { color, category: feature };
}
