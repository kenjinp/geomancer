import {
  If,
  Fn,
  atan,
  cos,
  dot,
  exp,
  float,
  int,
  max,
  mix,
  normalize,
  positionLocal,
  select,
  sin,
  uv,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { PLATE_SIM_VIEWS, type GroundSurface, type PlateSimView } from "../types";
import type { BoundaryLines } from "../systems/boundaryLines";
import type { Grade } from "../systems/grade";
import type { Mantle } from "../systems/mantle";
import type { ViewState as World } from "./state";
import { drawBoundaries } from "./boundaries";
import {
  insolationColor,
  pressureColor,
  seaTemperatureColor,
  surfaceColor,
  snowIceColor,
  temperatureColor,
} from "./climate";
import { featuresColor } from "./features";
import { hillshade } from "./hillshade";
import { lithologyColor } from "./lithology";
import {
  ageColor,
  crustColor,
  elevationColor,
  landColor,
  mantleColor,
  mantleHeatAt,
  plateColor,
  stressColor,
  terrainColor,
  upliftColor,
} from "./palettes";
import { drawRivers } from "./rivers";
import { cloudColor, evaporationColor, humidityColor, precipitationColor } from "./rain";
import { koppenColor } from "./koppen";
import { currentColor, windColor } from "./wind";
import { sampleWorld } from "./sample";
import { tectonicColor } from "./tectonic";
import { volcanismColor } from "./volcanism";

/** The highest latitude a square Mercator map reaches, in degrees. */
export const MERCATOR_MAX_LATITUDE = 85.0511;

/** The point on the planet under a place on a square Mercator map (u, v from 0 to 1), z up. */
export function mercatorDirection(u: number, v: number): [number, number, number] {
  const longitude = (u - 0.5) * 2 * Math.PI;
  const latitude = 2 * Math.atan(Math.exp((v - 0.5) * 2 * Math.PI)) - Math.PI / 2;
  return [
    Math.cos(latitude) * Math.cos(longitude),
    Math.cos(latitude) * Math.sin(longitude),
    Math.sin(latitude),
  ];
}

/**
 * The colour of the selected view at a unit direction, unlit: the tile under
 * the pointer lifted towards white, and, when an entry of the view's key is
 * picked out (`world.uniforms.highlight`), everything else greyed and
 * darkened; then the plate boundaries, when they are drawn. Call inside a
 * `Fn`, or from a material's own nodes.
 */
export function viewColor(
  world: World,
  mantle: Mantle,
  lines: BoundaryLines,
  grade: Grade,
  direction: Node,
  ground?: GroundSurface,
): Node {
  const sample = sampleWorld(world, direction, ground);
  // Each view is worked out only where it is the one shown: there are
  // dozens, some of them costly, and a pixel wants one. A view with a key
  // says which entry its colour stands for; the rest have none (-1).
  const plain = (color: () => Node) => () => ({ color: color(), category: undefined });
  const views: Record<PlateSimView, () => { color: Node; category?: Node }> = {
    crust: plain(() => crustColor(sample)),
    terrain: plain(() => terrainColor(sample)),
    plates: () => ({ color: plateColor(sample), category: int(sample.plate) }),
    age: plain(() => ageColor(sample)),
    elevation: plain(() => elevationColor(sample)),
    stress: plain(() => stressColor(sample)),
    features: () => featuresColor(world, sample),
    land: plain(() => landColor(sample)),
    volcanism: plain(() => volcanismColor(world, sample)),
    mantle: plain(() => mantleColor(sample, mantleHeatAt(mantle, direction))),
    lithology: () => lithologyColor(world, sample),
    tectonic: () => tectonicColor(world, sample),
    uplift: plain(() => upliftColor(grade, sample)),
    temperature: plain(() => temperatureColor(world, sample)),
    seaTemperature: plain(() => seaTemperatureColor(world, sample)),
    snowIce: plain(() => snowIceColor(world, sample)),
    insolation: plain(() => insolationColor(world, sample)),
    pressure: plain(() => pressureColor(world, sample)),
    windLow: plain(() => windColor(world, sample, "windLow")),
    windMid: plain(() => windColor(world, sample, "windMid")),
    windHigh: plain(() => windColor(world, sample, "windHigh")),
    precipitation: plain(() => precipitationColor(world, sample)),
    evaporation: plain(() => evaporationColor(world, sample)),
    humidity: plain(() => humidityColor(world, sample)),
    cloud: plain(() => cloudColor(world, sample)),
    oceanCurrent: plain(() => currentColor(world, sample)),
    koppen: () => koppenColor(world, sample),
    surface: plain(() => surfaceColor(world, sample)),
  };
  const color = vec3(0).toVar();
  const category = int(-1).toVar();
  PLATE_SIM_VIEWS.forEach((name, index) => {
    If(world.uniforms.view.equal(index), () => {
      const shown = views[name]();
      color.assign(shown.color);
      if (shown.category) category.assign(shown.category);
    });
  });
  // The sea floor is shaded on the chart. In flight the eye sees flat water.
  const shade = hillshade(world, sample);
  color.mulAssign(ground ? select(ground.enabled.and(sample.land.not()), float(1), shade) : shade);
  color.assign(drawRivers(world, grade, sample, color));
  const { highlight, highlighting, hoverSlot } = world.uniforms;
  const grey = dot(color, vec3(0.2126, 0.7152, 0.0722));
  const other = select(category.equal(highlight), float(0), float(1));
  color.assign(mix(color, vec3(grey).mul(0.35), highlighting.mul(other)));
  // The tile under the pointer is lifted towards white.
  const hovered = int(sample.picked).equal(hoverSlot);
  color.assign(select(hovered, mix(color, vec3(1), 0.4), color));
  return drawBoundaries(world, lines, sample, color);
}

/**
 * The colour of the planet: samples the simulation under each pixel and
 * colours it by whichever view is selected. As a globe it is for a unit
 * sphere at the origin, lit from one side; as a map it is for a square with
 * the usual texture coordinates, in the Mercator projection, unlit; as a
 * window it is for the same square, looking straight down on one place.
 */
export function createColorNode(
  world: World,
  mantle: Mantle,
  lines: BoundaryLines,
  grade: Grade,
  projection: "globe" | "mercator" | "window" = "globe",
): Node {
  return Fn(() => {
    const globe = projection === "globe";
    const longitude = uv()
      .x.sub(0.5)
      .mul(2 * Math.PI);
    const latitude = atan(
      exp(
        uv()
          .y.sub(0.5)
          .mul(2 * Math.PI),
      ),
    )
      .mul(2)
      .sub(Math.PI / 2);
    // The window looks straight down on one place: a flat square touching
    // the planet there, each point of it seen from the planet's centre.
    const { windowCenter, windowRight, windowUp, windowTan } = world.uniforms;
    const across = uv().sub(0.5).mul(2).mul(windowTan);
    const direction = (
      globe
        ? normalize(positionLocal)
        : projection === "window"
          ? normalize(windowCenter.add(windowRight.mul(across.x)).add(windowUp.mul(across.y)))
          : vec3(
              cos(latitude).mul(cos(longitude)),
              cos(latitude).mul(sin(longitude)),
              sin(latitude),
            )
    ).toVar();
    const color = viewColor(world, mantle, lines, grade, direction);
    if (!globe) return color;
    const light = normalize(vec3(0.5, -0.6, 0.65));
    return color.mul(max(direction.dot(light), float(0)).mul(0.4).add(0.65));
  })();
}
