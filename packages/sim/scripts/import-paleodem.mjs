// Turns PALEOMAP PaleoDEM maps into the small grids the app starts a planet
// from (`desktop/public/paleo`).
//
// The maps are Scotese & Wright (2018), "PALEOMAP Paleodigital Elevation
// Models (PaleoDEMS) for the Phanerozoic", https://zenodo.org/records/5460860
// (CC BY 4.0). Download `PaleoDEMS_long_lat_elev_csv_v2.zip` from there,
// unzip it, and run:
//
//   node packages/sim/scripts/import-paleodem.mjs <folder of csv files>
//
// Each csv is `lon,lat,elev` in metres, a point for every whole degree. The
// output is one 16-bit number a point, little-endian, in rows from the
// north pole (90) to the south (-90), each from longitude -180 to 179.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WIDTH = 360;
const HEIGHT = 181;
const MAPS = [
  ["Map43_200Ma.csv", "pangaea-200ma.i16"],
  ["Map01_000Ma.csv", "earth-0ma.i16"],
];

const from = process.argv[2];
if (!from) throw new Error("usage: import-paleodem.mjs <folder of csv files>");
const to = join(dirname(fileURLToPath(import.meta.url)), "../../../desktop/public/paleo");

for (const [csv, name] of MAPS) {
  const grid = new Int16Array(WIDTH * HEIGHT);
  const seen = new Uint8Array(WIDTH * HEIGHT);
  // The files end their lines the old Macintosh way, with a carriage return alone.
  for (const line of readFileSync(join(from, csv), "utf8").split(/\r\n|\r|\n/)) {
    if (!line || line.startsWith("#")) continue;
    const [lon, lat, metres] = line.split(",").map(Number);
    const column = Math.round(lon) + 180;
    const row = 90 - Math.round(lat);
    if (column < 0 || column >= WIDTH || row < 0 || row >= HEIGHT) continue;
    grid[row * WIDTH + column] = Math.max(-32768, Math.min(32767, Math.round(metres)));
    seen[row * WIDTH + column] = 1;
  }
  // A row the map leaves out (some stop short of a pole) is the row beside it.
  for (let row = 0; row < HEIGHT; row++) {
    for (let column = 0; column < WIDTH; column++) {
      if (seen[row * WIDTH + column]) continue;
      const beside = row > 0 ? row - 1 : row + 1;
      grid[row * WIDTH + column] = grid[beside * WIDTH + column];
    }
  }
  // A pole is one place: every point of its row is the mean of the row next to it.
  for (const [pole, next] of [
    [0, 1],
    [HEIGHT - 1, HEIGHT - 2],
  ]) {
    let sum = 0;
    for (let column = 0; column < WIDTH; column++) sum += grid[next * WIDTH + column];
    grid.fill(Math.round(sum / WIDTH), pole * WIDTH, (pole + 1) * WIDTH);
  }
  writeFileSync(join(to, name), Buffer.from(grid.buffer));
  console.log(`${name}: ${WIDTH} x ${HEIGHT}`);
}
