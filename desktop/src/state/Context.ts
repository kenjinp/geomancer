import type { PlateSimStatus, TileInfo } from "@geomancer/sim/plateSim";
import { createStore } from "zustand/vanilla";

import type { StartId, Validation } from "@/lib/validation/maps";
import type { MapModeId, PlateSummary } from "@/mapModes/index";

/** Things drawn over whichever map mode is showing. */
export enum MapLayer {
  HEXGRID,
  /** Shade the ground by its slope, lit from the north-west as a relief map is. */
  HILLSHADE,
  /** The largest rivers: where the most land drains through. */
  RIVERS,
  /** Plate boundaries as lines, coloured by what the plates either side are doing. */
  BOUNDARIES,
  /** Light the planet from the sun, with a day and a night side. */
  REALISTIC_LIGHTING,
}

/** What is under the cursor. */
export interface Hover {
  lat: number;
  lon: number;
  /** The simulation's tile there, once it has been read back from the GPU. */
  tile: TileInfo | null;
}

/** The running simulation in numbers, refreshed a few times a second. */
export interface SimReport extends PlateSimStatus {
  level: number;
  cellCount: number;
  stepsPerSecond: number;
  framesPerSecond: number;
  /** How fast the planet is really ageing, which a slow GPU holds below the speed asked for. */
  myrPerSecond: number;
}

/** How the planet is looked at: from orbit, flying over the ground, or standing on it. */
export type CameraMode = "orbit" | "fly" | "walk";

export interface Context {
  mapMode: MapModeId;
  cameraMode: CameraMode;
  mapLayers: MapLayer[];
  /** Entry of the map key that is picked out on the map, if any. */
  selectedCategory: number | null;
  /** Level of the `@geomancer/hex` grid drawn over the planet. */
  hexLevel: number;
  hover: Hover | null;
  /** The tile a click picked out, read again as the planet ages. It is a place, not a piece of crust: plates move through it. */
  selected: Hover | null;
  seed: number;
  /** What the planet is laid out from: the seed, or a map of the real Earth. */
  start: StartId;
  /** How a planet started from an old map compares with today's Earth, once it has run. */
  validation: Validation | null;
  /** How broken up the starting continents are, 0 to 1. */
  roughness: number;
  paused: boolean;
  /** Single steps awaiting their turn in the simulation loop. */
  pendingSteps: number;
  /** Simulated million years per second of wall time. */
  speed: number;
  report: SimReport | null;
  /** The plates there are now. */
  plates: PlateSummary[];
  /** The month the climate views show: 0 is the first of the year. */
  month: number;
  /**
   * Whether the climate is being worked out (and then which part, and the
   * share of that part done), and the planet's age it was last worked out for, in Myr.
   */
  climate: {
    working: boolean;
    time: number | null;
    progress?: { stage: string; done: number };
  };
}

const store = createStore<Context>(() => ({
  mapMode: "terrain",
  cameraMode: "orbit",
  mapLayers: [MapLayer.HILLSHADE, MapLayer.RIVERS],
  selectedCategory: null,
  hexLevel: 10,
  hover: null,
  selected: null,
  seed: 9,
  start: "random",
  validation: null,
  roughness: 0.5,
  paused: true,
  pendingSteps: 0,
  speed: 6,
  report: null,
  plates: [],
  month: 0,
  climate: { working: false, time: null },
}));

export const { getState, setState, subscribe, getInitialState } = store;

/**
 * What goes with laying out a new planet. It waits to be started: the
 * planet as it was laid out is worth a look before it moves. And a plate
 * number means something else on another planet, so the selection goes.
 */
const NEW_PLANET = {
  paused: true,
  pendingSteps: 0,
  hover: null,
  selected: null,
  selectedCategory: null,
  report: null,
  plates: [],
} satisfies Partial<Context>;

export function togglePlayback() {
  setState(({ paused }) => ({ paused: !paused }));
}

export function requestStep() {
  setState(({ pendingSteps }) => ({ paused: true, pendingSteps: pendingSteps + 1 }));
}

/** Consume exactly one request. Only the runner may submit work to the GPU. */
export function takeStep() {
  const { pendingSteps } = getState();
  if (!pendingSteps) return false;
  setState({ pendingSteps: pendingSteps - 1 });
  return true;
}

/** Lay out a new planet from another seed. */
export function setSeed(seed: number) {
  if (seed === getState().seed) return;
  setState({
    seed,
    ...NEW_PLANET,
  });
}

/** Lay the planet out from the seed, or from a map of the real Earth. */
export function setStart(start: StartId) {
  if (start === getState().start) return;
  setState({
    start,
    ...NEW_PLANET,
  });
}

/** Lay the planet out again with smoother or more ragged continents. */
export function setRoughness(roughness: number) {
  if (roughness === getState().roughness) return;
  setState({
    roughness,
    ...NEW_PLANET,
  });
}

export function setMapMode(mapMode: MapModeId) {
  if (mapMode === getState().mapMode) return;
  setState({ mapMode, selectedCategory: null });
}

/** Pick out an entry of the current key; picking it again clears it. */
export function toggleCategory(category: number) {
  setState({ selectedCategory: getState().selectedCategory === category ? null : category });
}

export default store;
