import { DataUtils, Vector3 } from "three/webgpu";
import { pulseHotspots } from "./behaviours/hotspots";
import {
  COUNTERS_IN_ALL,
  PLANET_RADIUS_KM,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
} from "./constants";
import { layOutPlanet, layOutScenario } from "./initialState";
import { describeTile, pickCell } from "./inspect";
import { turnPlates, uploadPlates } from "./plates/motion";
import { reorganisePlates } from "./plates/reorganise";
import { mulberry32 } from "./random";
import { createAgeCrust } from "./systems/ageCrust";
import { createMoveCrust } from "./systems/moveCrust";
import { createProbe } from "./systems/probe";
import { createCapturePieces } from "./systems/capturePieces";
import { BOUNDARY_REACH_KM, createBoundaryLines } from "./systems/boundaryLines";
import { createFaults } from "./systems/faults";
import { createFlex } from "./systems/flex";
import { createFoldLines } from "./systems/foldLines";
import { createMergePlate } from "./systems/mergePlate";
import { createSplitArc } from "./systems/splitArc";
import { createGrade } from "./systems/grade";
import { createMantle } from "./systems/mantle";
import { createSplitPlate } from "./systems/splitPlate";
import { createSurveyPlate } from "./systems/surveyPlate";
import { PLUME_DRAW_KM } from "./plates/rifting";
import {
  type Clock,
  DEFAULT_PARAMS,
  type Dice,
  PLATE_SIM_VIEWS,
  type Plate,
  type PlateSim,
  type PlateSimParams,
} from "./types";
import { measurePlanet } from "./measure";
import { takeSnapshot } from "./snapshot";
import type { Spreads } from "./world";
import { createColorNode, viewColor } from "./views/colorNode";
import { groundMetres, sampleCrust } from "./views/crustSampler";
import { FOLD_LINES_NEED_BUFFERS, createWorld } from "./world";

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

/** How many steps between looks at which way each boundary is moving (`systems/faults.ts`). */
const FAULTS_EVERY = 4;
/** How many steps between tracings of the drawn boundaries (`systems/boundaryLines.ts`). */
const BOUNDARIES_EVERY = 8;

/**
 * Plate tectonics that keeps running: plates turn, crust rides on them, sea
 * floor is made where plates part and destroyed where they meet, and
 * continents that run into each other pile up into mountains.
 *
 * How the code is laid out:
 *
 * - `world.ts` is the shared state: the grid, the GPU buffers, the uniforms.
 *   `crust.ts` says how a parcel of crust is packed into those buffers.
 * - `systems/` are the compute passes. A step is `moveCrust` then
 *   `ageCrust`, with `faults`, `flex` and `grade` kept up to date for them to read;
 *   `splitPlate` runs when a plate rifts.
 * - `behaviours/` are the rules, one per file, that the two step passes are
 *   assembled from: arrivals, subduction, docking, spreading; squeeze,
 *   hotspots, relief, mountains, islands, sea floor.
 * - `plates/` is what the plates themselves do, on the CPU: motion, census,
 *   forces (what sets each plate's speed), mantle (the flow beneath),
 *   rifting.
 * - `views/` turns the state into colours; `inspect.ts` and `systems/probe.ts`
 *   read one tile back for the pointer.
 * - `initialState.ts` lays out a new planet.
 *
 * This file only wires them together.
 */
