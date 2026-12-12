import { expect, test } from "vitest";
import type { ColumnLayer } from "@geomancer/sim/plateSim";
import { strata } from "./rockColumn";

const bed = (name: ColumnLayer["name"], thicknessMetres: number): ColumnLayer => ({
  name,
  thicknessMetres,
  density: 2700,
  addsMetres: 0,
});

test("thin seams stay legible without changing the overall height of the core", () => {
  const crust = bed("crust", 33000);
  const sample = [bed("sea", 2500), bed("sediment", 0.5), bed("volcanic rock", 200), crust];
  const beds = strata(sample);
  expect(beds.map((b) => b.name)).toEqual(sample.map((l) => l.name));
  expect(beds[1].height).toBeGreaterThanOrEqual(9);
  expect(beds[0].height).toBeGreaterThan(beds[2].height);
  expect(beds[3].height).toBeGreaterThan(beds[0].height);
  expect(beds.reduce((total, b) => total + b.height, 0)).toBeCloseTo(strata([crust])[0].height);
});
