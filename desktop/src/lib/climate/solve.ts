import type { Climate, ClimateProgress, Surface } from "@geomancer/sim/climate";

import type { ClimateMessage } from "./worker";

/**
 * The climate of a surface, worked out in the background. `from` is an
 * earlier answer to carry on from; `report` hears how far along it is.
 */
export function solveInBackground(
  surface: Surface,
  from?: Climate,
  report?: (progress: ClimateProgress) => void,
  signal?: AbortSignal,
): Promise<Climate> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const working = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

  let abort: () => void;
  return new Promise<Climate>((resolve, reject) => {
    abort = () => reject(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    working.onmessage = (event: MessageEvent<ClimateMessage>) => {
      if ("climate" in event.data) resolve(event.data.climate);
      else report?.(event.data.progress);
    };
    working.onerror = (event) => {
      reject(new Error(event.message || "the climate worker failed"));
    };
    working.postMessage({ surface, from });
  }).finally(() => {
    signal?.removeEventListener("abort", abort);
    working.terminate();
  });
}
