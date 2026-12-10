import {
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
import { PLATE_SIM_VIEWS, type PlateSimView } from "../types";
import type { BoundaryLines } from "../systems/boundaryLines";
import type { Grade } from "../systems/grade";
import type { Mantle } from "../systems/mantle";
import type { World } from "../world";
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
): Node {
  const sample = sampleWorld(world, direction);
  const features = featuresColor(world, sample);
  const lithology = lithologyColor(world, sample);
  const tectonic = tectonicColor(world, sample);
  const koppen = koppenColor(world, sample);
  const views: Record<PlateSimView, Node> = {
    crust: crustColor(sample),
    terrain: terrainColor(sample),
    plates: plateColor(sample),
    age: ageColor(sample),
    elevation: elevationColor(sample),
    stress: stressColor(sample),
    features: features.color,
    land: landColor(sample),
    volcanism: volcanismColor(world, sample),
    mantle: mantleColor(sample, mantle.heatAt(direction)),
    lithology: lithology.color,
    tectonic: tectonic.color,
    uplift: upliftColor(grade, sample),
    temperature: temperatureColor(world, sample),
    seaTemperature: seaTemperatureColor(world, sample),
    snowIce: snowIceColor(world, sample),
    insolation: insolationColor(world, sample),
    pressure: pressureColor(world, sample),
    windLow: windColor(world, sample, "windLow"),
    windMid: windColor(world, sample, "windMid"),
    windHigh: windColor(world, sample, "windHigh"),
    precipitation: precipitationColor(world, sample),
    evaporation: evaporationColor(world, sample),
    humidity: humidityColor(world, sample),
    cloud: cloudColor(world, sample),
    oceanCurrent: currentColor(world, sample),
    koppen: koppen.color,
    surface: surfaceColor(world, sample),
  };
  // The key entry each view's colour stands for; -1 where the view has no key.
  const categories: Partial<Record<PlateSimView, Node>> = {
    plates: int(sample.plate),
    features: features.category,
    lithology: lithology.category,
    tectonic: tectonic.category,
    koppen: koppen.category,
  };
  const color = vec3(0).toVar();
  const category = int(-1).toVar();
  PLATE_SIM_VIEWS.forEach((name, index) => {
    const shown = world.uniforms.view.equal(index);
    color.assign(select(shown, views[name], color));
    const key = categories[name];
    if (key) category.assign(select(shown, key, category));
  });
  color.mulAssign(hillshade(world, sample));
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
