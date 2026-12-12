import type { Year } from "../climate/koppen";
import type { Surface } from "../climate/surface";
import type { Node, WebGPURenderer } from "three/webgpu";

export type PlateSimParams = {
  /** Height gained per million years by fully squeezed continent. */
  mountainRate: number;
  /** How far inland the squeeze reaches before it has faded by about two thirds, in km. */
  crumpleDepthKm: number;
  /** Height gained per million years by sea floor above a subducting plate. */
  arcRate: number;
  /** How fast land wears down towards the level its rivers can cut to; 0.004 is the usual rate. */
  erosionRate: number;
  /** Width of the continental slope: how far out sediment falls from a shelf's edge to the deep floor, in km. */
  slopeWidthKm: number;
  /** Number of hotspots, 0 to 12. */
  hotspots: number;
  /** Height gained per million years over a vent, with the plume at its usual strength. */
  hotspotRate: number;
  /** How hard sinking sea floor pulls its plate along; 1 is the tuned strength, 0 none. */
  slabPull: number;
  /** How hard colliding continents hold each other back; 1 is the tuned strength. */
  collisionGrip: number;
  /**
   * How much of a plate's drift comes from the flow of the mantle under it,
   * read off the mantle's heat; 1 is all of it. At 0 the flow under each
   * plate turns at random instead, as it did before the mantle was kept.
   */
  mantleDrive: number;
};

export const DEFAULT_PARAMS: PlateSimParams = {
  mountainRate: 0.05,
  crumpleDepthKm: 900,
  arcRate: 0.06,
  erosionRate: 0.004,
  slopeWidthKm: 100,
  hotspots: 5,
  hotspotRate: 0.12,
  slabPull: 1,
  collisionGrip: 1,
  mantleDrive: 1,
};

export const PLATE_SIM_VIEWS = [
  "crust",
  "terrain",
  "plates",
  "age",
  "elevation",
  "stress",
  "features",
  "land",
  "volcanism",
  "mantle",
  "lithology",
  "tectonic",
  "uplift",
  "temperature",
  "seaTemperature",
  "snowIce",
  "insolation",
  "pressure",
  "windLow",
  "windMid",
  "windHigh",
  "precipitation",
  "evaporation",
  "humidity",
  "cloud",
  "oceanCurrent",
  "koppen",
  "surface",
] as const;
export type PlateSimView = (typeof PLATE_SIM_VIEWS)[number];

/** Colours of the plate boundaries drawn over a view (`setBoundaries`), for drawing a legend. */
export const PLATE_SIM_BOUNDARIES = [
  {
    name: "convergent",
    color: "#2b2fa8",
    note: "plates closing; teeth point onto the plate riding over",
  },
  { name: "divergent", color: "#17c3d6", note: "plates parting" },
  { name: "transform", color: "#a01fa0", note: "plates sliding past each other" },
] as const;

/**
 * Provinces of the tectonic map, for drawing a legend. The order is the
 * order they are drawn in, later over earlier (`views/tectonic.ts`).
 */
export const PLATE_SIM_PROVINCES = [
  { name: "oceanic crust", color: "#465069", note: "sea floor" },
  { name: "volcanic islands", color: "#2f9e8f", note: "built on sea floor by a hotspot or an arc" },
  { name: "island arc", color: "#58c78b", note: "sea floor thickening over a sinking slab" },
  { name: "platform", color: "#cfc9ba", note: "the low, stable ground of a continent" },
  {
    name: "shield",
    color: "#f0a6c8",
    note: "platform more than 1,000 million years old: a craton's bare core",
  },
  { name: "shelf", color: "#6fa9c9", note: "a continent's margin, under the sea" },
  {
    name: "ancient mountain belt",
    color: "#a8703f",
    note: "high ground nothing is raising any more, wearing down",
  },
  { name: "mountain belt", color: "#e9b44c", note: "a range plates are building now" },
] as const;

