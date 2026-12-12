import { exp, float, fwidth, If, max, mix, select, smoothstep, texture } from "three/tsl";
import type { Node } from "three/webgpu";
import { DAYS_DIFFER, LAPSE_RATE, SEA_FREEZES } from "../../climate/energyBalance";
import { LAND_METRES } from "../constants";
import { PLATE_SIM_VIEWS } from "../types";
import { rgb } from "../crust";
import type { ViewState as World } from "./state";
import { zoneGround } from "./koppen";
import { ramp, terrainColor } from "./palettes";
import type { Sample } from "./sample";
import { MOISTURE_SCALES } from "./rain";
import { climateUv, WIND_SCALES } from "./wind";

/**
 * The climate at a place (`setClimate`): the air's temperature at the
 * ground there, in °C, the sunlight, and how much of the sea is frozen.
 * The climate is worked out on a coarse grid at sea level; the ground's
 * own height is taken off here, so that every range is as cold as it is high.
 */
function climateAt(world: World, { direction, elevation, land }: Sample) {
  const fields = texture(world.climate, climateUv(direction)).toVar();
  const metres = select(land, max(elevation, 0).mul(LAND_METRES), float(0));
  return {
    temperature: fields.x.sub(metres.mul(LAPSE_RATE)),
    insolation: fields.y,
    seaIce: fields.z,
  };
}

/** Share of a month's days below a freezing point (`frozenShare` in the climate). */
const frozen = (temperature: Node, freezes: number) =>
  float(1).div(exp(temperature.sub(freezes).div(DAYS_DIFFER / 2)).add(1));

const unknown = (world: World, sample: Sample, color: Node) =>
  select(
    world.uniforms.climateKnown.greaterThan(0.5),
    color,
    select(sample.land, rgb(0x4a4a4a), rgb(0x2a2a2e)),
  );

/** From deep cold through freezing (white) to great heat, in °C. */
const TEMPERATURE_TINT: [number, number][] = [
  [-50, 0x3b1a6b],
  [-35, 0x5a3fb0],
  [-20, 0x3f77c9],
  [-8, 0x7fc4e8],
  [0, 0xf2f6f7],
  [8, 0x8fd08a],
  [16, 0xe9e07a],
  [24, 0xf0a13c],
  [32, 0xd9442a],
  [42, 0x7a0f1f],
];

const INSOLATION_TINT: [number, number][] = [
  [0, 0x0c0c1e],
  [120, 0x3b2a7a],
  [240, 0xb0407a],
  [360, 0xf08a3c],
  [480, 0xf7e27a],
  [560, 0xffffff],
];

/** Temperature: the month's mean air temperature at the ground. */
export const temperatureColor = (world: World, sample: Sample) =>
  unknown(world, sample, ramp(climateAt(world, sample).temperature, TEMPERATURE_TINT));

/** Sea temperature: the water's, as the currents leave it, which goes no colder than it freezes. Land is left grey. */
export const seaTemperatureColor = (world: World, sample: Sample) =>
  unknown(
    world,
    sample,
    select(
      sample.land,
      rgb(0x3a3a3a),
      ramp(max(texture(world.ocean, climateUv(sample.direction)).z, SEA_FREEZES), TEMPERATURE_TINT),
    ),
  );

/** Snow and ice: the terrain, white where snow lies on the land and ice on the sea this month. */
export function snowIceColor(world: World, sample: Sample): Node {
  const climate = climateAt(world, sample);
  const cover = select(sample.land, frozen(climate.temperature, 0), climate.seaIce);
  return unknown(
    world,
    sample,
    mix(terrainColor(sample), select(sample.land, rgb(0xf4f7fa), rgb(0xd5e6ee)), cover),
  );
}

/** Sunlight on the top of the air, averaged over day and night, in W per square metre. */
export const insolationColor = (world: World, sample: Sample) =>
  unknown(world, sample, ramp(climateAt(world, sample).insolation, INSOLATION_TINT));

const PRESSURE_TINT: [number, number][] = [
  [970, 0x4a1a7a],
  [990, 0x3f6fc9],
  [1005, 0x9fd0e8],
  [1013, 0xf2f2ee],
  [1021, 0xf0c77a],
  [1035, 0xd9642a],
  [1050, 0x7a0f1f],
];

/** Pressure at sea level, with a line every 4 hPa. Land is a little darker than sea so that the coasts show. */
export function pressureColor(world: World, sample: Sample): Node {
  const pressure = texture(world.winds, climateUv(sample.direction)).x.add(1013).toVar();
  // How far from the nearest line, in pixels: the lines keep their width however gently pressure changes.
  const off = pressure.div(4).fract().sub(0.5).abs().oneMinus().sub(0.5).mul(4);
  const line = float(1).sub(smoothstep(0.6, 1.4, off.div(max(fwidth(pressure), 1e-6))));
  const color = ramp(pressure, PRESSURE_TINT).mul(select(sample.land, float(0.85), float(1)));
  return unknown(world, sample, mix(color, color.mul(0.55), line));
}

/** The colour scales of the climate views, for drawing a legend: values and `0xrrggbb` colours, lowest first. */
export const CLIMATE_SCALES = {
  temperature: { unit: "°C", stops: TEMPERATURE_TINT },
  seaTemperature: { unit: "°C", stops: TEMPERATURE_TINT.filter(([value]) => value >= -8) },
  insolation: { unit: "W/m²", stops: INSOLATION_TINT },
  pressure: { unit: "hPa", stops: PRESSURE_TINT },
  ...WIND_SCALES,
  ...MOISTURE_SCALES,
} as const;

/**
 * Surface: the planet as it would look from above this month. The land
 * takes the colour of its climate zone's ground and what grows on it,
 * the sea is drawn by its depth, and snow lies white on the land and
 * ice on the sea where the month is cold enough. Until the climate is
 * known it is the plain terrain.
 */
export function surfaceColor(world: World, sample: Sample): Node {
  const color = terrainColor(sample).toVar();
  const shown = world.uniforms.view.equal(PLATE_SIM_VIEWS.indexOf("surface"));
  If(shown.and(world.uniforms.climateKnown.greaterThan(0.5)), () => {
    const climate = climateAt(world, sample);
    If(sample.land, () => {
      color.assign(zoneGround(world, sample));
    });
    const cover = select(sample.land, frozen(climate.temperature, 0), climate.seaIce);
    color.assign(mix(color, select(sample.land, rgb(0xf4f7fa), rgb(0xd5e6ee)), cover));
  });
  return color;
}
