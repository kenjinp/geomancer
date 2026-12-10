import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  KOPPEN,
  koppenAt,
  LAPSE_RATE,
  MONTHS,
  solveClimate,
  type Climate,
  type Surface,
} from "@geomancer/sim/climate";
import { describe, expect, it } from "vitest";

const W = 180;
const H = 90;

/** Today's Earth (PALEOMAP, a height every degree) as squares two degrees across. */
function earth(): Surface {
  const bytes = readFileSync(join(__dirname, "../../../public/paleo/earth-0ma.i16"));
  const map = new Int16Array(bytes.buffer, bytes.byteOffset, 360 * 181);
  const land = new Float32Array(W * H);
  const metres = new Float32Array(W * H);
  for (let row = 0; row < H; row++)
    for (let column = 0; column < W; column++) {
      let count = 0;
      let high = 0;
      for (let r = 0; r < 2; r++)
        for (let c = 0; c < 2; c++) {
          const m = map[(row * 2 + r) * 360 + column * 2 + c];
          if (m > 0) {
            count++;
            high += m;
          }
        }
      land[row * W + column] = count / 4;
      metres[row * W + column] = count ? high / count : 0;
    }
  return { width: W, height: H, land, metres };
}

const at = (climate: Climate, month: number, lat: number, lon: number) =>
  climate.months[month].temperature[Math.floor((90 - lat) / 2) * W + Math.floor((lon + 180) / 2)];
const zonal = (climate: Climate, lat: number) => {
  let sum = 0;
  for (let m = 0; m < MONTHS; m++)
    for (let c = 0; c < W; c++)
      sum += climate.months[m].temperature[Math.floor((90 - lat) / 2) * W + c];
  return sum / MONTHS / W;
};

/**
 * Earth's own figures are long-term means from memory of the standard
 * climatologies, good to a degree or two. The bounds are loose: they say
 * the model is in the right place, not that it is right.
 */
