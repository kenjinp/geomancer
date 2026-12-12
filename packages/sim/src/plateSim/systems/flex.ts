import { If, float, storage, uniform, vec4 } from "three/tsl";
import { type WebGPURenderer } from "three/webgpu";
import { SEA_LEVEL_CRUST } from "../constants";
import { isContinent } from "../crust";
import type { CellPass, World } from "../world";

/** How far a plate spreads a load sideways, in km: it is stiff over about this distance. */
const REACH_KM = 100;
/**
 * How much of the difference between a place's load and the load around it
 * shows as height. Crust floating freely stands 15% of its thickness above
 * the level it would sink to; carried by the plate around it instead, it
 * would stand at all of it. A plate carries only part: it is broken and
 * weak wherever it has been built on or pulled apart.
 */
const STIFFNESS = 0.6;

/**
 * Flex: how far the plate is bent up or down under each cell.
 *
 * Height in this simulation is worked out one column at a time: crust
 * floats, and each column stands as high as its own thickness floats it
 * (`crust.ts`). A real plate is stiff. It shares a load out over a hundred
 * km or so, so a mountain belt presses the ground down beside it into a
 * trough (a foreland basin), and where crust has been thinned or carried
 * away the plate springs up along the edge of the hole (the shoulders of a
 * rift).
 *
 * The load on a column is what stands on or is missing from a continent of
 * ordinary thickness: its crust beyond that thickness, with its sediment
 * and volcanic rock. Sea floor is made in balance and carries none. Each
 * step the load is spread a little further between neighbours, which
 * settles to the load averaged over the plate's reach. Where a column
 * carries less than that average the plate holds it down, and where more,
 * up, by a share of the difference.
 *
 * The result is the third number of `world.fault`, a height that every
 * reading of elevation adds on (`elevationOf`).
 */
export function createFlex(world: CellPass & Pick<World, "fault">) {
  const spreads = () =>
    storage(
      world.resources.buffer("flex", new Float32Array(world.slotCount), 1),
      "float",
      world.slotCount,
    );
  const first = spreads();
  const second = spreads();
  // A cell's share settles at the mean of its neighbours' with this much of its own load mixed in.
  const own = 6 / (REACH_KM / world.cellKm) ** 2;
  /** 1 on the first step of a new planet, when nothing has been spread yet. */
  const fresh = uniform(1);

  const spreading = (from: ReturnType<typeof spreads>, to: ReturnType<typeof spreads>) =>
    world.forEachCell((slot, cell) => {
      const rest = world.rest.read[0].element(slot).toVar();
      const crust = world.crust.read[0].element(slot).toVar();
      const tag = world.tag.read[0].element(slot).toVar();
      const continent = isContinent(crust).toVar();
      const load = float(0).toVar();
      If(continent, () => {
        load.assign(crust.x.sub(SEA_LEVEL_CRUST).add(rest.z).add(tag.w));
      });
      const around = float(0).toVar();
      const sides = float(0).toVar();
      world.forEachNeighbour(cell, (neighbour) => {
        around.addAssign(from.element(neighbour));
        sides.addAssign(1);
      });
      const spread = around.add(load.mul(own)).div(sides.add(own)).toVar();
      If(fresh.greaterThan(0.5), () => {
        spread.assign(load);
      });
      to.element(slot).assign(spread);
      const flex = float(0).toVar();
      If(continent, () => {
        flex.assign(load.sub(spread).mul(STIFFNESS));
      });
      const kept = world.fault.node.element(slot);
      kept.assign(vec4(kept.xy, flex, kept.w));
    });
  const there = spreading(first, second).setName(`plateSimFlexThere${world.level}`);
  const back = spreading(second, first).setName(`plateSimFlexBack${world.level}`);
  const state = { runs: 0 };
  return {
    run(renderer: WebGPURenderer) {
      renderer.compute((state.runs % 2 === 0 ? there : back) as never);
      state.runs++;
      fresh.value = 0;
    },
    /** A new planet: start again from the loads as they are laid out. */
    reset() {
      state.runs = 0;
      fresh.value = 1;
    },
    dispose() {
      there.dispose();
      back.dispose();
    },
  };
}