/** Colours of the features view, for drawing a legend. */
export const PLATE_SIM_FEATURES = [
  { name: "spreading ridge", color: "#ff3b1f", note: "sea floor less than 6 million years old" },
  { name: "subduction front", color: "#b04cff", note: "where sea floor is going under right now" },
  { name: "continental arc", color: "#ff9d2e", note: "sea floor sinking under a continent" },
  { name: "island arc", color: "#ffe14a", note: "sea floor sinking under sea floor" },
  { name: "collision belt", color: "#ffffff", note: "continent pressed into continent" },
  { name: "hotspot", color: "#22e3d0", note: "fixed plume under the plates" },
  { name: "volcanic islands", color: "#2f9e8f", note: "built by a hotspot or an arc" },
  { name: "transform boundary", color: "#4ddb6a", note: "plates sliding past each other" },
  {
    name: "other plate boundary",
    color: "#8a8f98",
    note: "plates barely moving against each other",
  },
  { name: "old volcano", color: "#8d6aa8", note: "volcanic rock no longer being added to" },
  { name: "active volcano", color: "#ff5fb0", note: "volcanic rock piling up right now" },
] as const;

/**
 * Rocks of the lithology view, for drawing a legend. The order is the
 * order they are drawn in, later over earlier (`views/lithology.ts`).
 */
export const PLATE_SIM_ROCKS = [
  { name: "basalt", color: "#3f3d52", note: "sea floor" },
  { name: "oceanic sediment", color: "#5d8fbf", note: "sea floor under 1,000 m or more of mud" },
  { name: "granite", color: "#f0b2c4", note: "ordinary continent" },
  {
    name: "gneiss",
    color: "#a995ad",
    note: "shield: continent more than 1,000 million years old",
  },
  { name: "granodiorite", color: "#d46a8c", note: "the root of an arc: continent over a slab" },
  {
    name: "metamorphic",
    color: "#4f9d69",
    note: "crust over 45 km thick, or pressed hard in a collision",
  },
  { name: "sandstone", color: "#ecd55f", note: "dry continent under 1,000 m or more of sediment" },
  { name: "shale", color: "#8c9a6b", note: "drowned continent under 1,000 m or more of sediment" },
  { name: "andesite", color: "#9a6bea", note: "volcanic rock over a slab or on thick crust" },
  { name: "hotspot basalt", color: "#a8452f", note: "volcanic rock a plume built on sea floor" },
  {
    name: "carbonate",
    color: "#bfe8e0",
    note: "sea shallower than 200 m within 35° of the equator",
  },
] as const;

export type PlateSimOptions = {
  plates: number;
  /** Share of the surface that starts as continent, 0 to 1. */
  land: number;
  seed: number;
  /**
   * How broken up the starting continents are, 0 to 1: from a few smooth
   * blocks to ragged ones with bays, peninsulas and islands off the
   * shore. 0.5 if left out.
   */
  roughness?: number;
  /** A map to lay the continents out from, in place of making them up. The plates are still drawn from the seed unless the map has its own. */
  start?: StartingMap;
};

/** Heights in metres for a grid of points: rows from the north pole to the south, columns east from longitude -180. */
export type ElevationGrid = { width: number; height: number; metres: Int16Array };

/** Which plate holds each of a grid of points, numbered from 0: laid out as an `ElevationGrid` is. */
export type PlateGrid = { width: number; height: number; ids: Uint8Array; count: number };

/** A real planet to start from. */
export type StartingMap = {
  grid: ElevationGrid;
  /** Its plates, where they are known. They are then left as they are, though they cut through continents. */
  plates?: PlateGrid;
  /**
   * Whether the map's sea floor is drawn as deep as it really lay, so that
   * its age can be read from its depth. A map of the far past shows only
   * a flat floor; the sea floor is then given ages as on any new planet.
   */
  seaFloorFromDepth: boolean;
  /**
   * How long its continents have stood where they are, trapping the
   * mantle's heat beneath them, in million years (`plates/rifting.ts`).
   */
  heatedMyr: number;
};

