// Turns NOAA's ETOPO2v2 relief of the Earth into the map the app starts
// "Earth today" from: a height in metres every fifth of a degree, which is
// about the width of one of the simulation's cells.
//
//   node packages/sim/scripts/import-etopo2.mjs ETOPO2v2c_i2_LSB.bin desktop/public/paleo
//
// The source is cell-registered, 2 arc-minutes a cell, 10800 x 5400, 16-bit
// little-endian, rows from the north, columns east from longitude -180
// (https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2/ETOPO2v2-2006/ETOPO2v2c/raw_binary/).
// Each point written is the mean of the six-by-six cells around it. Rows
// run from latitude 90 to -90 and columns east from -180: 1800 x 901.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [source, out] = process.argv.slice(2);
const bytes = readFileSync(source);
const COLUMNS = 10800;
const ROWS = 5400;
const cells = new Int16Array(bytes.buffer, bytes.byteOffset, COLUMNS * ROWS);
const EACH = 6;
const width = COLUMNS / EACH;
const height = ROWS / EACH + 1;
const metres = new Int16Array(width * height);
for (let r = 0; r < height; r++) {
  for (let c = 0; c < width; c++) {
    let sum = 0;
    let count = 0;
    for (let dr = -EACH / 2; dr < EACH / 2; dr++) {
      const row = r * EACH + dr;
      if (row < 0 || row >= ROWS) continue;
      for (let dc = -EACH / 2; dc < EACH / 2; dc++) {
        sum += cells[row * COLUMNS + ((c * EACH + dc + COLUMNS) % COLUMNS)];
        count++;
      }
    }
    metres[r * width + c] = Math.round(sum / count);
  }
}
// A pole is one place: every point of its row is the same.
for (const r of [0, height - 1]) {
  let sum = 0;
  for (let c = 0; c < width; c++) sum += metres[r * width + c];
  metres.fill(Math.round(sum / width), r * width, (r + 1) * width);
}
writeFileSync(join(out, "earth-etopo2.i16"), Buffer.from(metres.buffer));
console.log(`earth-etopo2.i16: ${width} x ${height}`);
