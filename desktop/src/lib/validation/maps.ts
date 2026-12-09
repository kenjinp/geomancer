import type { ElevationGrid, Geography, PlateGrid, StartingMap } from "@geomancer/sim/plateSim";

/**
 * Maps of the real Earth a planet can be started from, to see how well the
 * simulation does at getting from one to the next. The old Earth is a
 * PALEOMAP PaleoDEM (Scotese & Wright 2018), a height for every degree,
 * and so is the Earth of today it is scored against. The Earth a planet
 * starts as today is NOAA's ETOPO2v2, a height every fifth of a degree,
 * with the plates of Bird's PB2002. `public/paleo/README.md` says where
 * each is from and `packages/sim/scripts/import-*.mjs` how they were made.
 */
export type StartId = "random" | "pangaea" | "earth";

interface PaleoMap {
  label: string;
  file: string;
  width: number;
  height: number;
  /** Plates the planet is cut into, where the map does not say where its plates were. */
  plates: number;
  /** The map's own plates, where they are known: one byte a point. */
  plateFile?: { file: string; width: number; height: number; count: number };
  /**
   * The map's sea floor is flat where nobody knows how deep it was (all of
   * it, 200 million years ago), and real where it has been sounded (today).
   */
  seaFloorFromDepth: boolean;
  /** How long the continents had been together, trapping heat, in Myr. */
  heatedMyr: number;
  /** Run for this long, then hold the planet against today's Earth, in Myr. */
  scoreAtMyr?: number;
}

export const PALEO_MAPS: Record<Exclude<StartId, "random">, PaleoMap> = {
  pangaea: {
    label: "Pangaea",
    file: "paleo/pangaea-200ma.i16",
    width: 360,
    height: 181,
    // Pangaea's own plate, and the handful the world ocean around it is thought to have had.
    plates: 6,
    seaFloorFromDepth: false,
    // Pangaea came together about 320 million years ago and this is 200: 120 under one lid.
    heatedMyr: 120,
    scoreAtMyr: 200,
  },
  earth: {
    label: "Earth today",
    file: "paleo/earth-etopo2.i16",
    width: 1800,
    height: 901,
    plates: 20,
    plateFile: { file: "paleo/earth-plates.u8", width: 720, height: 361, count: 20 },
    seaFloorFromDepth: true,
    heatedMyr: 0,
  },
};

const loaded = new Map<string, Promise<ArrayBuffer>>();

function load(file: string): Promise<ArrayBuffer> {
  let bytes = loaded.get(file);
  if (!bytes) {
    bytes = fetch(file).then((response) => {
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      return response.arrayBuffer();
    });
    loaded.set(file, bytes);
  }
  return bytes;
}

const loadGrid = async (file: string, width: number, height: number): Promise<ElevationGrid> => ({
  width,
  height,
  metres: new Int16Array(await load(file)),
});

/** The map a planet starts from, read from the app's own files. */
export async function startingMap(id: Exclude<StartId, "random">): Promise<StartingMap> {
  const { file, width, height, plateFile, seaFloorFromDepth, heatedMyr } = PALEO_MAPS[id];
  const [grid, plates] = await Promise.all([
    loadGrid(file, width, height),
    plateFile
      ? load(plateFile.file).then(
          (bytes): PlateGrid => ({
            width: plateFile.width,
            height: plateFile.height,
            ids: new Uint8Array(bytes),
            count: plateFile.count,
          }),
        )
      : undefined,
  ]);
  return { grid, plates, seaFloorFromDepth, heatedMyr };
}

/** Today's Earth as PALEOMAP draws it, which a planet started from its Pangaea is held against. */
export const earthToday = () => loadGrid("paleo/earth-0ma.i16", 360, 181);

/**
 * The age of Earth's sea floor today, in Myr, which a map of heights does
 * not hold. Seton et al. 2020 (G-cubed 21, e2020GC009214) give a mean of
 * 64 Myr and almost nothing older than 180; the area of floor falls off
 * close to evenly with age (Parsons 1982), which puts half of it under
 * about 55 Myr and nine tenths under about 125.
 */
export const EARTH_SEA_FLOOR_AGE = { median: 55, p90: 125, p99: 165 };

/** How a planet run on from an old map compares with the real one it should have become. */
export interface Validation {
  /** The simulation's clock when it was scored, in Myr. */
  time: number;
  plates: number;
  simulated: Geography;
  earth: Geography;
  /** Land in the same place on both, over land on either; and what two unrelated planets would score. */
  overlap: number;
  chance: number;
}