/** A planet's geography in numbers (`validation.ts`). Shares are of the whole surface unless said. */
export type Geography = {
  landShare: number;
  /** Ground above the edge of the continents, shelves included. */
  continentShare: number;
  /** Bodies of it of a million square km or more, and the largest of them, largest first. */
  continents: number;
  largestContinents: number[];
  /** Bodies of land above the sea that large, and the largest of them as shares of the planet. */
  landmasses: number;
  largestLandmasses: number[];
  /** The share of the continents' ground that lies in smaller pieces than that. */
  inFragments: number;
  /** Height of land in metres: the median, and what 90% and 99% of it lies below. */
  landHeight: { median: number; p90: number; p99: number };
  /** Share of the land that stands above 3000 m. */
  landAbove3km: number;
  /** Age of the sea floor in million years, likewise, where it is known. */
  seaFloorAge?: { median: number; p90: number; p99: number };
};

type Direction = [number, number, number];

/** Which of the plates' own behaviours are switched on. All are, on a planet laid out by `reset`. */
export type Dynamics = {
  /** Plate speeds follow from the forces on them; off, each plate keeps the spin it was given. */
  forces: boolean;
  /** The mantle's flow under the plates shifts now and then. */
  mantle: boolean;
  /** Strained plates rift. */
  rifting: boolean;
  /** Arcs over old sinking floor break off and basins open behind them. */
  backArcs: boolean;
};

/** What a scenario puts at one place on the planet. Thicknesses are in metres of height they add. */
export type ScenarioColumn = {
  /** Index into the scenario's `plates`. */
  plate: number;
  /** Continental crust standing this far above sea level (negative: under water). Leave out for sea floor. */
  height?: number;
  /** Or continental crust of this thickness in km, to stand wherever that floats it (35 km is sea level). */
  crustKm?: number;
  /** Age of the sea floor, in million years. */
  age?: number;
  sediment?: number;
  volcanic?: number;
};

/**
 * A planet set up by hand, to look at one thing in isolation: which plate
 * and what crust is where, how each plate turns, and where the hotspots are.
 */
export type ScenarioSetup = {
  /** Each plate's angular velocity, in radians per million years. */
  plates: { spin: Direction }[];
  paint: (direction: Direction) => ScenarioColumn;
  hotspots?: Direction[];
  /** Anything left out is off: a scenario is as still as it can be unless it asks otherwise. */
  dynamics?: Partial<Dynamics>;
};

export type PlateSimStatus = {
  /** Simulated time, in millions of years. */
  time: number;
  plates: number;
  /** How many times two plates have become one since the planet was laid out. */
  welds: number;
  steps: number;
  /** Share of the surface that is continental crust, 0 to 1 (updated now and then). */
  land: number;
  /** How fast each plate is turning, as the speed of its fastest point on an Earth-sized planet. */
  plateSpeedsCmPerYear: number[];
  /** How fast the mantle under each plate would carry it with nothing else acting, on the same scale. */
  plateDriftsCmPerYear: number[];
  /** Rock in the books and not on the map: crust collisions have yet to be handed back (as heights summed over cells). */
  inTransit: number;
  /** The three accounts behind that, signed: crust owed to collision belts, river load not yet laid, trench sediment not yet returned by arcs. */
  accounts: { crust: number; arcs: number };
};

/**
 * The planet in numbers, for checking that a change did what it was meant
 * to. Volumes are in millions of cubic km.
 */
export type Measurements = {
  /** Million years since the planet was laid out. */
  time: number;
  /** Share of the surface that is continental crust, and that stands above the sea. */
  continentShare: number;
  landShare: number;
  /** Continental crust, sediment and volcanic rock on the whole planet. */
  crustVolume: number;
  sedimentVolume: number;
  volcanicVolume: number;
  /** Height of land above sea level in metres: mean, median, 90th and 99th percentile, highest. */
  landHeight: { mean: number; median: number; p90: number; p99: number; max: number };
  /** Share of land standing above 3000 m. */
  landAbove3km: number;
  /** Mean depth of the sea in metres. */
  seaDepth: number;
  /** Continent standing under water, as a share of all continent: the shelves. */
  drownedContinent: number;
  /** Share of the sea that is shallower than 200 m. */
  shallowSea: number;
  plates: number;
  /** Plate speeds in cm per year: slowest, median, fastest. */
  plateSpeed: { min: number; median: number; max: number };
};

