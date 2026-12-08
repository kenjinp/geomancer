import { Fn, If, abs, cross, dot, floor, instanceIndex, uniform, vec4 } from "three/tsl";
import { Vector3, type WebGPURenderer } from "three/webgpu";
import { CAUSE_UNDER_SEA_FLOOR, restPosition, turn, unpackPush } from "../crust";
import type { World } from "../world";

/**
 * Squeeze over a slab is 0.7 at the trench and fades through sea floor by
 * `exp(-km / 250)`: the strip squeezed harder than this is the 450 km
 * nearest the trench, forearc and the whole of the arc together.
 */
const STRIP = 0.12;

/**
 * Split the arc off a plate: every parcel of plate `from` that lies over a
 * sinking slab of sea floor, within 450 km of the trench, is handed to
 * plate `to`.
 *
 * Only the edge of the plate that leads the way the new plate is to move:
 * `axis` is the turn it is being given towards its trench, and a parcel is
 * taken if that turn carries it on from `behind`, a place well back from
 * the trench, along the line it is squeezed from. A trench the plate would
 * slide along is left, and so is one on its far side, which the strip
 * would be carried away from. (The record of a push keeps its line, not
 * which way along it, so it cannot tell the two sides apart by itself.)
 *
 * Run once when a back-arc basin begins to open (see `plates/backArc.ts`).
 */
export function createSplitArc(world: World) {
  const from = uniform(0);
  const to = uniform(0);
  const axis = uniform(new Vector3(0, 0, 1));
  const behind = uniform(new Vector3(0, 0, 1));
  const rest = world.rest.write[0];
  const tags = world.tag.read[0];
  const crusts = world.crust.read[0];
  const pass = Fn(() => {
    const parcel = rest.element(instanceIndex).toVar();
    If(parcel.w.equal(from), () => {
      const tag = tags.element(instanceIndex).toVar();
      const squeeze = crusts.element(instanceIndex).y;
      If(floor(tag.x).equal(CAUSE_UNDER_SEA_FLOOR).and(squeeze.greaterThan(STRIP)), () => {
        const rotation = world.plateRotation(from);
        const at = turn(rotation, restPosition(parcel)).toVar();
        const going = cross(axis, at).toVar();
        const leads = dot(going, at.sub(behind)).greaterThan(0);
        const pushed = turn(rotation, unpackPush(tag));
        If(leads.and(abs(dot(going, pushed)).greaterThan(0.3)), () => {
          rest.element(instanceIndex).assign(vec4(parcel.xyz, to));
        });
      });
    });
  })()
    .compute(world.slotCount)
    .setName(`plateSimSplitArc${world.level}`);
  return {
    /**
     * Hand the arc of plate number `fromPlate` (from 0) to `toPlate`, which
     * is to turn about `towards`: all of it that lies ahead of `back`.
     */
    run(
      renderer: WebGPURenderer,
      fromPlate: number,
      toPlate: number,
      towards: [number, number, number],
      back: [number, number, number],
    ) {
      behind.value.set(back[0], back[1], back[2]);
      from.value = fromPlate + 1;
      to.value = toPlate + 1;
      axis.value.set(towards[0], towards[1], towards[2]);
      renderer.compute(pass as never);
    },
    dispose: () => pass.dispose(),
  };
}

export type SplitArc = ReturnType<typeof createSplitArc>;
