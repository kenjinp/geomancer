import { Fn, storage, uint, uniform } from "three/tsl";
import type { WebGPURenderer } from "three/webgpu";
import type { CellPass, World } from "../world";

/**
 * Probe: copy one cell's state into a tiny buffer so it can be read back.
 *
 * The state lives on the GPU and is megabytes in size; reading all of it to
 * show one tile would stall the page. This pass runs a single thread that
 * copies the records of the chosen cell, and only those 64 bytes come
 * back.
 */
export function createProbe(world: CellPass & Pick<World, "fault">) {
  const attribute = world.resources.buffer("probe", new Float32Array(16), 4);
  const out = storage(attribute, "vec4", 4);
  const slot = uniform(0, "uint");
  const pass = Fn(() => {
    out.element(uint(0)).assign(world.rest.read[0].element(slot));
    out.element(uint(1)).assign(world.crust.read[0].element(slot));
    out.element(uint(2)).assign(world.tag.read[0].element(slot));
    out.element(uint(3)).assign(world.fault.node.element(slot));
  })()
    .compute(1)
    .setName(`plateSimProbe${world.level}`);

  return {
    /** The cell's (rest, crust, tag, fault) records as sixteen numbers. */
    async read(renderer: WebGPURenderer, cellSlot: number): Promise<Float32Array> {
      slot.value = cellSlot;
      renderer.compute(pass as never);
      return new Float32Array(await world.resources.staging.read(renderer, attribute));
    },
    dispose: () => pass.dispose(),
  };
}
