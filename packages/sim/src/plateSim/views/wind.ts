import { If, atan, float, length, mix, select, smoothstep, texture, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { PLATE_SIM_VIEWS } from "../types";
import { rgb } from "../crust";
import type { ViewState as World } from "./state";
import { flowLines } from "./flow";
import { ramp } from "./palettes";
import type { Sample } from "./sample";

/** Where a place is on the climate's pictures. */
export const climateUv = (direction: Node) =>
  vec2(
    atan(direction.y, direction.x)
      .div(2 * Math.PI)
      .add(0.5),
    float(0.5).sub(direction.z.clamp(-1, 1).asin().div(Math.PI)),
  );

/** The three winds: which picture and channels hold each, and the speeds its lines and colours are scaled to, in m/s. */
const WINDS = {
  windLow: { aloft: false, second: false, typical: 8, top: 24 },
  windMid: { aloft: true, second: false, typical: 20, top: 50 },
  windHigh: { aloft: true, second: true, typical: 30, top: 80 },
} as const;
export type WindView = keyof typeof WINDS;

const tint = (top: number): [number, number][] => [
  [0, 0x10182c],
  [top * 0.15, 0x1f3f7a],
  [top * 0.35, 0x2f8f9a],
  [top * 0.55, 0x8fc25a],
  [top * 0.75, 0xe9c13c],
  [top, 0xd9442a],
];

/** The speed the currents' lines and colours are scaled to, in m/s. */
const CURRENT = { typical: 0.08, top: 0.4 };

/** The colour scales of the wind views, for drawing a legend. */
export const WIND_SCALES = {
  windLow: { unit: "m/s", stops: tint(WINDS.windLow.top) },
  windMid: { unit: "m/s", stops: tint(WINDS.windMid.top) },
  windHigh: { unit: "m/s", stops: tint(WINDS.windHigh.top) },
  oceanCurrent: { unit: "m/s", stops: tint(CURRENT.top) },
} as const;

/**
 * A wind: coloured by its speed, land a little lighter than sea so that
 * the coasts show, with moving lines running the way it blows. The lines
 * are only worked out while this view is the one shown.
 */
export function windColor(world: World, sample: Sample, view: WindView): Node {
  const { aloft, second, typical, top } = WINDS[view];
  const windAt = (at: Node) => {
    const fields = texture(aloft ? world.windsAloft : world.winds, climateUv(at)).level(float(0));
    return aloft ? (second ? fields.zw : fields.xy) : fields.yz;
  };
  const speed = length(windAt(sample.direction));
  const color = ramp(speed, tint(top))
    .mul(select(sample.land, float(1.25), float(1)))
    .toVar();
  const lines = float(0).toVar();
  If(world.uniforms.view.equal(PLATE_SIM_VIEWS.indexOf(view)), () => {
    lines.assign(flowLines(sample.direction, windAt, typical, world.uniforms.flowTime));
  });
  color.assign(mix(color, vec3(1), lines.mul(smoothstep(typical * 0.05, typical * 0.4, speed))));
  return select(
    world.uniforms.climateKnown.greaterThan(0.5),
    color,
    select(sample.land, rgb(0x4a4a4a), rgb(0x2a2a2e)),
  );
}

/**
 * The sea's currents at the surface: coloured by their speed, with
 * moving lines running the way they flow. Land is left grey.
 */
export function currentColor(world: World, sample: Sample): Node {
  const { typical, top } = CURRENT;
  const currentAt = (at: Node) => texture(world.ocean, climateUv(at)).level(float(0)).xy;
  const speed = length(currentAt(sample.direction));
  // The scale is stretched towards the slow end: most of the sea moves a few cm a second.
  const color = ramp(speed.div(top).sqrt().mul(top), tint(top)).toVar();
  const lines = float(0).toVar();
  If(world.uniforms.view.equal(PLATE_SIM_VIEWS.indexOf("oceanCurrent")), () => {
    lines.assign(flowLines(sample.direction, currentAt, typical, world.uniforms.flowTime));
  });
  color.assign(mix(color, vec3(1), lines.mul(smoothstep(typical * 0.05, typical * 0.4, speed))));
  return select(
    world.uniforms.climateKnown.greaterThan(0.5),
    select(sample.land, rgb(0x3a3a3a), color),
    select(sample.land, rgb(0x4a4a4a), rgb(0x2a2a2e)),
  );
}
