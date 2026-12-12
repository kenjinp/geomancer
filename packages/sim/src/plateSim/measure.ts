import type { WebGPURenderer } from "three/webgpu";
import { CONTINENT_MIN, CRUST_KM_PER_HEIGHT, LAND_METRES, PLANET_RADIUS_KM } from "./constants";
import { elevationCpu, trenchBendCpu } from "./crust";
import type { Clock, Measurements, Plate } from "./types";
import type { World } from "./world";

/**
 * Measure: read the whole state back from the GPU and add it up.
 *
 * The point is to have numbers to hold a change against. Continental crust
 * should be neither made nor lost by moving it about, so `crustVolume` is
 * the figure to watch; the heights say whether mountains are the size they
 * should be.
 */
export async function measurePlanet(
  world: World,
  renderer: WebGPURenderer,
  plates: Plate[],
  clock: Clock,
): Promise<Measurements> {
  // Before the first step the state is only on the CPU.
  const time = clock.time;
  const speeds = plates
    .filter((plate) => plate.active)
    .map((plate) => Math.hypot(...plate.spin) * PLANET_RADIUS_KM * 0.1)
    .sort((a, b) => a - b);
  const started = clock.steps > 0;
  const read = async (buffer: World["rest"]) =>
    new Float32Array(await renderer.getArrayBufferAsync(buffer.attributes[0]));
  // Finish the CPU path before yielding. A reset can reuse the arrays immediately.
  const [rest, crust, tag, fault] = started
    ? await Promise.all([
        read(world.rest),
        read(world.crust),
        read(world.tag),
        renderer
          .getArrayBufferAsync(world.fault.attribute)
          .then((buffer) => new Float32Array(buffer)),
      ])
    : ([world.rest.data, world.crust.data, world.tag.data, undefined] as const);

  let cells = 0;
  let continent = 0;
  let drowned = 0;
  let crustSum = 0;
  let sedimentSum = 0;
  let volcanicSum = 0;
  let depthSum = 0;
  let shallow = 0;
  const heights: number[] = [];
  for (let slot = 0; slot < world.slotCount; slot++) {
    if (rest[slot * 4 + 3] < 0.5) continue;
    cells++;
    const continental = crust[slot * 4];
    const sediment = rest[slot * 4 + 2];
    const volcanic = tag[slot * 4 + 3];
    const elevation =
      elevationCpu(
        continental,
        crust[slot * 4 + 3],
        sediment,
        volcanic,
        trenchBendCpu(tag[slot * 4], crust[slot * 4 + 1]),
      ) + (fault ? fault[slot * 4 + 2] : 0);
    crustSum += continental;
    sedimentSum += sediment;
    volcanicSum += volcanic;
    if (continental > CONTINENT_MIN) {
      continent++;
      if (elevation <= 0) drowned++;
    }
    if (elevation > 0) heights.push(elevation * LAND_METRES);
    else {
      depthSum -= elevation * LAND_METRES;
      if (elevation * LAND_METRES > -200) shallow++;
    }
  }
  heights.sort((a, b) => a - b);
  const at = (share: number) =>
    heights[Math.min(heights.length - 1, Math.floor(heights.length * share))] ?? 0;
  // One unit of thickness over one cell, in millions of cubic km.
  const cellArea = (4 * Math.PI * PLANET_RADIUS_KM * PLANET_RADIUS_KM) / Math.max(cells, 1);
  const volume = (cellArea * CRUST_KM_PER_HEIGHT) / 1e6;
  const sea = cells - heights.length;
  return {
    time,
    continentShare: continent / Math.max(cells, 1),
    landShare: heights.length / Math.max(cells, 1),
    crustVolume: crustSum * volume,
    sedimentVolume: sedimentSum * volume,
    volcanicVolume: volcanicSum * volume,
    landHeight: {
      mean: heights.reduce((a, b) => a + b, 0) / Math.max(heights.length, 1),
      median: at(0.5),
      p90: at(0.9),
      p99: at(0.99),
      max: heights[heights.length - 1] ?? 0,
    },
    landAbove3km: heights.filter((h) => h > 3000).length / Math.max(heights.length, 1),
    seaDepth: depthSum / Math.max(sea, 1),
    drownedContinent: drowned / Math.max(continent, 1),
    shallowSea: shallow / Math.max(sea, 1),
    plates: speeds.length,
    plateSpeed: {
      min: speeds[0] ?? 0,
      median: speeds[Math.floor(speeds.length / 2)] ?? 0,
      max: speeds[speeds.length - 1] ?? 0,
    },
  };
}