describe("climate of today's Earth", () => {
  const climate = solveClimate(earth());
  let mean = 0;
  let area = 0;
  for (let row = 0; row < H; row++) {
    const w = Math.cos(((90 - (row * 2 + 1)) * Math.PI) / 180);
    for (let c = 0; c < W; c++)
      for (let m = 0; m < MONTHS; m++) {
        mean += climate.months[m].temperature[row * W + c] * w;
        area += w;
      }
  }
  mean /= area;

  it("settles", () => expect(climate.years).toBeLessThan(40));
  // Earth: about 15 °C.
  it("has Earth's mean temperature", () => {
    expect(mean).toBeGreaterThan(12);
    expect(mean).toBeLessThan(17);
  });
  // Earth: 26.5 at the equator, 13 at 40° S, 1 at 60° S, -17 at 80° N.
  it("cools from the equator to the poles as Earth does", () => {
    expect(zonal(climate, 0)).toBeGreaterThan(24);
    expect(zonal(climate, 0)).toBeLessThan(30);
    expect(zonal(climate, -40)).toBeGreaterThan(10);
    expect(zonal(climate, -40)).toBeLessThan(17);
    expect(zonal(climate, -60)).toBeGreaterThan(-4);
    expect(zonal(climate, -60)).toBeLessThan(5);
    expect(zonal(climate, 80)).toBeGreaterThan(-22);
    expect(zonal(climate, 80)).toBeLessThan(-8);
  });
  // Earth: Yakutsk swings from -39 to 19, the north Pacific at 40° by about 10.
  it("swings more through the year inland than at sea", () => {
    const inland = at(climate, 6, 62, 130) - at(climate, 0, 62, 130);
    const atSea = at(climate, 7, 40, -160) - at(climate, 1, 40, -160);
    expect(inland).toBeGreaterThan(20);
    expect(atSea).toBeLessThan(10);
    expect(atSea).toBeGreaterThan(0);
  });
  it("turns the seasons over south of the equator", () => {
    expect(at(climate, 0, -30, 135)).toBeGreaterThan(at(climate, 6, -30, 135));
  });

  // Zonal means over the year. Earth: trades of about -5 m/s at 15°,
  // westerlies of 5 to 9 at 50°, 1020 hPa at 30° against 1011 at the equator.
  const ring = (field: (month: number) => Float32Array, lat: number) => {
    let sum = 0;
    for (let m = 0; m < MONTHS; m++)
      for (let c = 0; c < W; c++) sum += field(m)[Math.floor((90 - lat) / 2) * W + c];
    return sum / MONTHS / W;
  };
  const east = (m: number) => climate.months[m].low.east;
  const pressure = (m: number) => climate.months[m].pressure;
  it("blows from the east in the tropics and from the west in the middle latitudes", () => {
    for (const lat of [15, -15]) {
      expect(ring(east, lat)).toBeLessThan(-2);
      expect(ring(east, lat)).toBeGreaterThan(-10);
    }
    for (const lat of [50, -50]) {
      expect(ring(east, lat)).toBeGreaterThan(3);
      expect(ring(east, lat)).toBeLessThan(16);
    }
  });
  it("blows towards the equator near the ground in the tropics", () => {
    expect(ring((m) => climate.months[m].low.north, 12)).toBeLessThan(0);
    expect(ring((m) => climate.months[m].low.north, -12)).toBeGreaterThan(0);
  });
  it("has high pressure in the subtropics and low pressure either side", () => {
    for (const sign of [1, -1]) {
      expect(ring(pressure, 30 * sign)).toBeGreaterThan(ring(pressure, 0) + 2);
      expect(ring(pressure, 30 * sign)).toBeGreaterThan(ring(pressure, 60 * sign) + 5);
    }
  });
  it("has a jet aloft in each hemisphere, strongest in its winter", () => {
    const jet = (m: number, from: number, to: number) => {
      let most = 0;
      for (let lat = from; lat <= to; lat += 2)
        most = Math.max(
          most,
          ring(() => climate.months[m].high.east, lat),
        );
      return most;
    };
    expect(jet(0, 20, 70)).toBeGreaterThan(25);
    expect(jet(0, 20, 70)).toBeLessThan(60);
    expect(jet(0, 20, 70)).toBeGreaterThan(jet(6, 20, 70));
    expect(jet(6, -70, -20)).toBeGreaterThan(jet(0, -70, -20));
  });

  // Rain. Earth: 2.7 mm a day over the whole planet; over 1,500 mm a year
  // in the Congo and Amazon basins, under 50 in the Sahara.
  const yearly = (lat: number, lon: number) => {
    let sum = 0;
    for (let m = 0; m < MONTHS; m++)
      sum += climate.months[m].rain[Math.floor((90 - lat) / 2) * W + Math.floor((lon + 180) / 2)];
    return (sum / MONTHS) * 365;
  };
  const overall = (field: (m: number) => Float32Array) => {
    let sum = 0;
    let over = 0;
    for (let row = 0; row < H; row++) {
      const w = Math.cos(((90 - (row * 2 + 1)) * Math.PI) / 180);
      for (let c = 0; c < W; c++)
        for (let m = 0; m < MONTHS; m++) {
          sum += field(m)[row * W + c] * w;
          over += w;
        }
    }
    return sum / over;
  };
  it("rains as much as evaporates, and about as much as on Earth", () => {
    const rain = overall((m) => climate.months[m].rain);
    const evaporation = overall((m) => climate.months[m].evaporation);
    expect(rain).toBeGreaterThan(1.8);
    expect(rain).toBeLessThan(3.6);
    expect(Math.abs(rain - evaporation)).toBeLessThan(0.1 * rain);
  });
  it("is wet on the equator and dry under the subtropical highs", () => {
    expect(yearly(0, 22)).toBeGreaterThan(1000);
    expect(yearly(-2, -62)).toBeGreaterThan(1000);
    expect(yearly(24, 10)).toBeLessThan(350);
    expect(yearly(-24, -100)).toBeLessThan(600);
    expect(ring((m) => climate.months[m].rain, 0)).toBeGreaterThan(
      3 * ring((m) => climate.months[m].rain, 26),
    );
  });
  it("is wetter on a coast the westerlies blow onto than in the middle of the continent", () => {
    expect(yearly(48, -124)).toBeGreaterThan(2 * yearly(42, -100));
  });
  it("has monsoons: summer rain where the sun-heated land draws the sea air in", () => {
    const rain = (m: number, lat: number, lon: number) =>
      climate.months[m].rain[Math.floor((90 - lat) / 2) * W + Math.floor((lon + 180) / 2)];
    // India and Thailand in August against February; northern Australia the other way round.
    expect(rain(7, 22, 78)).toBeGreaterThan(2 * rain(1, 22, 78));
    expect(rain(7, 14, 100)).toBeGreaterThan(3 * rain(1, 14, 100));
    expect(rain(0, -14, 132)).toBeGreaterThan(3 * rain(6, -14, 132));
    expect(yearly(22, 78)).toBeGreaterThan(yearly(24, 10));
  });
  it("rains in summer in the middle of a continent", () => {
    const month = (m: number) => climate.months[m].rain[Math.floor((90 - 42) / 2) * W + 40];
    expect(month(6)).toBeGreaterThan(1.5 * month(0));
  });

  const cell = (lat: number, lon: number) =>
    Math.floor((90 - lat) / 2) * W + Math.floor((lon + 180) / 2);
  const overYear = (field: (m: number) => Float32Array, lat: number, lon: number) =>
    climate.months.reduce((sum, _, m) => sum + field(m)[cell(lat, lon)] / 12, 0);
  it("turns the oceans in gyres, fastest along their western shores", () => {
    // Clockwise in the north (more water passes to the right of the centre), the other way in the south.
    expect(climate.gyres[cell(30, -50)]).toBeGreaterThan(5);
    expect(climate.gyres[cell(30, 170)]).toBeGreaterThan(5);
    expect(climate.gyres[cell(-30, -20)]).toBeLessThan(-5);
    const north = (lat: number, lon: number) =>
      overYear((m) => climate.months[m].current.north, lat, lon);
    // The Gulf Stream and the Agulhas against the slow return in mid ocean.
    expect(north(32, -78)).toBeGreaterThan(0);
    expect(Math.abs(north(-30, 32))).toBeGreaterThan(5 * Math.abs(north(-30, 80)));
  });
  it("runs west along the equator and east round Antarctica", () => {
    const east = (lat: number, lon: number) =>
      overYear((m) => climate.months[m].current.east, lat, lon);
    expect(east(0, -140)).toBeLessThan(-0.02);
    expect(east(0, -25)).toBeLessThan(-0.02);
    expect(east(-58, -120)).toBeGreaterThan(0.05);
    // Through Drake Passage: Earth's is about 140 million cubic metres a second.
    const through = climate.gyres[cell(-80, 0)] - climate.gyres[cell(-20, -60)];
    expect(through).toBeGreaterThan(70);
    expect(through).toBeLessThan(280);
  });
  it("draws water up along the equator and off the western shores of continents", () => {
    const up = (lat: number, lon: number) => overYear((m) => climate.months[m].upwelling, lat, lon);
    expect(up(0, -140)).toBeGreaterThan(0);
    expect(up(-12, -79)).toBeGreaterThan(0);
    expect(up(30, -40)).toBeLessThan(0);
  });
  it("has a cooler sea on the eastern side of an ocean than out in the middle", () => {
    const sea = (lat: number, lon: number) => overYear((m) => climate.months[m].sea, lat, lon);
    expect(sea(-14, -78)).toBeLessThan(sea(-14, -140) - 2);
    expect(sea(-22, 12)).toBeLessThan(sea(-22, -20) - 1);
  });

  it("sorts the land into Köppen's zones much as Earth's are", () => {
    const zone = (lat: number, lon: number, metres = 0) =>
      KOPPEN[koppenAt(climate.year, cell(lat, lon), LAPSE_RATE * metres)].code;
    // Rainforest on the equator, savanna and steppe either side, ice on the caps.
    expect(zone(-2, -62)[0]).toBe("A");
    expect(zone(0, 22)[0]).toBe("A");
    expect(zone(24, 10)[0]).toBe("B");
    expect(zone(-24, 134)[0]).toBe("B");
    expect(zone(-34, -58)).toBe("Cfa");
    expect(zone(56, 38)[0]).toBe("D");
    expect(zone(72, -40, 2500)).toBe("EF");
    expect(zone(-80, 0, 2500)).toBe("EF");
    // A mountain is colder by its height: the same place, 4 km up, is tundra or ice.
    expect(zone(-2, -62, 4500)[0]).toBe("E");
  });
});
