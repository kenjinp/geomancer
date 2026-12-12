import { afterEach, expect, test } from "vitest";
import {
  getInitialState,
  getState,
  requestStep,
  setSeed,
  setState,
  takeStep,
  togglePlayback,
} from "./Context";

afterEach(() => setState(getInitialState(), true));

test("the first planet waits at step zero for input", () => {
  expect(getState()).toMatchObject({ paused: true, pendingSteps: 0 });
  expect(takeStep()).toBe(false);
  togglePlayback();
  expect(getState().paused).toBe(false);
});

test("each press queues one step and leaves playback paused at its original speed", () => {
  setState({ speed: 60, paused: false });
  requestStep();
  expect(getState().paused).toBe(true);
  requestStep();
  expect(takeStep()).toBe(true);
  expect(takeStep()).toBe(true);
  expect(takeStep()).toBe(false);
  expect(getState()).toMatchObject({ paused: true, speed: 60 });
  togglePlayback();
  expect(getState()).toMatchObject({ paused: false, speed: 60 });
});

test("a new world never inherits queued steps", () => {
  requestStep();
  setSeed(getState().seed + 1);
  expect(takeStep()).toBe(false);
  expect(getState().paused).toBe(true);
});
