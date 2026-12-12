import { If, float, max, min, mix, pow, select, storage, uniform, vec4 } from "three/tsl";
import { type Node, type WebGPURenderer } from "three/webgpu";
import {
  CRUST_DENSITY,
  LAND_METRES,
  MANTLE_DENSITY,
  SEDIMENT_FLOATS,
  SEDIMENT_PER_CRUST,
  UNDER_WATER,
  USUAL_EROSION,
} from "../constants";
import { elevationOf } from "../crust";
import type { CellPass, World } from "../world";

/** Water that has nowhere to go yet stands this high: above anything. */
const UNREACHED = 8;
/**
 * How much faster a river cuts for a steeper bed: as its slope to this
 * power. A river only cuts in floods big enough to move what lies on its
 * bed, and on a gentle slope few are, so cutting falls off faster than
 * the slope does. Fitted to measured rates the world over it comes out
 * near two. This is what lets old low ground last: at half the slope a
 * river cuts a quarter as fast, so a worn-down shield goes on standing a
 * few hundred metres up for a thousand million years while a steep
 * range is taken down in tens of millions.
 */
const SLOPE_POWER = 2;
/**
 * How much more it cuts for the land that drains through it: as its
 * basin's area to this power. Rivers grade themselves so that slope
 * falls as area to the 0.45 downstream, which fixes this against the
 * slope's power.
 */
const AREA_POWER = 0.45 * SLOPE_POWER;
/** The slope and basin (one cell of the finest grid, 500 square km) at which the erodibilities below were fitted: a mountain front. */
const FRONT_SLOPE = 0.05;
const FRONT_AREA = 5e8;
/**
 * How readily a river cuts its bed, in metres a year on a mountain front
 * (`FRONT_SLOPE`, `FRONT_AREA`): about 8 cm in a thousand years through
 * the hard old rock of a continent's crust, twenty-five times that
 * through loose sediment. So a river strips the cover off quickly and
 * then works slowly on what is under it.
 */
const ROCK_ON_FRONT = 8e-5;
const SEDIMENT_ON_FRONT = 2e-3;
const perPower = FRONT_AREA ** AREA_POWER * FRONT_SLOPE ** SLOPE_POWER;
const ROCK_ERODIBILITY = ROCK_ON_FRONT / perPower;
const SEDIMENT_ERODIBILITY = SEDIMENT_ON_FRONT / perPower;
/**
 * How readily a river's load settles out of it: the speed its grains sink
 * at over the depth of water that falls on its basin in the same time.
 * Measured against real rivers it comes out near one.
 */
const SETTLING = 1;
/** How much higher a lake's level is taken to stand a cell further from its outlet, as a height: about a metre. */
const SPILL = 2e-4;
/** The uplift map shows the rate averaged over about this long, in million years. */
const UPLIFT_AVERAGED_MYR = 3;
/** No cell takes this one's water. */
const NOWHERE = -1;
/** The most of its drop to the next cell that a cell may lose in one step: past this the sums overshoot. */
const MOST_OF_DROP = 0.5;

/**
 * Rivers: where water runs, what it cuts, and where it lays that down.
 *
 * Water. Each cell sends its water to the cell beside it where water
 * stands lowest, over ground with its hollows filled to their rims (the
 * level a lake would stand at), so that followed downhill it always
 * reaches the sea. A cell's basin is itself and the basins of the cells
 * that send theirs to it. Under the sea it runs on down the sea bed.
 *
 * Cutting. A river cuts its bed faster the steeper it runs and the more
 * water is in it: by the stream power law, as its slope squared times its
 * basin's area to a power a little under one (`SLOPE_POWER`,
 * `AREA_POWER`). Nothing else decides where the
 * valleys are: a great river on a gentle slope cuts as fast as a brook on
 * a steep one, so rivers grade themselves long and gentle, and the ground
 * between them is left standing.
 *
 * Carrying. What is cut is carried down the same path as the water, and
 * each cell passes on what comes to it and what it cuts itself. Where a
 * river meets the sea it fills the sea to the surface and no higher (a
 * delta), and what is left over runs on down the sea bed, filling each
 * hollow it comes to no higher than the surface. So each river builds its own delta from its own
 * basin's rock.
 *
 * All of it is worked out a cell at a time and carried one cell further
 * each step, which is far faster than land changes. What each cell gains
 * or loses is kept beside the faults (`world.fault`, second number), where
 * the ageing pass can read it without another buffer: rock lost in a
 * million years where it is negative, sediment gained where positive.
 */
