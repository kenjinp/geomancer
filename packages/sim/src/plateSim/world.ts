import { createPlateCounters } from "./systems/plateCounters";
import { createResources } from "./resources";
import { hexCellCount } from "@geomancer/hex";
import { hexCanonical, hexCellsEqual, hexNeighbor } from "@geomancer/hex/tsl";
import {
  Fn,
  If,
  instanceIndex,
  int,
  ivec2,
  max,
  min,
  storage,
  uint,
  uniform,
  uniformArray,
} from "three/tsl";
import { Vector3, Vector4 } from "three/webgpu";
import type { Node } from "three/webgpu";
import {
  PLANET_RADIUS_KM,
  COLLAPSE_SPREAD,
  CREEP_SPREAD,
  SEDIMENT_SPREAD,
  PLATE_SIM_MAX_HOTSPOTS,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
  SHORTENING_SHARE,
  LAND_METRES,
} from "./constants";
import { DEFAULT_PARAMS } from "./types";

/**
 * Everything the simulation's parts share: the grid, the buffers that hold
 * the state, the shader's view of those buffers, and the numbers that can be
 * changed while it runs. The systems and behaviours are functions of this.
 *
 * State per cell, held twice because a step reads one copy and writes the
 * other (`[0]` is the settled state, `[1]` the state between the two passes):
 *
 * - `rest`:  (rest position on the plate, sediment, plate number + 1)
 * - `crust`: (continental crust, squeeze, heat, age)
 * - `tag`:   (cause of the squeeze, direction it came from, volcanic rock)
 *
 * See `crust.ts` for what these mean and how height follows from them.
 */
/** Rates of sideways spreading, in square km per million years. */
export type Spreads = { sediment: number; collapse: number; creep: number };
export const DEFAULT_SPREADS: Spreads = {
  sediment: SEDIMENT_SPREAD,
  collapse: COLLAPSE_SPREAD,
  creep: CREEP_SPREAD,
};

/**
 * Storage buffers the ageing pass binds when the folds are kept in a
 * buffer of their own (`systems/foldLines.ts`): one more than WebGPU
 * promises, so the device must have been asked for as many.
 */
export const FOLD_LINES_NEED_BUFFERS = 9;

