import { counterBanks, counterBank } from "./plateCounters";
import { hexCellCount } from "@geomancer/hex";
import { hexCanonical, hexCellsEqual, hexCenter, hexLocate, hexNeighbor } from "@geomancer/hex/tsl";
import {
  Fn,
  Loop,
  If,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cross,
  dot,
  float,
  floor,
  instanceIndex,
  int,
  ivec2,
  length,
  max,
  min,
  normalize,
  round,
  storage,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Node, type WebGPURenderer } from "three/webgpu";
import { CONTINENT_DRAG, PLANET_RADIUS_KM, PLATE_SIM_MAX_PLATES } from "../constants";
import { CAUSE_UNDER_CONTINENT, CAUSE_UNDER_SEA_FLOOR, isContinent } from "../crust";
import type { CellPass } from "../world";

/** The mantle is kept on a grid this coarse: cells about 350 km across. */
const MANTLE_LEVEL = 5;
/** How often the mantle is brought up to date, in million years. */
const EVERY_MYR = 0.5;
/** Heat of mantle that nothing is warming or cooling. */
const NEUTRAL = 0.5;
/** How long the mantle under a place takes to come to the heat its lid gives it, in million years. */
const RESPONSE_MYR = 100;
/** How fast heat spreads sideways as the mantle stirs, in square km per million years. */
const STIRRING = 20000;
/** What a whole cell of each kind of lid adds to the heat the mantle settles at. */
const UNDER_CONTINENT = 0.5;
const UNDER_YOUNG_FLOOR = -0.3;
/**
 * And what a trench crossing the cell adds. A slab is a line, not an area:
 * it is counted by its length against the cell's width, so that it cools
 * the mantle the same however fine the surface grid is.
 */
const UNDER_SLAB = -1;
/** Sea floor younger than this is still venting the heat it came up with, in million years. */
const YOUNG_MYR = 20;
/** How far the pull of a warm or cold place reaches through the mantle, in km: about one and a half times its depth. */
const FLOW_REACH_KM = 4000;
/** How fast the mantle flows at the surface, in top plate speeds, down a slope of one unit of push in 1,000 km. */
const FLOW_PER_SLOPE = 25;
/** The flow under each plate is added up in whole numbers of 1/`DRIVE_SCALE`. */
export const DRIVE_SCALE = 64;
/** What is added up for each plate: the turn the flow under it gives, about three axes, and how much plate that was. */
const DRIVES = 4;
/** What is counted for each mantle cell: surface cells over it, then those that are continent, over a slab, young floor. */
const TALLIES = 4;

/**
 * Mantle: the heat under the plates, fixed in space while they ride over it.
 *
 * The mantle loses its heat through the lid above it, and what the lid is
 * decides how much. A continent is a blanket: mantle under one warms. Young
 * sea floor is thin and vents heat. Where a plate sinks, a cold slab goes
 * down into it. Left alone the mantle stirs, which spreads heat sideways
 * over a thousand km or so in a hundred million years.
 *
 * So one number is kept for each cell of a coarse grid: the heat there,
 * 0.5 where nothing is acting on it. Each update the surface is counted
 * into the mantle cells beneath it (`count`), and the heat moves towards
 * what that lid gives, and towards its neighbours (`warm`).
 *
 * Mantle flows at the surface from hot to cold: it rises under the warm
 * places and sinks under the cold ones. Mantle is so stiff that the flow
 * answers at once and from far off: a warm region pushes on everything
 * within a few thousand km. So beside the heat each cell keeps a push,
 * which is the heat around it out to that reach (each cell's push eases
 * towards its neighbours' and its own heat, a little every update, which
 * settles to just that), and the flow runs down the slope of the push
 * (both worked out in `warm`). `count`
 * adds up, for every plate, the turn that the flow under each of its cells
 * would give it, continent counting for more as it does in the drag
 * (`plates/forces.ts`). That sum is the flow a plate rides (`plates/mantle.ts`).
 *
 * The mantle takes a hundred million years to answer its lid, so a
 * continent on the move leaves only a faint warm trail; it takes a big one
 * that sits still to build an upwelling under itself.
 */