export function createGrade(world: CellPass & Pick<World, "fault" | "uniforms">) {
  // For each cell: (sediment passing on from here in a million years, in
  // heights of one cell; cells draining through here; the cell this one
  // drains to; the level water stands at).
  const attributes = [0, 1].map(() =>
    world.resources.buffer("grade", new Float32Array(world.slotCount * 4), 4),
  );
  const [first, second] = attributes.map((a) => storage(a, "vec4", world.slotCount));
  // How fast tectonics is raising each cell (`systems/ageCrust.ts`),
  // averaged over a few million years for the map of it: arcs and
  // volcanoes add their rock in bursts.
  const upliftAttribute = world.resources.buffer("grade", new Float32Array(world.slotCount), 1);
  const uplift = storage(upliftAttribute, "float", world.slotCount);
  /** 1 on the first step of a new planet, when nothing has been traced yet. */
  const fresh = uniform(1);

  const cellArea = (world.cellKm * world.cellKm * Math.sqrt(3)) / 2;
  // A drop of one unit of height to the next cell is this slope, metres in a metre.
  const slopePerDrop = LAND_METRES / (world.cellKm * 1000);
  const heightAt = (slot: Node) =>
    elevationOf(
      world.rest.read[0].element(slot),
      world.crust.read[0].element(slot),
      world.tag.read[0].element(slot),
      world.fault.node.element(slot).z,
    );

  const tracing = (from: Node, to: Node) =>
    world.forEachCell((slot, cell) => {
      const { years, erosionRate } = world.uniforms;
      const height = heightAt(slot).toVar();
      const lowestWater = float(UNREACHED).toVar();
      const drainsTo = float(NOWHERE).toVar();
      const basin = float(1).toVar();
      const arriving = float(0).toVar();
      world.forEachNeighbour(cell, (neighbour) => {
        const theirs = from.element(neighbour).toVar();
        If(theirs.w.lessThan(lowestWater), () => {
          lowestWater.assign(theirs.w);
          drainsTo.assign(float(neighbour));
        });
        If(theirs.z.equal(float(slot)), () => {
          basin.addAssign(theirs.y);
          arriving.addAssign(theirs.x);
        });
      });
      const water = float(0).toVar();
      const passing = float(0).toVar();
      // What the rivers do to this column in a million years.
      const change = float(0).toVar();
      If(height.greaterThan(0), () => {
        water.assign(min(max(height, lowestWater.add(SPILL)), UNREACHED));
        // The drop to where the water goes: to the sea's surface, not its bed.
        const drop = max(height.sub(max(lowestWater, 0)), 0).toVar();
        const area = basin.mul(cellArea * 1e6);
        // What the river could cut in a million years, for each unit of
        // erodibility, as thickness of bed.
        const perDrop = pow(area, AREA_POWER)
          .mul(slopePerDrop ** SLOPE_POWER)
          .mul(erosionRate.div(USUAL_EROSION))
          .mul(1e6 / LAND_METRES)
          .toVar();
        const power = perDrop.mul(pow(drop, SLOPE_POWER)).toVar();
        const most = drop.mul(MOST_OF_DROP).div(max(years, 1e-6)).toVar();
        // What it could lift from a bed of loose sediment, for each unit of drop to that power.
        const softPerDrop = perDrop.mul(SEDIMENT_ERODIBILITY * SEDIMENT_FLOATS);
        const soft = min(power.mul(SEDIMENT_ERODIBILITY * SEDIMENT_FLOATS), most).toVar();
        // Laying down. What a river carries settles out of it all the
        // time, at a rate that goes as its load over the water it has to
        // keep that load moving (`SETTLING`). On a steep bed it is picked
        // straight up again; on a gentle one more settles than the river
        // can lift, and the bed builds up until it is steep enough to
        // carry what comes: a plain of river sediment, sloping to the
        // sea. Still water (a hollow not yet full) drops all of it, and
        // fills no higher than its rim.
        const flowing = drop.greaterThan(0);
        const settling = select(flowing, arriving.mul(SETTLING).div(basin), arriving);
        const builds = select(
          flowing,
          max(pow(settling.div(softPerDrop), 1 / SLOPE_POWER).sub(drop), 0),
          max(lowestWater.add(SPILL).sub(height), 0),
        ).div(max(years, 1e-6));
        const laid = min(settling, soft.add(builds)).toVar();
        // Loose sediment goes first, what has just settled and what lay
        // here before, and is carried as it is. Each layer is kept as the
        // height it adds, so that is what it loses.
        const loose = min(
          soft,
          max(world.rest.read[0].element(slot).z, 0).div(max(years, 1e-6)).add(laid),
        ).toVar();
        // For the rest of the step it is on bedrock: rock cut from the
        // crust becomes a thicker, lighter pile of the same weight.
        const onRock = select(
          soft.greaterThan(1e-12),
          float(1).sub(loose.div(max(soft, 1e-12))),
          0,
        );
        const hard = min(
          power.mul(ROCK_ERODIBILITY * (1 - CRUST_DENSITY / MANTLE_DENSITY)).mul(onRock),
          max(most.sub(loose), 0),
        ).toVar();
        change.assign(laid.sub(loose).sub(hard));
        passing.assign(arriving.sub(laid).add(loose).add(hard.mul(SEDIMENT_PER_CRUST)));
      }).Else(() => {
        // Under the sea: water is the sea bed itself, and what is not
        // laid here runs on to the lowest bed beside it.
        water.assign(height);
        basin.assign(0);
        // Room up to the surface, and a metre over: sediment lifts a
        // drowned column by more than its own height, since it pushes the
        // water off. No hollow takes more than fills it, whether it is a
        // pit in a shelf or a basin inland that lies below the sea. Once
        // full it is land, a metre high, and what comes after runs across
        // it to the next: that is how a delta grows outward.
        const room = max(float(SPILL).sub(height), 0).div(UNDER_WATER).div(max(years, 1e-6));
        const laid = min(arriving, room).toVar();
        change.assign(laid);
        passing.assign(arriving.sub(laid));
      });
      If(fresh.greaterThan(0.5), () => {
        basin.assign(1);
        passing.assign(0);
        change.assign(0);
        water.assign(select(height.greaterThan(0), float(UNREACHED), height));
      });
      to.element(slot).assign(vec4(passing, min(basin, 1e7), drainsTo, water));
      const kept = world.fault.node.element(slot);
      const averaged = uplift.element(slot);
      averaged.assign(
        select(
          fresh.greaterThan(0.5),
          float(0),
          mix(averaged, kept.w, min(years.div(UPLIFT_AVERAGED_MYR), 1)),
        ),
      );
      kept.assign(vec4(kept.x, change, kept.zw));
    });
  const there = tracing(first, second).setName(`plateSimGradeThere${world.level}`);
  const back = tracing(second, first).setName(`plateSimGradeBack${world.level}`);
  const state = { runs: 0 };
  return {
    /**
     * For drawing: (sediment passing on, cells draining through, where it
     * drains to, water level) for each cell, a step old at most, and the
     * area of a cell in square km.
     */
    read: storage(attributes[0], "vec4", world.slotCount).toReadOnly(),
    /** For drawing: how fast tectonics is raising each cell, in heights per million years. */
    uplift: storage(upliftAttribute, "float", world.slotCount).toReadOnly(),
    cellArea,
    run(renderer: WebGPURenderer) {
      renderer.compute((state.runs % 2 === 0 ? there : back) as never);
      state.runs++;
      fresh.value = 0;
    },
    /** A new planet: forget every river. */
    reset() {
      // These two buffers are visible even while a new planet is paused.
      // Their CPU mirrors are still zero. Discard the old GPU contents.
      if (state.runs) {
        attributes[0].needsUpdate = true;
        upliftAttribute.needsUpdate = true;
      }
      state.runs = 0;
      fresh.value = 1;
    },
    dispose() {
      there.dispose();
      back.dispose();
    },
  };
}

export type Grade = ReturnType<typeof createGrade>;