export function createPlateSim(
  level: number,
  spreads: Partial<Spreads> = {},
  /**
   * How many storage buffers one pass may bind on the device it will run
   * on (`maxStorageBuffersPerShaderStage`). With `FOLD_LINES_NEED_BUFFERS`
   * a step is several times quicker; the planet comes out the same.
   */
  storageBuffers = 8,
): PlateSim {
  const world = createWorld(level, spreads, storageBuffers >= FOLD_LINES_NEED_BUFFERS);
  const movePass = createMoveCrust(world);
  const agePass = createAgeCrust(world);
  const splitPass = createSplitPlate(world);
  const mergePass = createMergePlate(world);
  const splitArc = createSplitArc(world);
  const faults = createFaults(world);
  const lines = createBoundaryLines(world);
  const grade = createGrade(world);
  const flex = createFlex(world);
  const foldLines = createFoldLines(world);
  const surveyor = createSurveyPlate(world, Math.cos(PLUME_DRAW_KM / PLANET_RADIUS_KM));
  const pieces = createCapturePieces(world);
  const probe = createProbe(world);
  const mantle = createMantle(world);
  const colorNode = createColorNode(world, mantle, lines, grade);
  const mapColorNode = createColorNode(world, mantle, lines, grade, "mercator");
  const windowColorNode = createColorNode(world, mantle, lines, grade, "window");

  const params: PlateSimParams = { ...DEFAULT_PARAMS };
  const tuning = {
    slabPull: params.slabPull,
    collisionGrip: params.collisionGrip,
    mantleDrive: params.mantleDrive,
  };
  const plates: Plate[] = [];
  const dice: Dice = { next: mulberry32(1) };
  const clock: Clock = {
    time: 0,
    planet: 0,
    steps: 0,
    landShare: 0,
    nextSplit: 0,
    nextTurn: 0,
    nextTidy: 0,
    nextBackArc: 0,
    lastCounters: new Float64Array(COUNTERS_IN_ALL),
    joinHeld: new Float32Array(PLATE_SIM_MAX_PLATES * PLATE_SIM_MAX_PLATES),
    welds: 0,
    lastBalance: 0,
    owed: 0,
    arcOwed: 0,
    repaying: 1,
    stepsAtLastRead: 0,
    dynamics: { forces: true, mantle: true, rifting: true, backArcs: true },
  };

  // No plate may cross more than a set share of a cell in a step, so
  // the step is as short as the fastest plate needs.
  const stepYears = () => {
    const fastest = plates.reduce(
      (most, plate) => (plate.active ? Math.max(most, Math.hypot(...plate.spin)) : most),
      PLATE_SIM_MAX_RATE,
    );
    return (world.maxStepYears * PLATE_SIM_MAX_RATE) / fastest;
  };
  /** Time asked for and not yet stepped through, in million years (`advance`). */
  const owed = { years: 0 };

  /** The drawn boundaries are traced again when stale (`traceBoundaries`). */
  const boundaries = { stale: true };

  return {
    level,
    bytes: world.slotCount * (16 * 6 + 4),
    colorNode,
    mapColorNode,
    windowColorNode,
    colorAt: (direction) => viewColor(world, mantle, lines, grade, direction),
    setHighlight(category) {
      world.uniforms.highlight.value = category ?? 0;
      world.uniforms.highlighting.value = category === null ? 0 : 1;
    },
    plates: () =>
      plates.flatMap((plate, index) =>
        plate.active
          ? [
              {
                plate: index + 1,
                speedCmPerYear: Math.hypot(...plate.spin) * PLANET_RADIUS_KM * 0.1,
                driftCmPerYear: Math.hypot(...plate.flow) * PLANET_RADIUS_KM * 0.1,
              },
            ]
          : [],
      ),
    setWindow(center, up, widthKm) {
      const { windowCenter, windowRight, windowUp, windowTan } = world.uniforms;
      const c = new Vector3(...center).normalize();
      // East is up-cross-centre for a viewer outside the planet; then true up.
      const right = new Vector3(...up).cross(c).normalize();
      windowCenter.value.copy(c);
      windowRight.value.copy(right);
      windowUp.value.copy(c.clone().cross(right).normalize());
      windowTan.value = Math.tan(widthKm / 2 / PLANET_RADIUS_KM);
    },
    cellAngle: world.cellAngle,
    sampleCrust: (direction) => sampleCrust(world, direction),
    groundMetres: (direction) => groundMetres(world, direction),
    setView(name) {
      world.uniforms.view.value = PLATE_SIM_VIEWS.indexOf(name);
    },
    setClimate(fields) {
      world.uniforms.climateKnown.value = fields ? 1 : 0;
      if (!fields) return;
      const half = DataUtils.toHalfFloat;
      const data = world.climate.image.data as Uint16Array;
      const winds = world.winds.image.data as Uint16Array;
      const aloft = world.windsAloft.image.data as Uint16Array;
      const moisture = world.moisture.image.data as Uint16Array;
      const ocean = world.ocean.image.data as Uint16Array;
      for (let cell = 0; cell < fields.temperature.length; cell++) {
        data[cell * 4] = half(fields.temperature[cell]);
        data[cell * 4 + 1] = half(fields.insolation[cell]);
        data[cell * 4 + 2] = half(fields.seaIce[cell]);
        winds[cell * 4] = half(fields.pressure[cell] - 1013);
        winds[cell * 4 + 1] = half(fields.low.east[cell]);
        winds[cell * 4 + 2] = half(fields.low.north[cell]);
        winds[cell * 4 + 3] = half(fields.water[cell]);
        moisture[cell * 4] = half(fields.rain[cell]);
        moisture[cell * 4 + 1] = half(fields.evaporation[cell]);
        moisture[cell * 4 + 2] = half(fields.humidity[cell]);
        moisture[cell * 4 + 3] = half(fields.cloud[cell]);
        ocean[cell * 4] = half(fields.current.east[cell]);
        ocean[cell * 4 + 1] = half(fields.current.north[cell]);
        ocean[cell * 4 + 2] = half(fields.sea[cell]);
        ocean[cell * 4 + 3] = half(fields.upwelling[cell] * 86400);
        aloft[cell * 4] = half(fields.mid.east[cell]);
        aloft[cell * 4 + 1] = half(fields.mid.north[cell]);
        aloft[cell * 4 + 2] = half(fields.high.east[cell]);
        aloft[cell * 4 + 3] = half(fields.high.north[cell]);
      }
      world.climate.needsUpdate = true;
      world.winds.needsUpdate = true;
      world.windsAloft.needsUpdate = true;
      world.moisture.needsUpdate = true;
      world.ocean.needsUpdate = true;
    },
    setClimateYear(year) {
      const half = DataUtils.toHalfFloat;
      const fill = (
        picture: { image: { data: unknown }; needsUpdate: boolean },
        fields: Float32Array[],
      ) => {
        const data = picture.image.data as Uint16Array;
        fields.forEach((field, channel) => {
          for (let cell = 0; cell < field.length; cell++)
            data[cell * 4 + channel] = half(field[cell]);
        });
        picture.needsUpdate = true;
      };
      fill(world.yearHeat, [year.coldest, year.warmest, year.mean, year.fourth]);
      fill(world.yearRain, [year.rain, year.driest, year.summerShare]);
      fill(world.yearSeasons, [
        year.summerDriest,
        year.summerWettest,
        year.winterDriest,
        year.winterWettest,
      ]);
    },
    setFlowTime(seconds) {
      world.uniforms.flowTime.value = seconds;
    },
    setRivers(on) {
      world.uniforms.rivers.value = on ? 1 : 0;
    },
    setHillshade(on) {
      world.uniforms.hillshade.value = on ? 1 : 0;
    },
    setBoundaries(on, halfWidthKm) {
      if (on && world.uniforms.boundaries.value === 0) boundaries.stale = true;
      world.uniforms.boundaries.value = on ? 1 : 0;
      if (halfWidthKm !== undefined) {
        // No wider than the lines are known out to, teeth and all.
        world.uniforms.boundaryWidth.value = Math.min(halfWidthKm, BOUNDARY_REACH_KM / 6.5);
      }
    },
    traceBoundaries(renderer) {
      if (!boundaries.stale || world.uniforms.boundaries.value === 0) return;
      boundaries.stale = false;
      // The lines are coloured by the faults, which must be as fresh.
      faults.run(renderer);
      lines.run(renderer);
    },
    setJitter(on) {
      world.uniforms.jitter.value = on ? 1 : 0;
    },
    setParams(next) {
      Object.assign(params, next);
      const { uniforms } = world;
      uniforms.mountainRate.value = params.mountainRate;
      uniforms.arcRate.value = params.arcRate;
      uniforms.erosionRate.value = params.erosionRate;
      uniforms.hotspotRate.value = params.hotspotRate;
      tuning.slabPull = params.slabPull;
      tuning.collisionGrip = params.collisionGrip;
      tuning.mantleDrive = params.mantleDrive;
      uniforms.shelfDrop.value = world.shelfStep(params.slopeWidthKm);
      uniforms.landCarry.value = world.landCarryFor(params.crumpleDepthKm);
      pulseHotspots(world, params.hotspots, clock.time);
    },
    reset(options) {
      boundaries.stale = true;
      grade.reset();
      flex.reset();
      mantle.reset();
      owed.years = 0;
      layOutPlanet(world, options, params, plates, clock, dice);
    },
    resetScenario(setup) {
      boundaries.stale = true;
      grade.reset();
      flex.reset();
      mantle.reset();
      owed.years = 0;
      params.hotspots = layOutScenario(world, setup, plates, clock, dice);
      pulseHotspots(world, params.hotspots, clock.time);
    },
    snapshot: (renderer) => takeSnapshot(world, renderer, plates, clock),
    stepYears,
    advance(renderer, span) {
      // A long pause must not turn into one enormous catch-up.
      const most = stepYears();
      // Only whole steps are taken, and what is asked for short of one is
      // owed to the next call. A step costs the same however short it is,
      // so asking for less must mean fewer steps, not shorter ones: taking
      // a sliver each call aged the planet slowly at the full cost.
      owed.years = Math.min(owed.years + span, most * 12);
      while (owed.years >= most) {
        const dt = most;
        owed.years -= dt;
        turnPlates(plates, dt);
        uploadPlates(world, plates);
        pulseHotspots(world, params.hotspots, clock.time);
        world.uniforms.years.value = dt;
        // Boundaries shift by a fraction of a cell a step, and their
        // direction is known a few cells either side.
        if (clock.steps % FAULTS_EVERY === 0) faults.run(renderer);
        flex.run(renderer);
        grade.run(renderer);
        renderer.compute(movePass as never);
        if (world.foldLinesKept) foldLines.run(renderer);
        renderer.compute(agePass as never);
        mantle.advance(renderer, dt);
        clock.time += dt;
        clock.steps++;
        if (clock.steps % BOUNDARIES_EVERY === 0) boundaries.stale = true;
      }
    },
    reorganise: (renderer) =>
      reorganisePlates(
        world,
        renderer,
        splitPass,
        mergePass,
        splitArc,
        surveyor,
        pieces,
        mantle,
        plates,
        clock,
        dice,
        tuning,
      ),
    pick: (direction) => pickCell(world, direction, world.uniforms.jitter.value > 0.5),
    setHover(cell) {
      world.uniforms.hoverSlot.value = cell ? cell.slot : -1;
    },
    inspect: async (renderer, cell) =>
      describeTile(world, plates, cell, await probe.read(renderer, cell.slot)),
    measure: (renderer) => measurePlanet(world, renderer, plates, clock),
    status: () => ({
      time: clock.time,
      plates: plates.filter((plate) => plate.active).length,
      welds: clock.welds,
      steps: clock.steps,
      land: clock.landShare,
      accounts: { crust: clock.owed, arcs: clock.arcOwed },
      inTransit: Math.max(clock.owed, 0) + Math.max(clock.arcOwed, 0),
      plateSpeedsCmPerYear: plates
        .filter((plate) => plate.active)
        .map((plate) => Math.hypot(...plate.spin) * PLANET_RADIUS_KM * 0.1),
      plateDriftsCmPerYear: plates
        .filter((plate) => plate.active)
        .map((plate) => Math.hypot(...plate.flow) * PLANET_RADIUS_KM * 0.1),
    }),
    dispose() {
      for (const pass of [movePass, agePass, splitPass]) pass.dispose();
      pieces.dispose();
      mergePass.dispose();
      splitArc.dispose();
      faults.dispose();
      lines.dispose();
      grade.dispose();
      flex.dispose();
      foldLines.dispose();
      mantle.dispose();
      surveyor.dispose();
      probe.dispose();
      world.climate.dispose();
      world.winds.dispose();
      world.windsAloft.dispose();
      world.moisture.dispose();
      world.ocean.dispose();
      world.yearHeat.dispose();
      world.yearRain.dispose();
      world.yearSeasons.dispose();
    },
  };
}
