import { hexCanonical, hexCenter, hexLocate } from "@geomancer/hex";
import type { WebGPURenderer } from "three/webgpu";
import {
  CONTINENT_MIN,
  CRUST_KM_PER_HEIGHT,
  LAND_METRES,
  PLANET_RADIUS_KM,
  SEDIMENT_METRES,
} from "./constants";
import { elevationCpu, trenchBendCpu } from "./crust";
import type { Clock, Column, Plate, Snapshot } from "./types";
import type { World } from "./world";

/**
 * Snapshot: the whole planet read back from the GPU once, to look things up
 * in on the CPU as often as wanted. This is what the feature tests measure
 * from (`scenarios/`).
 *
 * Heights come out in metres, on the scales the views use (land and sea are
 * stretched differently); thicknesses of sediment and volcanic rock come out
 * as the metres of height they add.
 */
export async function takeSnapshot(
  world: World,
  renderer: WebGPURenderer,
  plates: Plate[],
  clock: Clock,
): Promise<Snapshot> {
  // Before the first step the state is only on the CPU.
  const revision = { planet: clock.planet, step: clock.steps };
  const time = clock.time;
  const spins: Snapshot["spins"] = plates.map((plate) =>
    plate.active ? [...plate.spin] : [0, 0, 0],
  );
  const started = clock.steps > 0;
  const read = async (buffer: World["rest"]) =>
    started
      ? new Float32Array(await renderer.getArrayBufferAsync(buffer.attributes[0]))
      : buffer.data.slice();
  const [rest, crust, tag, fault] = await Promise.all([
    read(world.rest),
    read(world.crust),
    read(world.tag),
    // How far the plate is bent under each cell (`systems/flex.ts`): none yet on a planet just laid out.
    started
      ? renderer
          .getArrayBufferAsync(world.fault.attribute)
          .then((buffer) => new Float32Array(buffer))
      : undefined,
  ]);
  const { level, n, width, slotCount } = world;

  const column = (slot: number): Column => {
    const continental = crust[slot * 4];
    const sediment = rest[slot * 4 + 2];
    const volcanic = tag[slot * 4 + 3];
    const age = crust[slot * 4 + 3];
    const elevation =
      elevationCpu(
        continental,
        age,
        sediment,
        volcanic,
        trenchBendCpu(tag[slot * 4], crust[slot * 4 + 1]),
      ) + (fault ? fault[slot * 4 + 2] : 0);
    return {
      plate: Math.round(rest[slot * 4 + 3]) - 1,
      continent: continental > CONTINENT_MIN,
      land: elevation > 0,
      elevation: elevation * LAND_METRES,
      crustKm: continental * CRUST_KM_PER_HEIGHT,
      sediment: sediment * SEDIMENT_METRES,
      volcanic: volcanic * LAND_METRES,
      age,
      squeeze: crust[slot * 4 + 1],
      cause: Math.floor(tag[slot * 4]),
      heat: crust[slot * 4 + 2],
    };
  };
  const cell = [0, 0];
  const center: [number, number, number] = [0, 0, 0];
  const cellAreaKm2 = (4 * Math.PI * PLANET_RADIUS_KM * PLANET_RADIUS_KM) / world.cellCount;
  return {
    time,
    revision,
    cellKm: world.cellKm,
    cellAreaKm2,
    spins,
    at(direction) {
      hexLocate(direction[0], direction[1], direction[2], level, cell);
      return column(cell[0] + n + (cell[1] + n) * width);
    },
    forEachCell(visit) {
      for (let slot = 0; slot < slotCount; slot++) {
        const i = (slot % width) - n;
        const j = Math.floor(slot / width) - n;
        hexCanonical(i, j, level, cell);
        if (cell[0] !== i || cell[1] !== j) continue;
        hexCenter(i, j, level, center);
        visit(column(slot), center);
      }
    },
  };
}
