import assert from "node:assert/strict";
import { test } from "vitest";
import { createPipeline, type PlatePasses } from "../src/plateSim/pipeline";

function fixture(overrides: Partial<PlatePasses<null>> = {}) {
  const log: string[] = [];
  let dt = 1;
  const record = (name: string) => () => {
    log.push(name);
  };
  const pipeline = createPipeline<null>(
    {
      motion: record("motion"),
      faults: record("faults"),
      flex: record("flex"),
      grade: record("grade"),
      move: record("move"),
      folds: record("folds"),
      age: record("age"),
      mantle: record("mantle"),
      commit: record("commit"),
      async reorganise() {
        await Promise.resolve();
        dt = 0.5;
        log.push("checkpoint");
      },
      ...overrides,
    },
    () => dt,
  );
  return { log, ...pipeline };
}

test("geological decisions and adaptive dt are independent of frame batching", async () => {
  const whole = fixture();
  const frames = fixture();
  const exact = fixture();
  await whole.advance(null, 18);
  for (let i = 0; i < 72; i++) await frames.advance(null, 0.25);
  await exact.runSteps(null, 24);
  assert.deepEqual(frames.log, whole.log);
  assert.deepEqual(exact.log, whole.log);
  assert.deepEqual(whole.log.slice(0, 9), [
    "motion",
    "faults",
    "flex",
    "grade",
    "move",
    "folds",
    "age",
    "mantle",
    "commit",
  ]);
  assert.equal(whole.log.filter((x) => x === "faults").length, 6);
  assert.equal(whole.log.filter((x) => x === "checkpoint").length, 2);
  assert.equal(whole.timings().reorganise.calls, 2);
  assert.equal(whole.timings().faults.calls, 6);
  assert.equal(whole.log.at(-1), "checkpoint");
  for (const run of [whole, frames, exact]) run.dispose();
});

test("ten decimal frame requests reach a whole step", async () => {
  const run = fixture();
  for (let i = 0; i < 10; i++) await run.advance(null, 0.1);
  assert.equal(run.log.filter((x) => x === "commit").length, 1);
  run.dispose();
});

test("eight-buffer path skips folds and preserves fractional time", async () => {
  const run = fixture({ folds: undefined });
  await run.advance(null, 0.5);
  assert.equal(run.log.length, 0);
  await run.runSteps(null, 1);
  await run.advance(null, 0.5);
  assert.equal(run.log.filter((x) => x === "commit").length, 2);
  assert.ok(!run.log.includes("folds"));
  run.dispose();
});

test("retiring a planet during a checkpoint stops further work", async () => {
  let resume!: () => void;
  let notify!: () => void;
  const checkpoint = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const run = fixture({
    reorganise() {
      notify();
      return gate;
    },
  });
  const pending = run.runSteps(null, 36);
  await checkpoint;
  await assert.rejects(run.runSteps(null, 1));
  run.dispose();
  resume();
  await pending;
  assert.equal(run.log.filter((x) => x === "commit").length, 12);
});

test("errors propagate and a partially submitted step cannot be retried", async () => {
  const run = fixture({
    move() {
      throw new Error("dispatch failed");
    },
  });
  await assert.rejects(run.runSteps(null, -1), RangeError);
  await assert.rejects(run.advance(null, NaN), RangeError);
  await assert.rejects(run.runSteps(null, 1), /dispatch failed/);
  assert.ok(!run.log.includes("commit"));
  await assert.rejects(run.runSteps(null, 1));
  run.dispose();
});

test("striped counters reduce once before each checkpoint even for identical steps", async () => {
  const run = fixture({
    reduce: () => {
      run.log.push("reduce");
    },
  });
  await run.runSteps(null, 11);
  assert.ok(!run.log.includes("reduce"));
  await run.runSteps(null, 13);
  assert.equal(run.timings().reduce.calls, 2);
  run.log.forEach((stage, index) => {
    if (stage === "checkpoint")
      assert.deepEqual(run.log.slice(index - 3, index), ["mantle", "reduce", "commit"]);
  });
  run.dispose();
});
