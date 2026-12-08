import type { PlateSimStatus, TileInfo } from "@geomancer/sim/plateSim";
import { createStore } from "zustand/vanilla";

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

export interface Context {
  mapMode: MapModeId;
  mapLayers: MapLayer[];
  /** Entry of the map key that is picked out on the map, if any. */
  selectedCategory: number | null;
  /** Level of the `@geomancer/hex` grid drawn over the planet. */
  hexLevel: number;
  hover: Hover | null;
  /** The tile a click picked out, read again as the planet ages. It is a place, not a piece of crust: plates move through it. */
  selected: Hover | null;
  seed: number;
  paused: boolean;
  /** Simulated million years per second of wall time. */
  speed: number;
  report: SimReport | null;
  /** The plates there are now. */
  plates: PlateSummary[];
}

const store = createStore<Context>(() => ({
  mapMode: "terrain",
  mapLayers: [MapLayer.HILLSHADE, MapLayer.RIVERS],
  selectedCategory: null,
  hexLevel: 10,
  hover: null,
  selected: null,
  seed: 9,
  paused: false,
  speed: 6,
  report: null,
  plates: [],
}));

export const { getState, setState, subscribe, getInitialState } = store;

/** Lay out a new planet from another seed. */
export function setSeed(seed: number) {
  if (seed === getState().seed) return;
  // A plate number means something else on another planet, so the selection goes.
  setState({ seed, hover: null, selected: null, selectedCategory: null, report: null, plates: [] });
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