export function createMantle(world: CellPass) {
  const level = Math.max(Math.min(world.level - 1, MANTLE_LEVEL), 2);
  const n = 2 ** level;
  const width = 2 * n + 1;
  const slotCount = width * width;
  const cellAngle = Math.sqrt((4 * Math.PI) / hexCellCount(level));
  const cellKm = cellAngle * PLANET_RADIUS_KM;
  const slotOf = (cell: Node) => uint(cell.x.add(n)).add(uint(cell.y.add(n)).mul(uint(width)));
  // For each mantle cell: its heat, and the push on the mantle there.
  const heats = () =>
    storage(
      world.resources.buffer("mantle", new Float32Array(slotCount * 2), 2),
      "vec2",
      slotCount,
    );
  // A cell's push settles at the mean of its neighbours' with this much of its own heat mixed in.
  const own = 6 / (FLOW_REACH_KM / cellKm) ** 2;
  const settled = heats();
  const between = heats();
  // For drawing. A node of its own: marking `settled` read-only would mark it for the passes that write it.
  const settledRead = storage(settled.value, "vec2", slotCount).toReadOnly();
  const tally = storage(
    world.resources.buffer("mantle", new Uint32Array(slotCount * TALLIES), 1),
    "uint",
    slotCount * TALLIES,
  ).toAtomic();
  const flowAttribute = world.resources.buffer("mantle", new Float32Array(slotCount * 4), 4);
  const flows = storage(flowAttribute, "vec4", slotCount);
  const driveAttribute = world.resources.buffer(
    "mantle",
    new Int32Array(PLATE_SIM_MAX_PLATES * DRIVES),
    1,
  );
  const drive = storage(driveAttribute, "int", PLATE_SIM_MAX_PLATES * DRIVES).toAtomic();
  const banks = counterBanks(world.level);
  const stride = PLATE_SIM_MAX_PLATES * DRIVES;
  const sums =
    banks > 1
      ? storage(
          world.resources.buffer("mantle", new Int32Array(banks * stride), 1),
          "int",
          banks * stride,
        ).toAtomic()
      : drive;
  const clear = Fn(() => {
    atomicStore(sums.element(instanceIndex), int(0));
  })()
    .compute(banks * stride)
    .setName(`plateSimMantleClear${world.level}`);
  const reduce =
    banks > 1
      ? Fn(() => {
          const sum = int(0).toVar();
          Loop(banks, ({ i }) => {
            sum.addAssign(atomicLoad(sums.element(instanceIndex.add(uint(i).mul(uint(stride))))));
          });
          atomicStore(drive.element(instanceIndex), sum);
        })()
          .compute(stride)
          .setName(`plateSimMantleReduce${world.level}`)
      : undefined;
  /** Million years one `warm` pass covers, and 1 on a new planet's first update. */
  const years = uniform(0);
  const fresh = uniform(1);

  // Every surface cell is counted into the mantle cell under it.
  const count = world
    .forEachCell((slot, cell) => {
      const crust = world.crust.read[0].element(slot).toVar();
      const cause = floor(world.tag.read[0].element(slot).x);
      const center = hexCenter(cell, int(world.level)).toVar();
      const below = slotOf(hexLocate(center, level)).toVar();
      const under = below.mul(uint(TALLIES)).toVar();
      // The turn the flow here gives the plate above: its hold on a continent is stronger.
      const plate = int(world.rest.read[0].element(slot).w).toVar();
      If(plate.greaterThan(0), () => {
        const hold = float(1).toVar();
        If(isContinent(crust), () => {
          hold.assign(CONTINENT_DRAG);
        });
        const turning = cross(center, flows.element(below).xyz).mul(hold).mul(DRIVE_SCALE).toVar();
        const row = plate.sub(1).mul(DRIVES).toVar();
        if (banks > 1) row.addAssign(int(counterBank(banks)).mul(stride));
        atomicAdd(sums.element(row), int(round(turning.x)));
        atomicAdd(sums.element(row.add(1)), int(round(turning.y)));
        atomicAdd(sums.element(row.add(2)), int(round(turning.z)));
        atomicAdd(sums.element(row.add(3)), int(hold));
      });
      atomicAdd(tally.element(under), uint(1));
      If(isContinent(crust), () => {
        atomicAdd(tally.element(under.add(uint(1))), uint(1));
      }).ElseIf(crust.w.lessThan(YOUNG_MYR), () => {
        atomicAdd(tally.element(under.add(uint(3))), uint(1));
      });
      If(cause.equal(CAUSE_UNDER_CONTINENT).or(cause.equal(CAUSE_UNDER_SEA_FLOOR)), () => {
        atomicAdd(tally.element(under.add(uint(2))), uint(1));
      });
    })
    .setName(`plateSimMantleCount${world.level}`);

  const share = (2 / 3) * (STIRRING / (cellKm * cellKm));
  const warming = (from: ReturnType<typeof heats>, to: ReturnType<typeof heats>, last: boolean) =>
    Fn(() => {
      const slot = uint(instanceIndex).toVar();
      const cell = ivec2(int(slot.mod(uint(width))).sub(n), int(slot.div(uint(width))).sub(n));
      If(hexCellsEqual(hexCanonical(cell, int(level)), cell), () => {
        const was = from.element(slot).toVar();
        const heat = was.x.toVar();
        const row = slot.mul(uint(TALLIES)).toVar();
        const cells = max(float(atomicLoad(tally.element(row))), 1).toVar();
        const lid = (k: number, effect: number) =>
          float(atomicLoad(tally.element(row.add(uint(k)))))
            .div(cells)
            .mul(effect);
        const trench = min(
          float(atomicLoad(tally.element(row.add(uint(2))))).mul(world.cellKm / cellKm),
          2,
        );
        const wanted = float(NEUTRAL)
          .add(lid(1, UNDER_CONTINENT))
          .add(trench.mul(UNDER_SLAB))
          .add(lid(3, UNDER_YOUNG_FLOOR));
        const stirred = float(0).toVar();
        const here = hexCenter(cell, int(level)).toVar();
        const slope = vec3(0).toVar();
        const pushes = float(0).toVar();
        const sides = float(0).toVar();
        for (let k = 0; k < 6; k++) {
          const neighbour = hexNeighbor(cell, int(level), int(k)).toVar();
          If(neighbour.z.equal(1), () => {
            const beside = from.element(slotOf(neighbour)).toVar();
            stirred.addAssign(beside.x.sub(heat));
            pushes.addAssign(beside.y);
            sides.addAssign(1);
            if (last) {
              const there = hexCenter(neighbour.xy, int(level)).toVar();
              const way = there.sub(here.mul(dot(here, there)));
              slope.addAssign(normalize(way).mul(beside.y.sub(was.y)));
            }
          });
        }
        const push = pushes.add(heat.sub(NEUTRAL).mul(own)).div(sides.add(own)).toVar();
        if (last) {
          // Six neighbours a cell apart: the slope is a third of the sum, per cell. Flow runs down it.
          const flow = slope.mul(-FLOW_PER_SLOPE / 3 / (cellKm / 1000)).toVar();
          const pace = length(flow);
          flows.element(slot).assign(vec4(flow.div(max(pace, 1)), 0));
        }
        heat.addAssign(
          wanted
            .sub(heat)
            .mul(min(years.div(RESPONSE_MYR), 1))
            .add(stirred.mul(min(years.mul(share), 0.15))),
        );
        If(fresh.greaterThan(0.5), () => {
          heat.assign(NEUTRAL);
          push.assign(0);
        });
        to.element(slot).assign(vec2(heat, push));
        if (last)
          for (let k = 0; k < TALLIES; k++) atomicStore(tally.element(row.add(uint(k))), uint(0));
      });
    })()
      .compute(slotCount)
      .setName(`plateSimMantleWarm${last ? "Back" : "There"}${world.level}`);
  // Two halves, so the heat ends up back where the map reads it.
  const there = warming(settled, between, false);
  const back = warming(between, settled, true);
  const sequence = [clear, count, there, back];
  if (reduce) sequence.push(reduce);
  const state = { waited: 0 };

  function decodeDrive(sums: Int32Array): ([number, number, number] | undefined)[] {
    return Array.from({ length: PLATE_SIM_MAX_PLATES }, (_, p) => {
      const hold = sums[p * DRIVES + 3] * DRIVE_SCALE;
      if (hold <= 0) return undefined;
      return [sums[p * DRIVES] / hold, sums[p * DRIVES + 1] / hold, sums[p * DRIVES + 2] / hold];
    });
  }

  return {
    driveAttribute,
    decodeDrive,
    /** Let `span` million years pass; the mantle is brought up to date every so often. */
    advance(renderer: WebGPURenderer, span: number) {
      state.waited += span;
      if (state.waited < EVERY_MYR) return;
      years.value = state.waited / 2;
      state.waited = 0;
      renderer.compute(sequence);
      fresh.value = 0;
    },
    /** A new planet: the mantle starts even. */
    reset() {
      // count uses the previous flow before warming computes the next one.
      flowAttribute.needsUpdate = true;
      fresh.value = 1;
      state.waited = EVERY_MYR;
    },
    level,
    cellAngle,
    slotOf,
    drive,
    heat: settledRead,
    fresh,
    neutral: NEUTRAL,
    dispose() {
      for (const pass of sequence) pass.dispose();
    },
  };
}

export type Mantle = ReturnType<typeof createMantle>;
