import { CLIMATE_HEIGHT, CLIMATE_WIDTH, surfaceOf, type Surface } from "@geomancer/sim/climate";
import { createPlateCore, type PlateCore } from "@geomancer/sim/plateSim/core";
import type { WebGPURenderer } from "three/webgpu";

// f32 subtracts the sea-level datum from a sum of terms on a ~6500 m
// scale. A centimetre permits several rounding errors at that scale.
// Fractions are counts out of four and should match the CPU exactly.
const HEIGHT_TOLERANCE_M = 0.01;

function compare(expected: Surface, actual: Surface, tolerance: number) {
  if (
    actual.width !== CLIMATE_WIDTH ||
    actual.height !== CLIMATE_HEIGHT ||
    actual.land.length !== expected.land.length ||
    actual.metres.length !== expected.metres.length
  )
    throw new Error("Invalid climate grid dimensions");
  let maxErrorM = 0;
  let coastal = 0;
  for (let i = 0; i < expected.land.length; i++) {
    const land = actual.land[i];
    const height = actual.metres[i];
    if (land !== expected.land[i])
      throw new Error(`Climate land at ${i}: ${land} vs ${expected.land[i]}`);
    if (land > 0 && land < 1) coastal++;
    const error = Math.abs(expected.metres[i] - height);
    if (!Number.isFinite(error) || error > tolerance || (!land && height !== 0))
      throw new Error(`Climate elevation at ${i}: ${height} vs ${expected.metres[i]}`);
    maxErrorM = Math.max(maxErrorM, error);
  }
  if (coastal === 0) throw new Error("Climate fixture needs mixed land/ocean cells");
  return { maxErrorM, coastal };
}

/** Count mapped bytes on the isolated test device, including any accidental extra reads. */
async function measureRead<T>(read: () => Promise<T>) {
  const map = GPUBuffer.prototype.mapAsync;
  let maps = 0;
  let bytes = 0;
  GPUBuffer.prototype.mapAsync = function (
    this: GPUBuffer,
    mode,
    offset = 0,
    size = this.size - offset,
  ) {
    maps++;
    bytes += size;
    return map.call(this, mode, offset, size);
  };
  try {
    const start = performance.now();
    const value = await read();
    return { value, elapsedMs: performance.now() - start, maps, bytes };
  } finally {
    GPUBuffer.prototype.mapAsync = map;
  }
}

async function checkRevision(
  sim: PlateCore,
  renderer: WebGPURenderer,
  timed: boolean,
  samples = 1,
) {
  if (timed) await renderer.resolveTimestampsAsync("compute");
  const measureSurface = () =>
    measureRead(() => {
      const pending = sim.climateSurface(renderer);
      if (pending !== sim.climateSurface(renderer)) throw new Error("Duplicate climate extraction");
      return pending;
    });
  // A single small dispatch can round to zero at Chrome's timestamp resolution.
  // Resolve each sample separately. Exclude the timestamp readback from wall time.
  let surfaceMs = 0;
  let gpuMs = 0;
  const compact = await measureSurface();
  for (let i = 0; i < samples; i++) {
    const sample = i ? await measureSurface() : compact;
    if (timed) {
      const duration = await renderer.resolveTimestampsAsync("compute");
      if (duration === undefined || !Number.isFinite(duration))
        throw new Error("Missing climate GPU timestamp");
      gpuMs += duration;
    }
    if (sample.maps !== 1 || sample.bytes !== CLIMATE_WIDTH * CLIMATE_HEIGHT * 8)
      throw new Error("Expected a single compact climate readback");
    if (i) compare(compact.value.surface, sample.value.surface, 0);
    surfaceMs += sample.elapsedMs;
  }
  const full = await measureRead(() => sim.snapshot(renderer));
  const result = compact.value;
  const snapshot = full.value;
  const start = performance.now();
  const reference = surfaceOf(snapshot);
  const cpuSamplingMs = performance.now() - start;
  if (
    result.time !== snapshot.time ||
    result.revision.planet !== snapshot.revision?.planet ||
    result.revision.step !== snapshot.revision.step
  )
    throw new Error("Climate and snapshot revisions disagree");
  const accuracy = compare(reference, result.surface, HEIGHT_TOLERANCE_M);
  return {
    result,
    metrics: {
      step: result.revision.step,
      time: result.time,
      ...accuracy,
      surfaceSamples: samples,
      surfaceMs: surfaceMs / samples,
      surfaceMaps: compact.maps,
      surfaceBytes: compact.bytes,
      gpuMs: timed ? gpuMs / samples : null,
      snapshotMs: full.elapsedMs,
      snapshotMaps: full.maps,
      snapshotBytes: full.bytes,
      cpuSamplingMs,
    },
  };
}

/** Compare cold and warm extraction independently of any earlier GPU queue backlog. */
export async function checkSurface(
  renderer: WebGPURenderer,
  storageBuffers = 8,
  _initMs = 0,
  profile = false,
) {
  const { device } = renderer.backend as unknown as { device: GPUDevice };
  const timed = profile && device.features.has("timestamp-query");
  const options = { seed: 42, plates: 6, land: 0.3 };
  const results = [];
  for (const level of [5, 7, 8, 9]) {
    const sim = createPlateCore(level, {}, storageBuffers);
    try {
      sim.reset(options);
      if (sim.diagnostics().buffers.climateSlots !== undefined)
        throw new Error("Climate pass allocated before first use");
      const initial = await checkRevision(sim, renderer, timed);
      await sim.runSteps(renderer, 13);
      await device.queue.onSubmittedWorkDone();
      const evolved = await checkRevision(sim, renderer, timed, 16);
      // A reset may arrive while the compact copy is being mapped. The
      // earlier read must describe the earlier crust and the earlier time.
      const pending = sim.climateSurface(renderer);
      sim.reset(options);
      const after = sim.climateSurface(renderer);
      const [old, fresh] = await Promise.all([pending, after]);
      if (
        old.revision.planet === fresh.revision.planet ||
        old.time !== evolved.result.time ||
        fresh.time !== 0
      )
        throw new Error("Reset mixed climate revisions");
      compare(evolved.result.surface, old.surface, 0);
      compare(initial.result.surface, fresh.surface, 0);

      const { land, metres } = fresh.surface;
      const compactBytes = land.byteLength + metres.byteLength;
      const { climateSurface, climateSlots } = sim.diagnostics().buffers;
      if (
        land.buffer !== metres.buffer ||
        compactBytes !== land.buffer.byteLength ||
        compactBytes !== climateSurface
      )
        throw new Error("Expected two planes in one compact climate readback");
      const snapshotBytes = evolved.metrics.snapshotBytes;
      results.push({
        level,
        seed: options.seed,
        storageBuffers,
        snapshotBytes,
        compactBytes,
        reduction: snapshotBytes / compactBytes,
        lookupBytes: climateSlots,
        initial: initial.metrics,
        evolved: evolved.metrics,
      });
    } finally {
      sim.dispose();
    }
  }
  return results;
}
