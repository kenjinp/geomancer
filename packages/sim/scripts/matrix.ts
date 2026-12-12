import type { WebGPURenderer } from "three/webgpu";
import { createEngine } from "../src/plateSim/engine";
import { REORGANISE_EVERY } from "../src/plateSim/pipeline";
import past from "../../../desktop/public/paleo/pangaea-200ma.i16";

const STEPS = 120;
const now = () => performance.now();

interface Backend {
  device: GPUDevice;
  getTimestampUID(group: unknown): string;
  getTimestamp(uid: string): number;
}

function system(name: string) {
  const match =
    /^plateSim(Faults|Flex|Grade|Move|Reduce|FoldLines|Age|Mantle|Survey|SplitArc|Split|Merge|Pieces)/.exec(
      name,
    );
  return match?.[1] ?? name;
}

// These hooks are installed only on a dedicated browser renderer. The production
// engine never waits for profiling fences or timestamp resolution.
function instrument(renderer: WebGPURenderer, profile: boolean) {
  const backend = renderer.backend as unknown as Backend;
  const { device } = backend;
  const timed = profile && device.features.has("timestamp-query");
  const compute = renderer.compute;
  const map = GPUBuffer.prototype.mapAsync;
  const compile = device.createComputePipeline;
  const pending = new Map<string, string>();
  const systems: Record<
    string,
    { dispatches: number; submissions: number; submitMs: number; gpuMs: number | null }
  > = {};
  const transfers: Record<string, { maps: number; bytes: number; latencyMs: number }> = {};
  let compileMs = 0,
    pipelines = 0,
    queueMs = 0,
    resolveMs = 0,
    waitMs = 0,
    active = 0,
    first = 0;
  let checkpointStart = 0,
    checkpointMs = 0,
    checkpointSubmitMs = 0,
    checkpointCount = 0,
    steps = 0,
    overlappedSubmitMs = 0;
  renderer.compute = function (group, size) {
    const list = Array.isArray(group) ? group : [group];
    const name = system(list[0].name);
    const item = (systems[name] ??= {
      dispatches: 0,
      submissions: 0,
      submitMs: 0,
      gpuMs: timed ? 0 : null,
    });
    item.submissions++;
    item.dispatches += list.length;
    const start = now();
    const result = compute.call(renderer, group, size);
    const ms = now() - start;
    item.submitMs += ms;
    if (checkpointStart) checkpointSubmitMs += ms;
    if (active) overlappedSubmitMs += ms;
    if (timed) pending.set(backend.getTimestampUID(group), name);
    return result;
  };
  device.createComputePipeline = function (descriptor) {
    const start = now();
    const pipeline = compile.call(device, descriptor);
    pipelines++;
    compileMs += now() - start;
    return pipeline;
  };
  GPUBuffer.prototype.mapAsync = async function (
    this: GPUBuffer,
    mode,
    offset = 0,
    size = this.size - offset,
  ) {
    if (this.label.includes("timestamp")) return map.call(this, mode, offset, size);
    const start = now();
    if (!active++) first = start;
    const stats = (transfers[size] ??= { maps: 0, bytes: 0, latencyMs: 0 });
    stats.bytes += size;
    stats.maps++;
    try {
      await map.call(this, mode, offset, size);
    } finally {
      const end = now();
      stats.latencyMs += end - start;
      if (!--active) waitMs += end - first;
    }
  };
  async function drain() {
    const start = now();
    await device.queue.onSubmittedWorkDone();
    queueMs += now() - start;
    if (!pending.size) return;
    const resolving = now();
    await renderer.resolveTimestampsAsync("compute");
    for (const [uid, name] of pending) {
      const item = systems[name];
      item.gpuMs = (item.gpuMs ?? 0) + backend.getTimestamp(uid);
    }
    pending.clear();
    resolveMs += now() - resolving;
  }
  function beginCheckpoint() {
    checkpointStart = now();
    checkpointCount++;
  }
  return {
    stage(name: string) {
      if (name === "commit" && ++steps % REORGANISE_EVERY === 0) {
        if (profile) return drain().then(beginCheckpoint);
        beginCheckpoint();
      }
      if (name === "reorganise") {
        checkpointMs += now() - checkpointStart;
        checkpointStart = 0;
      }
    },
    async finish() {
      await drain();
      return {
        systems,
        transfers,
        queueMs,
        resolveMs,
        waitMs,
        pipelines,
        compileMs,
        checkpoints: checkpointCount,
        checkpointMs,
        checkpointSubmitMs,
        overlappedSubmitMs,
        // Includes JS scheduling, staging and decoding overhead.
        cpuPerCheckpointMs:
          (checkpointMs - waitMs - checkpointSubmitMs + overlappedSubmitMs) / checkpointCount,
      };
    },
    restore() {
      renderer.compute = compute;
      device.createComputePipeline = compile;
      GPUBuffer.prototype.mapAsync = map;
    },
  };
}

