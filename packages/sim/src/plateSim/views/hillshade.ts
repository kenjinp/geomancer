import { abs, clamp, cross, dot, float, mix, normalize, select, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import type { ViewState as World } from "./state";
import type { Sample } from "./sample";

/** Slopes are drawn this many times steeper than they are, as shaded relief maps do; */
const EXAGGERATION = 14;
/** under the sea less so: the floor should read, but not compete with the land. */
const SEA_EXAGGERATION = 5;
/** The darkest and brightest a slope is drawn, as a factor on its colour. */
const DARKEST = 0.5;
const BRIGHTEST = 1.4;

/**
 * Hillshade: how brightly the ground is lit, as a factor on its colour,
 * from the slope of the simulation's own heights (`sample.slope`). The
 * light comes from the north-west at every place, as on a printed relief
 * map, so level ground is 1 everywhere and the shading says nothing about
 * day and night. 1 everywhere when shading is off.
 */
export function hillshade(world: World, sample: Sample): Node {
  const { direction } = sample;
  // At the poles there is no east; any line along the ground will do.
  const pole = select(abs(direction.z).greaterThan(0.999), vec3(1, 0, 0), vec3(0, 0, 1));
  const east = normalize(cross(pole, direction));
  const north = cross(direction, east);
  const light = normalize(direction.add(north.mul(0.6)).sub(east.mul(0.6)));
  const steepness = select(sample.land, float(EXAGGERATION), float(SEA_EXAGGERATION));
  // The slope may lean a little off the ground; only the part along it tilts the surface.
  const along = sample.slope.sub(direction.mul(dot(sample.slope, direction)));
  const facing = normalize(direction.sub(along.mul(steepness)));
  const shade = clamp(dot(facing, light).div(dot(direction, light)), DARKEST, BRIGHTEST);
  return mix(float(1), shade, world.uniforms.hillshade);
}
