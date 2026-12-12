import { useStore } from "zustand";

import store from "@/state/Context";

/**
 * Says that the climate is being worked out, and how far along it is.
 * It floats over the map and takes no clicks: the map stays usable, and
 * goes on showing the last climate until the new one is ready.
 */
export function ClimateProgress() {
  const climate = useStore(store, (state) => state.climate);
  if (!climate.working) return null;
  const { progress } = climate;
  // Two parts, taken as two fifths and three fifths of the wait.
  const done = !progress
    ? 0
    : progress.stage === "temperature"
      ? 0.4 * progress.done
      : 0.4 + 0.6 * progress.done;
  return (
    <div
      role="status"
      aria-live="polite"
      className="climate-progress pointer-events-none absolute left-1/2 top-2 z-[1] flex w-64 max-w-[95%] -translate-x-1/2 flex-col gap-1.5 rounded-md border border-dark bg-background/90 px-3 py-2 text-xs shadow-lg backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 shrink-0 motion-safe:animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <span className="grow">Calculating climate{progress ? `: ${progress.stage}` : ""}</span>
        <span className="tabular-nums text-foreground/60">{Math.round(done * 100)}%</span>
      </div>
      <div className="h-1 overflow-hidden rounded bg-dark">
        <div
          className="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${Math.max(done, 0.02) * 100}%` }}
        />
      </div>
      {climate.time !== null && (
        <span className="text-foreground/60">Showing the last climate meanwhile.</span>
      )}
    </div>
  );
}
