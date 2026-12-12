import assert from "node:assert/strict";
import { test } from "vitest";
import { surfaceOf } from "../src/climate/surface";

test("climate samples run east from the date line and south from the north pole", () => {
  let samples = 0;
  const grid = surfaceOf({
    at([x, y, z]) {
      const sample = samples++;
      // Independently pin the first four subcells and the last one to their
      // original half-degree centres. Both CPU and GPU use these addresses.
      if (sample < 4 || sample === 64800 - 1) {
        const latitude = sample < 4 ? 89.5 - Math.floor(sample / 2) : -89.5;
        const longitude = sample < 4 ? -179.5 + (sample % 2) : 179.5;
        assert.ok(Math.abs((Math.asin(z) * 180) / Math.PI - latitude) < 1e-9);
        assert.ok(Math.abs((Math.atan2(y, x) * 180) / Math.PI - longitude) < 1e-9);
      }
      return { elevation: sample < 4 ? [1200, 0, -20, 600][sample] : -100 };
    },
  });
  assert.equal(samples, 180 * 90 * 4);
  assert.equal(grid.land[0], 0.5);
  assert.equal(grid.metres[0], 900);
  assert.equal(grid.land.at(-1), 0);
  assert.equal(grid.metres.at(-1), 0);
});