/** One cell's column of crust, in plain units. */
export type Column = {
  /** Plate number, from 0; -1 where there is no cell. */
  plate: number;
  continent: boolean;
  land: boolean;
  /** Height above sea level in metres (negative under water). */
  elevation: number;
  /** Continental crust, in km. */
  crustKm: number;
  /** Sediment and volcanic rock, as metres of height they add. */
  sediment: number;
  volcanic: number;
  /** Million years since the plate underneath formed. */
  age: number;
  squeeze: number;
  /** What it is squeezed by: one of the `CAUSE_` numbers in `crust.ts`, 0 for nothing. */
  cause: number;
  heat: number;
};

/** The whole planet at one moment, read back from the GPU. */
export type ClimateFields = {
  temperature: Float32Array;
  insolation: Float32Array;
  seaIce: Float32Array;
  /** Pressure at sea level, in hPa. */
  pressure: Float32Array;
  /** Wind near the ground, at 500 hPa and at 250 hPa, in m/s towards the east and the north. */
  low: { east: Float32Array; north: Float32Array };
  mid: { east: Float32Array; north: Float32Array };
  high: { east: Float32Array; north: Float32Array };
  /** Rain and evaporation on flat ground, in mm a day. */
  rain: Float32Array;
  evaporation: Float32Array;
  /** How full of water the air is, 0 to 1; the share of sky under cloud; the water the air holds, in kg per square metre. */
  humidity: Float32Array;
  cloud: Float32Array;
  water: Float32Array;
  /** The temperature of the sea's surface, in °C; its current, in m/s towards the east and the north; and the water coming up from below, in m/s. */
  sea: Float32Array;
  current: { east: Float32Array; north: Float32Array };
  upwelling: Float32Array;
};

export type Snapshot = {
  readonly revision?: { planet: number; step: number };
  time: number;
  /** Width of a cell in km, and its area in square km. */
  cellKm: number;
  cellAreaKm2: number;
  /** Each plate's angular velocity, radians per million years, by plate number. */
  spins: Direction[];
  at: (direction: Direction) => Column;
  forEachCell: (visit: (column: Column, direction: Direction) => void) => void;
};

/** The crust at a point, blended between cells. All are shader nodes. */
export type CrustSample = {
  /** The simulation's elevation: sea level is 0, untouched continent about 0.1, high ranges near 1. */
  elevation: Node;
  /** 1 on land, 0 at sea, in between across a coast. */
  land: Node;
  /** How hard the crust is being squeezed, 0..1. */
  squeeze: Node;
  /** Million years since the crust formed. */
  age: Node;
};

export type TileCause =
  | "continent pressed into continent"
  | "sea floor sinking under continent"
  | "sea floor sinking under sea floor";

/** The labels of the features view that apply to a whole tile. */
export type TileFeature =
  | "hotspot"
  | "spreading ridge"
  | "subduction front"
  | "island arc"
  | "continental arc"
  | "collision belt"
  | "volcanic islands"
  | "old volcano"
  | "active volcano";

/** One tile's state, unpacked and in Earth's units. */
export type TileInfo = {
  cell: { i: number; j: number; level: number };
  /** Plate number, from 1. */
  plate: number;
  /** How fast its plate carries it, as on an Earth-sized planet. */
  plateSpeedCmPerYear: number;
  kind: "sea floor" | "continent" | "island";
  /** Above sea level, or negative for depth; on the elevation view's scale. */
  elevationMetres: number;
  /** Since the crust formed. Continents start at 500. */
  ageMillionYears: number;
  /** 1 when new or freshly built on, fading to 0. */
  heat: number;
  /** How hard it is being squeezed, 0..1. */
  squeeze: number;
  /** What is squeezing it, if anything. */
  cause: TileCause | null;
  /** Its label in the features view, if it has one. */
  feature: TileFeature | null;
  /** The rock at the top of its column, as the lithology view names it. */
  rock: (typeof PLATE_SIM_ROCKS)[number]["name"];
  /** The kind of ground it is, as the tectonic map names it. */
  province: (typeof PLATE_SIM_PROVINCES)[number]["name"];
  hotspot: boolean;
  /** Volcanic rock piled on the tile: the thickness of the pile, in metres. */
  volcanicPileMetres: number;
  /** Whether that pile is being added to right now. */
  erupting: boolean;
  /** Thickness of continental crust under the tile, in km (0 under open ocean). */
  crustKm: number;
  /** Sediment lying on the tile: the thickness of the pile, in metres. */
  sedimentMetres: number;
  /** The column of rock under the tile, and what holds its surface where it is. */
  column: TileColumn;
};