export function createWorld(level: number, spreads: Partial<Spreads> = {}, foldLinesKept = false) {
  const resources = createResources();
  const n = 2 ** level;
  const width = 2 * n + 1;
  const slotCount = width * width;
  const cellCount = hexCellCount(level);
  const cellAngle = Math.sqrt((4 * Math.PI) / cellCount);
  const slotOfCell = (cell: Node) => uint(cell.x.add(n)).add(uint(cell.y.add(n)).mul(uint(width)));
  const cellKm = cellAngle * PLANET_RADIUS_KM;

  const pair = () => {
    const data = new Float32Array(slotCount * 4);
    const attributes = [
      resources.buffer("state", data, 4),
      resources.buffer("state", new Float32Array(slotCount * 4), 4),
    ];
    return {
      /** CPU copy of `[0]`, written by `reset`. */
      data,
      attributes,
      read: attributes.map((a) => storage(a, "vec4", slotCount).toReadOnly()),
      write: attributes.map((a) => storage(a, "vec4", slotCount)),
    };
  };
  const rest = pair();
  const crust = pair();
  const tag = pair();

  // Per plate: rotation quaternion, angular velocity (with its rank), then
  // the load it puts on its collisions (see `plates/forces.ts`). A few
  // numbers a plate, so they go as uniforms and leave the storage buffers a
  // pass may use for the cells.
  const plateRows = Array.from({ length: PLATE_SIM_MAX_PLATES * 3 }, () => new Vector4(0, 0, 0, 1));
  const plateInfo = uniformArray(plateRows, "vec4");
  // Running totals per plate: see `COUNTERS_PER_PLATE`.
  const counters = createPlateCounters(level, resources);
  const repayByPlate = uniformArray(
    Array.from({ length: PLATE_SIM_MAX_PLATES }, () => 0),
    "float",
  );
  // Fixed points in space where the mantle wells up: (direction, strength).
  // For each cell near a plate boundary: how head-on the plates there are
  // closing, from 1 through 0 (sliding past) to -1 (parting). See
  // `systems/faults.ts`.
  // Beside it, for every cell: how low rivers can cut the land there
  // (`systems/grade.ts`).
  // And third: how far the plate there is bent up or down by the loads
  // around it (`systems/flex.ts`).
  // With the first goes how fast those plates are closing, the two packed
  // into one number (`packClosing` in `crust.ts`).
  // And last: how fast tectonics is raising the ground there, in heights
  // per million years (`systems/ageCrust.ts`); between the two passes of
  // a step it holds what a collision stacked on the cell in the move.
  const faultData = new Float32Array(slotCount * 4);
  // Closing head-on at no speed, which is what a cell far from any boundary keeps.
  for (let slot = 0; slot < slotCount; slot++) faultData[slot * 4] = 0.5;
  const faultAttribute = resources.buffer("state", faultData, 4);
  const fault = storage(faultAttribute, "vec4", slotCount);
  // For every cell: where its crust lies among the folds it would buckle
  // into (`foldAt`), worked out once a step for its neighbours to read
  // (`systems/foldLines.ts`).
  const foldAttribute = resources.buffer("state", new Float32Array(slotCount), 1);
  // Hotspots: where each is and how strongly it burns. A handful of
  // numbers, so they go as uniforms too.
  const hotspotData = new Float32Array(PLATE_SIM_MAX_HOTSPOTS * 4);
  const hotspotRows = Array.from({ length: PLATE_SIM_MAX_HOTSPOTS }, () => new Vector4());
  const hotspots = uniformArray(hotspotRows, "vec4");
  const uploadHotspots = () => {
    hotspotRows.forEach((row, h) => row.fromArray(hotspotData, h * 4));
  };

  // Depth gained per cell going down the continental slope: from the shelf's
  // edge to the deep sea floor over the slope's width.
  const shelfStep = (widthKm: number) => (widthKm <= 0 ? 10 : (0.69 * cellKm) / widthKm);
  // Depth gained per cell across a shelf that waves keep swept: about one
  // part in two thousand, 0.03 degrees.
  const sweptStep = (Math.tan((0.03 * Math.PI) / 180) * cellKm * 1000) / LAND_METRES;
  // Share of the squeeze that survives crossing one cell of continent.
  const landCarryFor = (depthKm: number) => Math.exp(-cellKm / Math.max(depthKm, 1));

  const cellOfSlot = (slot: Node) =>
    ivec2(int(slot.mod(uint(width))).sub(n), int(slot.div(uint(width))).sub(n));
  const plateRow = (plate: Node) => int(plate.sub(1)).mul(3);

  return {
    resources,
    level,
    n,
    width,
    slotCount,
    cellCount,
    cellAngle,
    cellKm,
    slotOfCell,
    // A parcel can stand in for a cell centre up to this far away. Generous on
    // purpose: too small and rounding would open pinholes inside a plate.
    reach: cellAngle,
    // A step never moves crust further than this, so that the parcel a cell
    // needs is always in the cell itself or one of its six neighbours.
    maxStepYears: (0.3 * cellAngle) / PLATE_SIM_MAX_RATE,
    // A plume's footprint: about 150 km across, or one cell if cells are larger.
    hotspotReach: Math.cos(Math.max(cellAngle * 0.75, 110 / PLANET_RADIUS_KM)),
    // Crustal grain about 500 km across, whatever the level.
    grainFrequency: PLANET_RADIUS_KM / 500,
    // Folds about 100 km apart (three times the crust's thickness, about what
    // a squeezed layer buckles at), or four cells if cells are too coarse for that.
    foldFrequency: PLANET_RADIUS_KM / Math.max(100, 4 * cellKm),
    // Share of the squeeze that survives crossing one cell of sea floor.
    seaCarry: Math.exp(-cellKm / 250),
    /**
     * Turns a rate of spreading in square km per million years into the
     * share of the difference between two neighbouring cells that passes
     * between them in a million years. On this grid a quantity that spreads
     * at D changes by (2/3) D / width^2 times the sum of its differences
     * from its six neighbours, so the same D spreads at the same speed in
     * km whatever the level.
     */
    sharePerSpread: 2 / 3 / (cellKm * cellKm),
    /**
     * Turns a rate of closing (as `systems/faults.ts` keeps it) into how
     * far the crust of a squeezed margin is carried in a million years,
     * in cells: the share of the closing that the upper plate takes up
     * by shortening (`SHORTENING_SHARE`).
     */
    shortenPerRate: (SHORTENING_SHARE * PLATE_SIM_MAX_RATE * PLANET_RADIUS_KM) / cellKm,
    /** Turns the same rate into how far two plates close in a million years, in cells. */
    closePerRate: (PLATE_SIM_MAX_RATE * PLANET_RADIUS_KM) / cellKm,
    /** How fast erosion, sediment, collapse and creep spread (see `constants.ts`). */
    spreads: { ...DEFAULT_SPREADS, ...spreads },
    shelfStep,
    sweptStep,
    /** The drop from one cell to the next on a slope this steep (metres up for each along), as a height. */
    lavaStep: (slope: number) => (slope * cellKm * 1000) / LAND_METRES,
    landCarryFor,

    rest,
    crust,
    tag,
    plates: plateRows,
    counters,
    hotspots: { data: hotspotData, upload: uploadHotspots, node: hotspots },
    // `read` is a node of its own for drawing: marking one read-only marks
    // it for every pass that uses it, and the passes write to `node`.
    fault: {
      node: fault,
      read: storage(faultAttribute, "vec4", slotCount).toReadOnly(),
      attribute: faultAttribute,
    },

    /** Whether `fold` is kept up; without it, each cell works its neighbours' folds out itself. */
    foldLinesKept,
    fold: {
      node: storage(foldAttribute, "float", slotCount),
      read: storage(foldAttribute, "float", slotCount).toReadOnly(),
    },

    uniforms: {
      /** Length of the step being taken, in million years. */
      years: uniform(0),
      mountainRate: uniform(DEFAULT_PARAMS.mountainRate),
      arcRate: uniform(DEFAULT_PARAMS.arcRate),
      erosionRate: uniform(DEFAULT_PARAMS.erosionRate),
      hotspotRate: uniform(DEFAULT_PARAMS.hotspotRate),
      /** New crust given each step to a cell of volcanic arc (`plates/arcs.ts`). */
      arcDrop: uniform(0),
      seaFix: uniform(0),
      shelfDrop: uniform(shelfStep(DEFAULT_PARAMS.slopeWidthKm)),
      landCarry: uniform(landCarryFor(DEFAULT_PARAMS.crumpleDepthKm)),
      /** Continental crust handed back to each cell of a join each step (see `plates/ledger.ts`). */
      splitFrom: uniform(0),
      splitTo: uniform(0),
      splitNormal: uniform(new Vector3(0, 0, 1)),
      splitOffset: uniform(0),
      /** How far the tear strays from its plane, as a share of the full wobble. */
      splitWobble: uniform(1),
    },

    /** A plate's rotation quaternion, by plate number + 1. */
    plateRotation: (plate: Node) => plateInfo.element(plateRow(plate)),
    /** A plate's angular velocity, by plate number + 1. */
    plateSpin: (plate: Node) => plateInfo.element(plateRow(plate).add(1)).xyz,
    /** Higher rides over lower where two sea floors meet (`plates/buoyancy.ts`). */
    plateRank: (plate: Node) => plateInfo.element(plateRow(plate).add(1)).w,
    /** The load a plate puts on its collisions, as a turning force per length of contact. */
    plateLoad: (plate: Node) => plateInfo.element(plateRow(plate).add(2)).xyz,
    /**
     * Crust handed back each step to a unit of each plate's collision belt
     * (`plates/ledger.ts`). A uniform, not part of the plates' buffer: the
     * ageing pass reads it and has no storage buffer to spare.
     */
    repayByPlate,
    plateRepay: (plate: Node) => repayByPlate.element(int(plate).sub(1)),
    /** Where the running total for a pair of plates is in the counters (`plates/welding.ts`). */
    counterOfPair: (plate: Node, other: Node) =>
      uint(counters.pairOffset).add(
        uint(min(plate, other).sub(1))
          .mul(uint(PLATE_SIM_MAX_PLATES))
          .add(uint(max(plate, other).sub(1))),
      ),
    /** Where a plate's running totals start in the counters. */
    counterRow: counters.row,

    /** A compute pass that runs `body` once for every real cell of the grid. */
    forEachCell: (body: (slot: Node, cell: Node) => void) =>
      Fn(() => {
        const slot = uint(instanceIndex).toVar();
        const cell = cellOfSlot(slot).toVar();
        If(hexCellsEqual(hexCanonical(cell, int(level)), cell), () => {
          body(slot, cell);
        });
      })().compute(slotCount),

    /** Run `visit` for each of a cell's neighbours (six, or four beside a square cell). */
    forEachNeighbour: (cell: Node, visit: (slot: Node, k: number) => void) => {
      for (let k = 0; k < 6; k++) {
        const neighbour = hexNeighbor(cell, int(level), int(k)).toVar();
        If(neighbour.z.equal(1), () => {
          visit(slotOfCell(neighbour), k);
        });
      }
    },
  };
}

export type World = ReturnType<typeof createWorld>;

/** Narrow capabilities for passes that don't need the geological rule set. */
export type Grid = Pick<
  World,
  "level" | "cellKm" | "cellCount" | "slotCount" | "forEachCell" | "forEachNeighbour"
>;
export type CrustBuffers = Pick<World, "rest" | "crust" | "tag">;
export type CellPass = Grid & CrustBuffers & Pick<World, "resources">;
