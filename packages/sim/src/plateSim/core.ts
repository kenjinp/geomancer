/** Batch entry point. No view shaders or desktop dependencies. */
export { createPlateCore } from "./engine";
export { FOLD_LINES_NEED_BUFFERS } from "./world";
export { describeMap, describeSnapshot, landOverlap } from "./validation";
export type {
  ClimateSurface,
  Column,
  PlateCore,
  PlateSimOptions,
  PlateSimParams,
  PlateSimStatus,
  ScenarioSetup,
  Snapshot,
} from "./types";
