import { uniform } from "three/tsl";
import {
  ClampToEdgeWrapping,
  DataTexture,
  HalfFloatType,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  Vector3,
} from "three/webgpu";
import { CLIMATE_HEIGHT, CLIMATE_WIDTH } from "../../climate/energyBalance";
import { createHexJitter } from "../hexJitter";
import type { World } from "../world";

export function createViewState(core: World) {
  // The climate to draw, a square for every two degrees: (air temperature
  // at sea level, sunlight, share of sea frozen). A picture and not a
  // buffer: it is smooth, so the GPU can blend it, and the views have no
  // storage buffer to spare. Rows from the north, columns from -180.
  const climateTexture = () => {
    const texture = new DataTexture(
      new Uint16Array(CLIMATE_WIDTH * CLIMATE_HEIGHT * 4),
      CLIMATE_WIDTH,
      CLIMATE_HEIGHT,
      RGBAFormat,
      HalfFloatType,
    );
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearFilter;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.needsUpdate = true;
    core.resources.texture(texture);
    return texture;
  };
  const climate = climateTexture();
  // (pressure less 1013 hPa, wind near the ground east and north, water in the air), and
  // (wind at 500 hPa east and north, wind at 250 hPa east and north).
  const winds = climateTexture();
  const windsAloft = climateTexture();
  // (rain, evaporation, how full the air is, cloud). The water the air holds rides with the winds, as their fourth number.
  const moisture = climateTexture();
  // (the sea's current east and north, its surface temperature, the water coming up from below in m a day).
  const ocean = climateTexture();
  // The year, for the climate zones: (coldest month, warmest, mean, fourth warmest), (rain, driest month, share in summer),
  // and (summer's driest and wettest month, winter's driest and wettest).
  const yearHeat = climateTexture();
  const yearRain = climateTexture();
  const yearSeasons = climateTexture();

  return {
    ...core,
    jitterNodes: createHexJitter(core),
    climate,
    winds,
    windsAloft,
    moisture,
    ocean,
    yearHeat,
    yearRain,
    yearSeasons,

    uniforms: {
      ...core.uniforms,
      view: uniform(0, "int"),
      /** 1 once there is a climate to draw. */
      climateKnown: uniform(0),
      /** Seconds, for the moving lines of the wind views. */
      flowTime: uniform(0),
      jitter: uniform(1),
      /** Slot of the tile under the pointer, or -1. */
      hoverSlot: uniform(-1, "int"),
      /** The key entry picked out on the map, and whether one is (`views/colorNode.ts`). */
      highlight: uniform(0, "int"),
      highlighting: uniform(0),
      /** Whether relief is shaded (`views/hillshade.ts`). */
      hillshade: uniform(0),
      /** Whether rivers are drawn over the view (`views/rivers.ts`). */
      rivers: uniform(0),
      /** Whether plate boundaries are drawn over the view, and half their width in km (`views/boundaries.ts`). */
      boundaries: uniform(0),
      boundaryWidth: uniform(25),
      /** The square window of `views/colorNode.ts`: its middle, its right and up, and the tangent of half its width. */
      windowCenter: uniform(new Vector3(0, -1, 0)),
      windowRight: uniform(new Vector3(1, 0, 0)),
      windowUp: uniform(new Vector3(0, 0, 1)),
      windowTan: uniform(0.3),
    },
  };
}
export type ViewState = ReturnType<typeof createViewState>;
