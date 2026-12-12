import { hexLocateUV, octEncode } from "@geomancer/hex/tsl";
import {
  If,
  cross,
  dot,
  exp,
  float,
  int,
  length,
  log,
  max,
  min,
  normalize,
  select,
  smoothstep,
  texture,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { WATER_SCALE_HEIGHT } from "../../climate/moisture";
import { LAND_METRES } from "../constants";
import { elevationOf, rgb } from "../crust";
import { PLATE_SIM_VIEWS } from "../types";
import type { ViewState as World } from "./state";
import { ramp } from "./palettes";
import type { Sample } from "./sample";
import { climateUv } from "./wind";

/**
 * Rain as it falls on the ground as it really is. The climate works rain
 * out for flat ground on a coarse grid; mountains are added here, cell
 * by cell:
 *
 * - **The windward side.** Wind blowing up a slope lifts the air, and
 *   once it has been lifted to where it is full (the cloud base, lower
 *   the damper the air) its water falls: the water it holds, times how
 *   fast it climbs, over the height in which air sheds its water.
 * - **The lee.** Air that has come over ground higher than where it now
 *   is has left water behind there and is sinking, which dries it. The
 *   path the wind came by is traced back to find the highest ground.
 */

/** How far back up the wind the ground is looked at: this many steps of this many radians (about 60 km each). */
const STEPS = 8;
const STEP = (0.55 * Math.PI) / 180;

/**
 * The share of the water condensing over a slope that falls on it; the
 * rest blows on as cloud and dries up in the lee, and some of the air
 * goes round and not over. Set from Earth: about a third.
 */
const FALLS = 0.3;

/** The ground's height at a place, in metres above the sea (0 under it). */
function groundAt(world: World, direction: Node) {
  const slot = world.slotOfCell(hexLocateUV(octEncode(direction), int(world.level))).toVar();
  return max(
    elevationOf(
      world.rest.read[0].element(slot),
      world.crust.read[0].element(slot),
      world.tag.read[0].element(slot),
      world.fault.read.element(slot).z,
    ),
    0,
  ).mul(LAND_METRES);
}

/** (rain, evaporation, how full the air is, cloud) on flat ground, from the climate. */
export const moistureAt = (world: World, direction: Node) =>
  texture(world.moisture, climateUv(direction)).level(float(0));

/** Rain and snow at a place, in mm a day, mountains and all. */
export function rainAt(world: World, sample: Sample): Node {
  const { direction } = sample;
  const flat = moistureAt(world, direction).toVar();
  const air = texture(world.winds, climateUv(direction)).level(float(0)).toVar();
  const wind = air.yz;
  const east = normalize(vec3(direction.y.negate(), direction.x, 0).add(vec3(1e-6, 0, 0))).toVar();
  const north = cross(direction, east).toVar();
  const blows = east.mul(wind.x).add(north.mul(wind.y)).toVar();
  const here = max(sample.elevation, 0).mul(LAND_METRES).toVar();
  // Back up the wind: the highest ground the air has come over (counted
  // for less the further back it is), and the lowest, where it set out.
  const crest = float(here).toVar();
  const lowest = float(here).toVar();
  const at = vec3(direction).toVar();
  for (let k = 1; k <= STEPS; k++) {
    const flow = texture(world.winds, climateUv(at)).level(float(0)).yz.toVar();
    const pace = max(length(flow), 1e-3);
    const e = normalize(vec3(at.y.negate(), at.x, 0).add(vec3(1e-6, 0, 0)));
    const n = cross(at, e);
    at.assign(normalize(at.sub(e.mul(flow.x).add(n.mul(flow.y)).div(pace).mul(STEP))));
    const ground = groundAt(world, at).toVar();
    crest.assign(max(crest, here.add(ground.sub(here).mul(1 - k / (STEPS + 1)))));
    lowest.assign(min(lowest, ground));
  }
  const lee = exp(crest.sub(here).div(-WATER_SCALE_HEIGHT));
  // The air near the ground is fuller than the column above it (see `surfaceHumidity` in the climate).
  const damp = min(flat.z, 1).mul(0.35).add(0.55);
  const cloudBase = log(damp).mul(-WATER_SCALE_HEIGHT);
  const lifted = smoothstep(cloudBase.mul(0.5), cloudBase, here.sub(lowest));
  const climbs = max(dot(blows, sample.slope), 0);
  // What it has already shed on the way up is no longer there to fall.
  const left = exp(max(here.sub(lowest).sub(cloudBase), 0).div(-WATER_SCALE_HEIGHT));
  const wrung = air.w
    .mul(climbs)
    .div(WATER_SCALE_HEIGHT)
    .mul(86400 * FALLS)
    .mul(lifted)
    .mul(left);
  return select(sample.land, flat.x.mul(lee).add(wrung.mul(lee)), flat.x);
}

const RAIN_TINT: [number, number][] = [
  [0, 0xd9c7a0],
  [0.3, 0xe6dfb4],
  [1, 0xb9dba0],
  [2.5, 0x6fc3a0],
  [5, 0x3f93c4],
  [10, 0x3a55b0],
  [20, 0x4a2a8a],
  [40, 0x2a0f4a],
];
const EVAPORATION_TINT: [number, number][] = [
  [0, 0xf2efe6],
  [1, 0xf0d9a0],
  [2.5, 0xe9a85a],
  [4, 0xd9643a],
  [6, 0xa82a4a],
  [9, 0x5a0f4a],
];
const HUMIDITY_TINT: [number, number][] = [
  [0, 0x8a5a2a],
  [0.25, 0xd9b77a],
  [0.45, 0xf2efd9],
  [0.6, 0x9fd9c4],
  [0.75, 0x3f93b0],
  [0.9, 0x2a3f8a],
];
const CLOUD_TINT: [number, number][] = [
  [0, 0x16324a],
  [0.3, 0x4a6a86],
  [0.6, 0xa9b9c6],
  [1, 0xffffff],
];

const unknown = (world: World, sample: Sample, color: Node) =>
  select(
    world.uniforms.climateKnown.greaterThan(0.5),
    color,
    select(sample.land, rgb(0x4a4a4a), rgb(0x2a2a2e)),
  );

/** Precipitation: the month's rain and snow, in mm a day. The mountains' part is only worked out while this view is shown. */
export function precipitationColor(world: World, sample: Sample): Node {
  const rain = float(0).toVar();
  If(world.uniforms.view.equal(PLATE_SIM_VIEWS.indexOf("precipitation")), () => {
    rain.assign(rainAt(world, sample));
  });
  return unknown(
    world,
    sample,
    ramp(rain, RAIN_TINT).mul(select(sample.land, float(1), float(0.82))),
  );
}

/** Evaporation, from sea and from what water the soil has, in mm a day. */
export const evaporationColor = (world: World, sample: Sample) =>
  unknown(world, sample, ramp(moistureAt(world, sample.direction).y, EVAPORATION_TINT));

/** Humidity: how full of water the air is, from the ground to the top. */
export const humidityColor = (world: World, sample: Sample) =>
  unknown(
    world,
    sample,
    ramp(moistureAt(world, sample.direction).z, HUMIDITY_TINT).mul(
      select(sample.land, float(1), float(0.9)),
    ),
  );

/** Cloud: the share of the sky it covers, over the land and sea dimly seen beneath. */
export const cloudColor = (world: World, sample: Sample) =>
  unknown(
    world,
    sample,
    ramp(moistureAt(world, sample.direction).w, CLOUD_TINT).mul(
      select(sample.land, float(1), float(0.88)),
    ),
  );

/** The colour scales of the moisture views, for drawing a legend. */
export const MOISTURE_SCALES = {
  precipitation: { unit: "mm/day", stops: RAIN_TINT },
  evaporation: { unit: "mm/day", stops: EVAPORATION_TINT },
  humidity: { unit: "full", stops: HUMIDITY_TINT },
  cloud: { unit: "cover", stops: CLOUD_TINT },
} as const;
