import { bench, run } from "mitata";
import {
  buildHexGrid,
  hexGridForEachNear,
  hexHash,
  hexLocate,
  hexNeighbor,
  hexParent,
  hexTriad,
} from "../src/index";

const POINTS = 4096;
const directions = new Float64Array(POINTS * 3);
let seed = 1;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let n = 0; n < POINTS; n++) {
  const z = random() * 2 - 1;
  const phi = random() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  directions[n * 3] = s * Math.cos(phi);
  directions[n * 3 + 1] = s * Math.sin(phi);
  directions[n * 3 + 2] = z;
}

const cell = [0, 0];
const triad = [0, 0, 0, 0, 0, 0];
let sink = 0;

bench("hexLocate x4096 (level 12)", () => {
  for (let n = 0; n < POINTS; n++) {
    hexLocate(directions[n * 3], directions[n * 3 + 1], directions[n * 3 + 2], 12, cell);
    sink += cell[0];
  }
});

bench("hexTriad x4096 (level 12)", () => {
  for (let n = 0; n < POINTS; n++) {
    hexTriad(directions[n * 3], directions[n * 3 + 1], directions[n * 3 + 2], 12, triad);
    sink += triad[0];
  }
});

bench("hexNeighbor x4096 (6 directions)", () => {
  for (let n = 0; n < POINTS; n++) {
    hexNeighbor(n - 2048, (n * 7) % 4096, 12, n % 6, cell);
    sink += cell[1];
  }
});

bench("hexParent + hexHash x4096", () => {
  for (let n = 0; n < POINTS; n++) {
    hexParent(n - 2048, (n * 7) % 4096, 12, cell);
    sink += hexHash(cell[0], cell[1], 11);
  }
});

// A million items with a power-law size distribution (many small, few huge),
// like craters: reaches from 1e-5 rad up to 0.1 rad.
const ITEMS = 1_000_000;
const items = new Float32Array(ITEMS * 4);
for (let n = 0; n < ITEMS; n++) {
  const z = random() * 2 - 1;
  const phi = random() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  items[n * 4] = s * Math.cos(phi);
  items[n * 4 + 1] = s * Math.sin(phi);
  items[n * 4 + 2] = z;
  items[n * 4 + 3] = 1e-5 / (1 - random() * (1 - 1e-4));
}

bench("buildHexGrid (1M items)", () => {
  sink += buildHexGrid(items).cellCount;
});

const grid = buildHexGrid(items);
bench("hexGridForEachNear x4096 (1M items)", () => {
  for (let n = 0; n < POINTS; n++) {
    hexGridForEachNear(
      grid,
      directions[n * 3],
      directions[n * 3 + 1],
      directions[n * 3 + 2],
      (i) => {
        sink += i;
      },
    );
  }
});

await run();
if (sink === Number.NEGATIVE_INFINITY) console.log(sink);
