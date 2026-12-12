import { createEngine } from "./engine";
import { attachViews } from "./visualization";
import type { Spreads } from "./world";
import type { PlateSim } from "./types";

export { createPlateCore } from "./engine";
export type { PlateCore } from "./types";
export { FOLD_LINES_NEED_BUFFERS } from "./world";

export { PLATE_SIM_MAX_HOTSPOTS, PLATE_SIM_MAX_PLATES, PLATE_SIM_MAX_RATE } from "./constants";
export {
  DEFAULT_PARAMS,
  PLATE_SIM_BOUNDARIES,
  PLATE_SIM_FEATURES,
  PLATE_SIM_PROVINCES,
  PLATE_SIM_ROCKS,
  PLATE_SIM_VIEWS,
} from "./types";
export { LAND_METRES } from "./constants";
export { describeMap, describeSnapshot, landOverlap } from "./validation";
export { MERCATOR_MAX_LATITUDE, mercatorDirection } from "./views/colorNode";
export { CLIMATE_SCALES } from "./views/climate";
export type {
  ClimateFields,
  ClimateSurface,
  Column,
  ElevationGrid,
  PlateGrid,
  Geography,
  StartingMap,
  CrustSample,
  Dynamics,
  Measurements,
  ScenarioColumn,
  ScenarioSetup,
  Snapshot,
  PlateSim,
  PlateSimOptions,
  PlateSimParams,
  PlateSimStatus,
  PlateSimView,
  TileColumn,
  ColumnLayer,
  TileInfo,
} from "./types";

/** Desktop facade. Batch callers can skip the presentation resources with createPlateCore. */
export function createPlateSim(
  level: number,
  spreads: Partial<Spreads> = {},
  storageBuffers = 8,
): PlateSim {
  return attachViews(createEngine(level, spreads, storageBuffers));
}