/** One layer of a tile's column. */
export type ColumnLayer = {
  name: "sea" | "sediment" | "volcanic rock" | "crust";
  /** Its thickness in metres, and its density in kg per cubic metre. */
  thicknessMetres: number;
  density: number;
  /** How much higher the surface stands for it, in metres: the rest of it is root. */
  addsMetres: number;
};

/**
 * A tile's column, top to bottom, with everything that goes into its
 * height (`crust.ts`): the layers, the warmth of the plate under them, and
 * how far the plate is bent.
 */
export type TileColumn = {
  layers: ColumnLayer[];
  /** How much higher the column stands for the warmth of a young plate, in metres. */
  warmthMetres: number;
  /** How far the plate is bent up (or down, if negative) by the loads around it, in metres. */
  flexMetres: number;
  /** How far it is bent down into a trench, in metres. */
  trenchMetres: number;
  /** How deep the bottom of the crust lies below sea level, in km. */
  crustBaseKm: number;
  /** What rivers do to the surface here, in metres per million years: below zero where they cut the land down, above where they lay sediment in the sea. */
  riverMetresPerMyr: number;
  /** How head-on the plates at the nearest boundary are closing, from 1 through 0 (sliding) to -1 (parting), and how fast, in cm a year. */
  /** How fast tectonics is raising the ground here (sinking if negative), leaving out what rivers do. */
  upliftMetresPerMyr: number;
  closing: number;
  closingCmPerYear: number;
};

export interface ClimateSurface {
  time: number;
  revision: { planet: number; step: number };
  surface: Surface;
}

export type PlateCore = Pick<
  PlateSim,
  | "level"
  | "bytes"
  | "diagnostics"
  | "plates"
  | "setParams"
  | "reset"
  | "resetScenario"
  | "snapshot"
  | "climateSurface"
  | "stepYears"
  | "advance"
  | "runSteps"
  | "measure"
  | "status"
  | "dispose"
>;
export type GroundSurface = {
  /** Interpolated mesh height above the ocean surface, in metres. */
  metres: Node;
  /** Use the mesh shoreline for ground cameras and the detailed chart in orbit. */
  enabled: Node;
};

