/** The grid the climate is worked out on: squares two degrees across, enough for fields this smooth. */
export const CLIMATE_WIDTH = 180;
export const CLIMATE_HEIGHT = 90;

/** A planet's surface as the climate sees it: rows from the north pole to the south, columns east from longitude -180. */
export type Surface = {
  width: number;
  height: number;
  /** Share of each square that is land, 0 to 1. */
  land: Float32Array;
  /** Mean height of that land above the sea, in metres. */
  metres: Float32Array;
};

/** Implemented by tectonic snapshots and procedural or measured elevation fields. */
export interface SurfaceSource {
  at(direction: [number, number, number]): { elevation: number };
}

/** Two looks across each two-degree square and two down, at subcell centres. */
const LOOKS = 2;
export const SURFACE_SAMPLES = LOOKS * LOOKS;

/** Shared by the CPU reference and the GPU pass's fixed sample addresses. */
export function surfaceDirection(square: number, sample: number): [number, number, number] {
  const row = Math.floor(square / CLIMATE_WIDTH);
  const column = square % CLIMATE_WIDTH;
  const r = Math.floor(sample / LOOKS);
  const c = sample % LOOKS;
  const latitude = (0.5 - (row + (r + 0.5) / LOOKS) / CLIMATE_HEIGHT) * Math.PI;
  const longitude = ((column + (c + 0.5) / LOOKS) / CLIMATE_WIDTH - 0.5) * 2 * Math.PI;
  const flat = Math.cos(latitude);
  return [flat * Math.cos(longitude), flat * Math.sin(longitude), Math.sin(latitude)];
}

/** A planet's land and its height, as the climate wants them: averaged over each square of its grid. */
export function surfaceOf(snapshot: SurfaceSource): Surface {
  const width = CLIMATE_WIDTH;
  const height = CLIMATE_HEIGHT;
  const land = new Float32Array(width * height);
  const metres = new Float32Array(width * height);
  for (let square = 0; square < land.length; square++) {
    let count = 0;
    let high = 0;
    for (let sample = 0; sample < SURFACE_SAMPLES; sample++) {
      const elevation = snapshot.at(surfaceDirection(square, sample)).elevation;
      if (elevation > 0) {
        count++;
        high += elevation;
      }
    }
    land[square] = count / SURFACE_SAMPLES;
    metres[square] = count ? high / count : 0;
  }
  return { width, height, land, metres };
}
