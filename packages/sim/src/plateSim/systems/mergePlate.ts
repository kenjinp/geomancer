import { Fn, If, instanceIndex, uniform, vec4 } from "three/tsl";
import type { Node, WebGPURenderer } from "three/webgpu";
import { hasPush, packPush, packRest, restPosition, turn, turnBack, unpackPush } from "../crust";
import type { World } from "../world";

/**
 * Merge two plates into one: every parcel of plate `from` is handed to
 * plate `to`.
 *
 * Nothing moves. Each parcel is given the rest position on its new plate
 * that leaves it where it is, and the direction it remembers being pushed
 * from is turned the same way. Run once when the plates decide two of them
 * have become one (see `plates/welding.ts`).
 */
export function createMergePlate(world: World) {
  const from = uniform(0);
  const to = uniform(0);
  const rest = world.rest.write[0];
  const tag = world.tag.write[0];
  const pass = Fn(() => {
    const parcel = rest.element(instanceIndex).toVar();
    If(parcel.w.equal(from), () => {
      // Out of the old plate's frame and into the new one's.
      const reframe = (direction: Node) =>
        turnBack(world.plateRotation(to), turn(world.plateRotation(from), direction));
      rest.element(instanceIndex).assign(packRest(reframe(restPosition(parcel)), parcel.z, to));
      const mark = tag.element(instanceIndex).toVar();
      If(hasPush(mark), () => {
        tag
          .element(instanceIndex)
          .assign(vec4(mark.x, packPush(reframe(unpackPush(mark))), mark.w));
      });
    });
  })()
    .compute(world.slotCount)
    .setName(`plateSimMerge${world.level}`);
  return {
    /** Hand plate number `fromPlate` (from 0) to `toPlate`. The plates' rotations must be uploaded. */
    run(renderer: WebGPURenderer, fromPlate: number, toPlate: number) {
      from.value = fromPlate + 1;
      to.value = toPlate + 1;
      renderer.compute(pass as never);
    },
    dispose: () => pass.dispose(),
  };
}

export type MergePlate = ReturnType<typeof createMergePlate>;