export type PlateSim = {
  diagnostics: () => {
    staging: import("./staging").StagingStats;
    snapshots: { reads: number; shared: number; elapsedMs: number };
    buffers: Record<string, number>;
    stages: Record<string, { calls: number; elapsedMs: number }>;
  };
  level: number;
  /** Primary cell buffers only, excluding pass scratch space and textures. */
  bytes: number;
  /** The planet's colour for a unit sphere at the origin. */
  colorNode: Node;
  /**
   * The selected view's colour at a unit direction, unlit, for a material
   * that works out its own direction and lighting (see `viewColor`).
   */
  colorAt: (direction: Node, ground?: GroundSurface) => Node;
  /**
   * Pick out one entry of the selected view's key, or none: everything
   * else is drawn greyed. What the number counts depends on the view: the
   * plate number from 1 for `plates`, the place in `PLATE_SIM_FEATURES` for
   * `features` and in `PLATE_SIM_ROCKS` for `lithology`.
   */
  setHighlight: (category: number | null) => void;
  /** The plates there are now, by number from 1, with their speeds as in `status`. */
  plates: () => { plate: number; speedCmPerYear: number; driftCmPerYear: number }[];
  /** The same for a square in the Mercator projection (see `mercatorDirection`). */
  mapColorNode: Node;
  /** Angle between neighbouring cell centres, in radians (on average). */
  cellAngle: number;
  /**
   * The crust at a unit direction, for use in other shaders (see
   * `views/crustSampler.ts`). It reads the live state: whatever is built from
   * it shows the planet as it is when that shader runs.
   */
  sampleCrust: (direction: Node) => CrustSample;
  /**
   * How high the ground stands above the sea at a direction, in metres (a
   * shader node; the sea is 0): the map's surface as a shape, roughened
   * down to metres. Like `sampleCrust`, it shows the planet as it is when
   * the shader runs.
   */
  groundMetres: (direction: Node) => Node;
  /** Changes after a reset or a step, including resets at step zero. */
  groundRevision: () => { planet: number; step: number };
  setView: (view: PlateSimView) => void;
  /**
   * Hand over the climate to draw (the views `temperature`,
   * `seaTemperature`, `snowIce` and `insolation`): for each square of the
   * climate's grid (`@geomancer/sim/climate`), the air temperature at sea
   * level in °C, the sunlight in W per square metre, and the share of the
   * sea frozen over. `null` when there is none.
   */
  setClimate: (fields: ClimateFields | null) => void;
  /** Hand over what the year comes to (`Climate.year`), for the `koppen` view. */
  setClimateYear: (year: Year) => void;
  /** The time the moving lines of the wind views are drawn for, in seconds: call each frame to keep them moving. */
  setFlowTime: (seconds: number) => void;
  /** Shade every view by the slope of the ground, lit from the north-west as a relief map is. */
  setHillshade: (on: boolean) => void;
  /** Draw the largest rivers over the view: the cells the most land drains through. */
  setRivers: (on: boolean) => void;
  /**
   * Draw the plate boundaries over the view, as lines `halfWidthKm` either
   * side (see `PLATE_SIM_BOUNDARIES`). They are traced again every few
   * steps as the planet runs; call `traceBoundaries` each frame so that
   * they also appear while it is paused.
   */
  setBoundaries: (on: boolean, halfWidthKm?: number) => void;
  /** Trace the boundaries again if they are drawn and out of date. Cheap otherwise. */
  traceBoundaries: (renderer: WebGPURenderer) => void;
  setJitter: (on: boolean) => void;
  /** Change how the crust responds. Takes effect from the next step. */
  setParams: (params: Partial<PlateSimParams>) => void;
  /** Supply a renderer to initialise fault directions even while paused at step zero. */
  reset: (options: PlateSimOptions, renderer?: WebGPURenderer) => void;
  /** Lay out a planet by hand instead (see `ScenarioSetup`). */
  resetScenario: (setup: ScenarioSetup, renderer?: WebGPURenderer) => void;
  /** The planet's colour for a square looking straight down on one place (see `setWindow`). */
  windowColorNode: Node;
  /** Aim that square: what is at its middle, which way is up, and how many km it is across. */
  setWindow: (center: Direction, up: Direction, widthKm: number) => void;
  /** Read the whole state back, to look things up in on the CPU. Slow. */
  snapshot: (renderer: WebGPURenderer) => Promise<Snapshot>;
  /** Sample the settled planet directly into the compact CPU climate grid. */
  climateSurface: (renderer: WebGPURenderer) => Promise<ClimateSurface>;
  /**
   * Advance by `years` million years, in as many whole steps as stability
   * needs: what is left short of a step is kept for the next call.
   */
  advance: (renderer: WebGPURenderer, years: number) => Promise<void>;
  /** Exactly count stable steps, including all due plate checkpoints. */
  runSteps: (renderer: WebGPURenderer, count: number) => Promise<void>;
  /** How long one step is as the plates now move, in million years. */
  stepYears: () => number;
  /** The tile drawn under a unit direction. */
  pick: (direction: [number, number, number]) => { i: number; j: number; slot: number };
  /** Outline a tile, or none. */
  setHover: (cell: { slot: number } | null) => void;
  /** Read one tile's state back from the GPU. Takes a frame or so. */
  inspect: (
    renderer: WebGPURenderer,
    cell: { i: number; j: number; slot: number },
  ) => Promise<TileInfo>;
  status: () => PlateSimStatus;
  /** Read the whole state back and measure it. Slow: for checking, not for every frame. */
  measure: (renderer: WebGPURenderer) => Promise<Measurements>;
  dispose: () => void;
};

