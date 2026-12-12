// Compare JSON (one --matrix run) or JSON Lines (repeat runs, optional profiles).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function load(file) {
  return readFileSync(file, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}

const [left, right] = process.argv.slice(2);
if (!left || !right) throw Error("Usage: node scripts/compare.mjs before.jsonl after.jsonl");
const before = load(left);
const after = load(right);
const reference = before[0];
for (const run of [...before, ...after]) {
  for (const key of ["browser", "adapter", "steps", "seed", "storageBuffers"])
    assert.deepEqual(run[key], reference[key], key);
  assert.equal(run.results.length, reference.results.length);
  for (const [index, r] of run.results.entries()) {
    for (const key of ["level", "hashes", "status"])
      assert.deepEqual(
        r[key],
        reference.results[index][key],
        key + " mismatch at level " + r.level,
      );
  }
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}
const sum = (rows, key) => Object.values(rows).reduce((total, row) => total + row[key], 0);
function summarize(runs, i) {
  const results = runs.filter((run) => !run.profile).map((run) => run.results[i]);
  assert.ok(results.length, "Need an unprofiled matrix run");
  const warm = results.flatMap((r) => r.warm);
  const times = warm.map((w) => w.elapsedMs);
  const profiled = runs
    .filter((run) => run.profile && run.timestamps)
    .flatMap((run) => run.results[i].warm);
  const gpu = profiled.length
    ? Object.fromEntries(
        Object.keys(profiled[0].systems).map((key) => [
          key,
          median(profiled.map((w) => w.systems[key].gpuMs)),
        ]),
      )
    : null;
  return {
    samples: times.length,
    elapsedMs: median(times),
    minMs: Math.min(...times),
    maxMs: Math.max(...times),
    stepsPerSecond: median(warm.map((w) => w.stepsPerSecond)),
    myrPerSecond: median(warm.map((w) => w.myrPerSecond)),
    createMs: median(results.map((r) => r.createMs)),
    resetMs: median(results.map((r) => r.cold.resetMs)),
    coldMs: median(results.map((r) => r.cold.elapsedMs)),
    pipelineCalls: results[0].cold.pipelines,
    payloadBytes: Object.values(results[0].buffers).reduce((a, b) => a + b, 0),
    dispatches: sum(warm[0].systems, "dispatches"),
    submissions: sum(warm[0].systems, "submissions"),
    submitMs: median(warm.map((w) => sum(w.systems, "submitMs"))),
    maps: sum(warm[0].transfers, "maps"),
    bytes: sum(warm[0].transfers, "bytes"),
    mapWindowMs: median(warm.map((w) => w.waitMs)),
    checkpointMs: median(warm.map((w) => w.checkpointMs)),
    cpuPerCheckpointMs: median(warm.map((w) => w.cpuPerCheckpointMs)),
    profile: gpu && {
      samples: profiled.length,
      systemsMs: gpu,
      gpuMs: median(profiled.map((w) => sum(w.systems, "gpuMs"))),
      queueMs: median(profiled.map((w) => w.queueMs)),
      resolveMs: median(profiled.map((w) => w.resolveMs)),
    },
  };
}
const comparison = reference.results.map(({ level }, index) => {
  const a = summarize(before, index),
    b = summarize(after, index);
  return { level, speedup: a.elapsedMs / b.elapsedMs, before: a, after: b };
});
console.log(JSON.stringify(comparison, null, 2));