async function sample(
  renderer: WebGPURenderer,
  level: number,
  storageBuffers: number,
  profile: boolean,
) {
  const memory = () => ({ ...renderer.info.memory }) as Record<string, number>;
  const resources = {
    before: memory(),
    active: {} as Record<string, number>,
    released: {} as Record<string, number>,
  };
  const create = now();
  let trace: ReturnType<typeof instrument>;
  const { core, world } = createEngine(level, {}, storageBuffers, (name) => trace.stage(name));
  const createMs = now() - create;
  const start = {
    grid: { width: 360, height: 181, metres: new Int16Array(past.slice().buffer) },
    heatedMyr: 120,
    seaFloorFromDepth: false,
  };
  async function run() {
    const reset = now();
    core.reset({ seed: 42, plates: 6, land: 0.3, start });
    const resetMs = now() - reset;
    trace = instrument(renderer, profile);
    try {
      const t = now();
      await core.runSteps(renderer, STEPS);
      const stats = await trace.finish();
      const elapsedMs = now() - t;
      const status = core.status();
      if (status.steps !== STEPS) throw Error("Incomplete run");
      return {
        resetMs,
        elapsedMs,
        stepsPerSecond: (STEPS * 1000) / elapsedMs,
        myrPerSecond: (status.time * 1000) / elapsedMs,
        time: status.time,
        ...stats,
      };
    } finally {
      trace.restore();
    }
  }
  let result;
  try {
    const cold = await run();
    const expected = JSON.stringify(core.status());
    const warm = [];
    for (let i = 0; i < (profile ? 1 : 3); i++) {
      warm.push(await run());
      if (JSON.stringify(core.status()) !== expected)
        throw Error("Reset changed the trajectory at level " + level);
    }
    // Outside all timing windows. Include every packed bit of settled state.
    const hashes = await Promise.all(
      [
        world.rest.attributes[0],
        world.crust.attributes[0],
        world.tag.attributes[0],
        world.fault.attribute,
      ].map(async (attr) => {
        const bytes = await renderer.getArrayBufferAsync(attr);
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      }),
    );
    resources.active = memory();
    const { buffers, staging } = core.diagnostics();
    result = {
      level,
      createMs,
      buffers,
      staging,
      resources,
      status: core.status(),
      hashes,
      cold,
      warm,
    };
  } finally {
    core.dispose();
  }
  resources.released = memory();
  for (const key of [
    "storageAttributesSize",
    "readbackBuffersSize",
    "texturesSize",
    "uniformBuffersSize",
  ]) {
    if (resources.released[key] !== resources.before[key])
      throw Error("Renderer memory changed after disposal: " + key);
  }
  if (world.resources.staging.stats().residentBytes !== 0) throw Error("Staging buffers retained");
  return result;
}

export async function runMatrix(
  renderer: WebGPURenderer,
  storageBuffers: number,
  initMs: number,
  profile: boolean,
) {
  const { device } = renderer.backend as unknown as Backend;
  const info = device.adapterInfo;
  const results = [];
  for (const level of [5, 7, 8, 9])
    results.push(await sample(renderer, level, storageBuffers, profile));
  return {
    browser: navigator.userAgent,
    adapter: {
      vendor: info.vendor,
      architecture: info.architecture,
      description: info.description,
      fallback: info.isFallbackAdapter,
    },
    profile,
    timestamps: profile && device.features.has("timestamp-query"),
    storageBuffers,
    initMs,
    seed: 42,
    steps: STEPS,
    results,
  };
}
