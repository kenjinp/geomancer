import { If, float } from "three/tsl";
import type { WebGPURenderer } from "three/webgpu";
import { foldAt } from "../behaviours/folds";
import { hasPush, isContinent, restPosition, unpackPush } from "../crust";
import type { World } from "../world";

/**
 * Where each cell's crust lies among its folds (`foldAt`), kept in
 * `world.fold` for the cells around it to read.
 *
 * Crust buckles by flowing between a cell and each of its neighbours
 * toward the folded shape (`behaviours/surroundings.ts`), which needs the
 * fold at both ends. Working a neighbour's out where it is needed did it
 * seven times over for every cell, and it is the costly part of a step;
 * here it is done once, between the two passes of a step, from the crust
 * as the move left it (`[1]`), which is what the ageing pass reads of its
 * neighbours.
 */
export function createFoldLines(world: World) {
  const pass = world
    .forEachCell((slot) => {
      const tag = world.tag.read[1].element(slot).toVar();
      const fold = float(0).toVar();
      If(isContinent(world.crust.read[1].element(slot)).and(hasPush(tag)), () => {
        fold.assign(foldAt(world, restPosition(world.rest.read[1].element(slot)), unpackPush(tag)));
      });
      world.fold.node.element(slot).assign(fold);
    })
    .setName(`plateSimFoldLines${world.level}`);
  return {
    run(renderer: WebGPURenderer) {
      renderer.compute(pass as never);
    },
    dispose() {
      pass.dispose();
    },
  };
}
