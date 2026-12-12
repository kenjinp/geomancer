import { createReadbacks } from "./readbacks";
import { createPipeline, type PlatePasses } from "./pipeline";
import type { WebGPURenderer } from "three/webgpu";

import { pulseHotspots } from "./behaviours/hotspots";
import {
  COUNTERS_IN_ALL,
  PLANET_RADIUS_KM,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
} from "./constants";
import { layOutPlanet, layOutScenario } from "./initialState";

import { turnPlates, uploadPlates } from "./plates/motion";
import { reorganisePlates } from "./plates/reorganise";
import { mulberry32 } from "./random";
import { createAgeCrust } from "./systems/ageCrust";
import { createMoveCrust } from "./systems/moveCrust";

import { createCapturePieces } from "./systems/capturePieces";
import { createClimateSurface } from "./systems/climateSurface";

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
  type Plate,
  type PlateCore,
  type PlateSimParams,
} from "./types";
import { measurePlanet } from "./measure";
import { takeSnapshot } from "./snapshot";
import type { Spreads } from "./world";

import { FOLD_LINES_NEED_BUFFERS, createWorld } from "./world";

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
export function createEngine(
  level: number,
  spreads: Partial<Spreads> = {},
  /**
   * How many storage buffers one pass may bind on the device it will run
   * on (`maxStorageBuffersPerShaderStage`). With `FOLD_LINES_NEED_BUFFERS`
   * a step is several times quicker; the planet comes out the same.
   */
  storageBuffers = 8,
  afterPass?: (name: keyof PlatePasses<WebGPURenderer>) => void | Promise<void>,
) {
  const world = createWorld(level, spreads, storageBuffers >= FOLD_LINES_NEED_BUFFERS);
  const movePass = world.resources.own(createMoveCrust(world));
  const agePass = world.resources.own(createAgeCrust(world));
  const splitPass = world.resources.own(createSplitPlate(world));
  const mergePass = world.resources.own(createMergePlate(world));
  const splitArc = world.resources.own(createSplitArc(world));
  const faults = world.resources.own(createFaults(world));
  const grade = world.resources.own(createGrade(world));
  const flex = world.resources.own(createFlex(world));
  const foldLines = world.resources.own(createFoldLines(world));
  const surveyor = world.resources.own(
    createSurveyPlate(world, Math.cos(PLUME_DRAW_KM / PLANET_RADIUS_KM)),
  );
  const pieces = world.resources.own(createCapturePieces(world));
  const mantle = world.resources.own(createMantle(world));
  const params: PlateSimParams = { ...DEFAULT_PARAMS };
  let hotspots = params.hotspots;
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
  const reduce = world.counters.reduce;
  const buildPipeline = () =>
    createPipeline<WebGPURenderer>(
      {
        motion({ dt, renderer }) {
          world.resources.bind(renderer);
          turnPlates(plates, dt);
          uploadPlates(world, plates);
          pulseHotspots(world, hotspots, clock.time);
          world.uniforms.years.value = dt;
        },
        faults: ({ renderer }) => faults.run(renderer),
        flex: ({ renderer }) => flex.run(renderer),
        grade: ({ renderer }) => grade.run(renderer),
        move({ renderer }) {
          renderer.compute(movePass as never);
        },
        folds: world.foldLinesKept ? ({ renderer }) => foldLines.run(renderer) : undefined,
        age({ renderer }) {
          renderer.compute(agePass as never);
        },
        mantle: ({ renderer, dt }) => mantle.advance(renderer, dt),
        reduce: reduce
          ? ({ renderer }) => {
              renderer.compute(reduce);
            }
          : undefined,
        commit({ dt }) {
          clock.time += dt;
          clock.steps++;
        },
        reorganise: ({ renderer }) =>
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
      },
      stepYears,
      afterPass,
    );
  let pipeline = buildPipeline();

  function restart() {
    pipeline.dispose();
    pipeline = buildPipeline();
    grade.reset();
    flex.reset();
    mantle.reset();
  }

  const snapshots = createReadbacks<Awaited<ReturnType<typeof takeSnapshot>>>();
  let surfacePass: ReturnType<typeof createClimateSurface> | undefined;
  const core: PlateCore = {
    level,
    diagnostics: () => ({
      snapshots: snapshots.stats(),
      staging: world.resources.staging.stats(),
      buffers: world.resources.usage(),
      stages: pipeline.timings(),
    }),
    bytes: world.slotCount * (16 * 7 + 4),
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
    setParams(next) {
      Object.assign(params, next);
      if (next.hotspots !== undefined) hotspots = next.hotspots;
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
      pulseHotspots(world, hotspots, clock.time);
    },
    reset(options, renderer) {
      restart();
      hotspots = params.hotspots;
      layOutPlanet(world, options, params, plates, clock, dice);
      // A paused desktop needs the initial fault directions before motion.
      // Step zero still refreshes them after rotating the plates.
      if (renderer) {
        world.resources.bind(renderer);
        faults.run(renderer);
      }
    },
    resetScenario(setup, renderer) {
      restart();
      hotspots = layOutScenario(world, setup, plates, clock, dice);
      if (renderer) {
        world.resources.bind(renderer);
        faults.run(renderer);
      }
      pulseHotspots(world, hotspots, clock.time);
    },
    climateSurface(renderer) {
      world.resources.bind(renderer);
      surfacePass ??= world.resources.own(createClimateSurface(world));
      return surfacePass.read(renderer, clock);
    },
    snapshot: (renderer) =>
      snapshots.read(renderer, clock.planet, clock.steps, () =>
        takeSnapshot(world, renderer, plates, clock),
      ),
    stepYears,
    advance: (renderer, span) => pipeline.advance(renderer, span),
    runSteps: (renderer, count) => pipeline.runSteps(renderer, count),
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
      clock.planet++;
      pipeline.dispose();
      world.resources.dispose();
    },
  };
  return { core, world, mantle, grade, clock, plates };
}
export function createPlateCore(
  level: number,
  spreads: Partial<Spreads> = {},
  storageBuffers = 8,
): PlateCore {
  return createEngine(level, spreads, storageBuffers).core;
}
