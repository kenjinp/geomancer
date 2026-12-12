import type { PlateSim } from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import type { Climate } from "@geomancer/sim/climate";
import { solveInBackground } from "@/lib/climate/solve";
import { groupOf, mapMode as describeMapMode } from "@/mapModes/index";
import store, { setState } from "@/state/Context";
/** The climate is worked out again once the planet has aged this much since, in Myr: coasts move a few tens of km in that. */
const CLIMATE_KEEPS_MYR = 2;

export function climateController(sim: PlateSim, renderer: WebGPURenderer, signal: AbortSignal) {
  /** The climate last worked out, the age it is of, and the month of it the views have. */
  let climate: Climate | null = null;
  let climateTime = Number.NaN;
  let climateWorking = false;
  let monthShown = -1;
  const workClimateOut = async () => {
    climateWorking = true;
    setState({ climate: { working: true, time: climate ? climateTime : null } });
    try {
      const { surface, time } = await sim.climateSurface(renderer);
      if (signal.aborted) return;
      const solved = await solveInBackground(
        surface,
        climate ?? undefined,
        (progress) => {
          if (!signal.aborted)
            setState({
              climate: { working: true, time: climate ? climateTime : null, progress },
            });
        },
        signal,
      );
      if (signal.aborted) return;
      climate = solved;
      sim.setClimateYear(solved.year);
      climateTime = time;
      monthShown = -1;
    } finally {
      climateWorking = false;
      if (!signal.aborted)
        setState({ climate: { working: false, time: climate ? climateTime : null } });
    }
  };

  return () => {
    // The climate is only worked out while it is looked at, and again as the planet changes.
    if (groupOf(describeMapMode(store.getState().mapMode)) === "climate") {
      const stale = !climate || Math.abs(sim.status().time - climateTime) >= CLIMATE_KEEPS_MYR;
      if (stale && !climateWorking)
        workClimateOut().catch(
          (error) => !signal.aborted && console.error("climate failed", error),
        );
      const { month } = store.getState();
      if (climate && month !== monthShown) {
        monthShown = month;
        sim.setClimate(climate.months[month]);
      }
    }
  };
}
