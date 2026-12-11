import type { Climate, ClimateProgress, Surface } from "@geomancer/sim/climate";

import type { ClimateMessage } from "./worker";

let worker: Worker | undefined;

/**
 * The climate of a surface, worked out in the background. `from` is an
 * earlier answer to carry on from; `report` hears how far along it is.
 */
export function solveInBackground(
  surface: Surface,
  from?: Climate,
  report?: (progress: ClimateProgress) => void,
): Promise<Climate> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const working = worker;
  return new Promise((resolve, reject) => {
    working.onmessage = (event: MessageEvent<ClimateMessage>) => {
      if ("climate" in event.data) resolve(event.data.climate);
      else report?.(event.data.progress);
    };
    working.onerror = (event) => {
      // A worker that failed (it could not be loaded, or it threw) answers
      // nothing more: the next climate asked for starts a new one.
      working.terminate();
      if (worker === working) worker = undefined;
      reject(new Error(event.message || "the climate worker failed"));
    };
    working.postMessage({ surface, from });
  });
}
