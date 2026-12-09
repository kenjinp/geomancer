// Turns Peter Bird's PB2002 model of the Earth's plates into the map of
// plates the app starts "Earth today" from: which plate holds each point,
// every half a degree.
//
//   node packages/sim/scripts/import-plates.mjs PB2002_plates.json desktop/public/paleo
//
// The source is the GeoJSON conversion by Hugo Ahlenius
// (https://github.com/fraxen/tectonicplates) of Bird, P. (2003), An updated
// digital model of plate boundaries, G-cubed 4(3), 1027. Rows run from
// latitude 90 to -90 and columns east from -180: 720 x 361, one byte each.
//
// PB2002 has 52 plates, most of them slivers a few cells across in the
// simulation. Those smaller than `SMALLEST` of the planet's surface are
// counted with the plate they share the most boundary with.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SMALLEST = 0.003;
const [source, out] = process.argv.slice(2);
const { features } = JSON.parse(readFileSync(source, "utf8"));
const WIDTH = 720;
const HEIGHT = 361;
const codes = [];
const names = [];
const ids = new Int16Array(WIDTH * HEIGHT).fill(-1);
// Just off the grid's points, so that none lies on an edge between plates.
const latitudeOf = (row) => 90 - row * 0.5 - 1e-4;
const longitudeOf = (column) => -180 + column * 0.5 + 1e-4;
for (const feature of features) {
  let plate = codes.indexOf(feature.properties.Code);
  if (plate < 0) {
    plate = codes.length;
    codes.push(feature.properties.Code);
    names.push(feature.properties.PlateName);
  }
  const { type, coordinates } = feature.geometry;
  for (const polygon of type === "MultiPolygon" ? coordinates : [coordinates]) {
    for (let row = 0; row < HEIGHT; row++) {
      const latitude = latitudeOf(row);
      // Where this row crosses the polygon's edges: it is inside between each pair.
      const crossings = [];
      for (const ring of polygon) {
        for (let k = 0; k + 1 < ring.length; k++) {
          const [x0, y0] = ring[k];
          const [x1, y1] = ring[k + 1];
          if (y0 > latitude === y1 > latitude) continue;
          crossings.push(x0 + ((latitude - y0) / (y1 - y0)) * (x1 - x0));
        }
      }
      crossings.sort((a, b) => a - b);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        for (let column = 0; column < WIDTH; column++) {
          const longitude = longitudeOf(column);
          if (longitude >= crossings[k] && longitude < crossings[k + 1])
            ids[row * WIDTH + column] = plate;
        }
      }
    }
  }
}
const neighbours = (at) => {
  const column = at % WIDTH;
  const row = (at - column) / WIDTH;
  const near = [row * WIDTH + ((column + 1) % WIDTH), row * WIDTH + ((column + WIDTH - 1) % WIDTH)];
  if (row > 0) near.push(at - WIDTH);
  if (row < HEIGHT - 1) near.push(at + WIDTH);
  return near;
};
// Points no polygon covered (the poles' own rows, mostly) take the plate beside them.
let missed = 0;
for (let left = ids.filter((id) => id < 0).length; left > 0; ) {
  const filled = [];
  for (let at = 0; at < ids.length; at++) {
    if (ids[at] >= 0) continue;
    const from = neighbours(at).find((next) => ids[next] >= 0);
    if (from !== undefined) filled.push([at, ids[from]]);
  }
  if (filled.length === 0) throw new Error("no plate anywhere");
  for (const [at, id] of filled) ids[at] = id;
  missed += filled.length;
  left -= filled.length;
}
const shareOf = (row) => Math.max(Math.cos(((90 - row * 0.5) * Math.PI) / 180), 0);
let whole = 0;
for (let row = 0; row < HEIGHT; row++) whole += shareOf(row) * WIDTH;
// The slivers, smallest first, each to the plate it borders most.
for (;;) {
  const sizes = codes.map(() => 0);
  for (let at = 0; at < ids.length; at++) sizes[ids[at]] += shareOf(Math.floor(at / WIDTH)) / whole;
  let least = -1;
  for (let plate = 0; plate < codes.length; plate++) {
    if (sizes[plate] <= 0 || sizes[plate] >= SMALLEST) continue;
    if (least < 0 || sizes[plate] < sizes[least]) least = plate;
  }
  if (least < 0) break;
  const beside = codes.map(() => 0);
  for (let at = 0; at < ids.length; at++) {
    if (ids[at] !== least) continue;
    for (const next of neighbours(at)) if (ids[next] !== least) beside[ids[next]]++;
  }
  const to = beside.indexOf(Math.max(...beside));
  for (let at = 0; at < ids.length; at++) if (ids[at] === least) ids[at] = to;
}
// Number the plates that are left from 0, largest first.
const sizes = codes.map(() => 0);
for (let at = 0; at < ids.length; at++) sizes[ids[at]] += shareOf(Math.floor(at / WIDTH)) / whole;
const kept = codes
  .map((_, plate) => plate)
  .filter((plate) => sizes[plate] > 0)
  .sort((a, b) => sizes[b] - sizes[a]);
const bytes = new Uint8Array(ids.length);
for (let at = 0; at < ids.length; at++) bytes[at] = kept.indexOf(ids[at]);
writeFileSync(join(out, "earth-plates.u8"), bytes);
console.log(
  `earth-plates.u8: ${WIDTH} x ${HEIGHT}, ${kept.length} plates, ${missed} points filled in`,
);
console.log(kept.map((plate) => `${names[plate]} ${(sizes[plate] * 100).toFixed(1)}%`).join(", "));