/** One rigid plate. Plates are few, so they live on the CPU. */
export type Plate = {
  active: boolean;
  /** Rotation from rest positions to where the plate is now (x, y, z, w). */
  rotation: [number, number, number, number];
  /** Angular velocity, radians per million years. Worked out from the forces on the plate. */
  spin: [number, number, number];
  /**
   * The load it puts on its collisions: the force driving it that its motion
   * is not using up, as a turning force per 1000 km of contact.
   */
  load: [number, number, number];
  /** The mantle's flow beneath the plate, as an angular velocity: where it would drift left alone. */
  flow: [number, number, number];
  /** The flow the mantle beneath is easing towards. */
  flowTarget: [number, number, number];
  /** The share of its strength the plate has lost to heat trapped under its continents, 0 to 1 (`plates/rifting.ts`). */
  strain: number;
  /** How much of that heat was there when the plate last tore: it no longer stretches the plate (`plates/rifting.ts`). */
  relieved?: number;
  /** How hard it is being stretched, as force across each 1000 km of its width on the scale of slab pull (`plates/rifting.ts`). */
  tension?: number;
  /** The part of that tension that comes from slabs pulling opposite ways: all that stretches its sea floor. */
  slabTension?: number;
  /** The mantle's hold on it and its slabs, and the spin it would have with no other plate pressing on it (`plates/forces.ts`). */
  hold?: number;
  /** The share of its slabs' pull that reaches the plate itself, the rest being spent against the mantle they sink through. */
  passed?: number;
  drive?: [number, number, number];
  /** How close its old, heavy sea floor is to giving way, on the same scale; it adds to the strain for foundering only. */
  weight?: number;
  /** Continental crust its moves have lost and not yet been handed back, and how much each unit of its collision belt is handed back a step. */
  owed?: number;
  repaying?: number;
  /** Mean age of its sea floor in million years, once counted. */
  seaAge?: number;
  /** The age its place among the plates was last decided from, and that place: higher rides over lower (`plates/buoyancy.ts`). */
  rankAge?: number;
  rank?: number;
  /** For an arc that has broken off to open a basin behind it: the plate it broke from, and when it joins it again (`plates/backArc.ts`). */
  arcOf?: number;
  arcUntil?: number;
  /** A rest position somewhere inside the plate, used to aim splits. */
  anchor: [number, number, number];
};

/** The simulation's bookkeeping between steps. */
export type Clock = {
  /** Simulated time, in millions of years. */
  time: number;
  steps: number;
  landShare: number;
  /** How many planets have been laid out: work begun on one must not be finished on the next. */
  planet: number;
  /** The earliest the next rift may come, and when the mantle next shifts. */
  nextSplit: number;
  nextTurn: number;
  /** When the plates are next looked over for pieces adrift. */
  nextTidy: number;
  /** The earliest the next arc may break off to open a basin behind it. */
  nextBackArc: number;
  /** Every counter total at the last readback, and the step it was taken at. */
  lastCounters: Float64Array;
  /** When the forces on the plates were last balanced, in million years. */
  lastBalance: number;
  /** Continental crust lost to the grid at joins and not yet handed back. */
  owed: number;
  /** Sediment that has gone down the trenches and not yet come back as arc crust. */
  arcOwed: number;
  /** What is being handed back per step to a cell of collision belt at full squeeze. */
  repaying: number;
  stepsAtLastRead: number;
  /** For each pair of plates, how long their join has been still, in million years; and how many pairs have been merged. */
  joinHeld: Float32Array;
  welds: number;
  dynamics: Dynamics;
};

/** A random number source that `reset` can reseed in place. */
export type Dice = { next: () => number };
