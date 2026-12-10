import {
  solveClimate,
  type Climate,
  type ClimateProgress,
  type Surface,
} from "@geomancer/sim/climate";

/** What the worker sends back: how far along it is, as it goes, and then the climate. */
export type ClimateMessage = { progress: ClimateProgress } | { climate: Climate };

/** Works the climate out off the main thread: it takes seconds, and the map must not freeze meanwhile. */
self.onmessage = (event: MessageEvent<{ surface: Surface; from?: Climate }>) => {
  const { surface, from } = event.data;
  const climate = solveClimate(surface, undefined, from, (progress) =>
    self.postMessage({ progress } satisfies ClimateMessage),
  );
  self.postMessage({ climate } satisfies ClimateMessage);
};
