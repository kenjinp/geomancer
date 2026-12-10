import { CLIMATE_HEIGHT, CLIMATE_WIDTH, type Surface } from "@geomancer/sim/climate";
import type { Snapshot } from "@geomancer/sim/plateSim";

/** The planet is looked at this many times across each square of the climate's grid, and as many down. */
const LOOKS = 2;

/** A planet's land and its height, as the climate wants them: averaged over each square of its grid. */
export function surfaceOf(snapshot: Snapshot): Surface {
  const width = CLIMATE_WIDTH;
  const height = CLIMATE_HEIGHT;
  const land = new Float32Array(width * height);
  const metres = new Float32Array(width * height);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      let count = 0;
      let high = 0;
      for (let r = 0; r < LOOKS; r++)
        for (let c = 0; c < LOOKS; c++) {
          const latitude = (0.5 - (row + (r + 0.5) / LOOKS) / height) * Math.PI;
          const longitude = ((column + (c + 0.5) / LOOKS) / width - 0.5) * 2 * Math.PI;
          const flat = Math.cos(latitude);
          const elevation = snapshot.at([
            flat * Math.cos(longitude),
            flat * Math.sin(longitude),
            Math.sin(latitude),
          ]).elevation;
          if (elevation > 0) {
            count++;
            high += elevation;
          }
        }
      land[row * width + column] = count / (LOOKS * LOOKS);
      metres[row * width + column] = count ? high / count : 0;
    }
  return { width, height, land, metres };
}
