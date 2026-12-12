import { hexCellCount } from "@geomancer/hex";
import type { PlateSim } from "@geomancer/sim/plateSim";
import { setState } from "@/state/Context";

export function telemetry(sim: PlateSim) {
  let stepsBefore = 0;
  let framesBefore = 0;
  let reportedAt = 0;
  let timeBefore = 0;

  return (now: number, frame: number, force = false) => {
    if (force || now - reportedAt > 250) {
      const status = sim.status();
      setState({
        report: {
          ...status,
          level: sim.level,
          cellCount: hexCellCount(sim.level),
          stepsPerSecond: reportedAt
            ? ((status.steps - stepsBefore) * 1000) / (now - reportedAt)
            : 0,
          framesPerSecond: reportedAt ? ((frame - framesBefore) * 1000) / (now - reportedAt) : 0,
          myrPerSecond: reportedAt
            ? Math.max(0, ((status.time - timeBefore) * 1000) / (now - reportedAt))
            : 0,
        },
        plates: sim.plates(),
      });
      stepsBefore = status.steps;
      framesBefore = frame;
      timeBefore = status.time;
      reportedAt = now;
    }
  };
}
