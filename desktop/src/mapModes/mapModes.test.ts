import {
  PLATE_SIM_FEATURES,
  PLATE_SIM_ROCKS,
  PLATE_SIM_VIEWS,
  type TileInfo,
} from "@geomancer/sim/plateSim";
import { describe, expect, it } from "vitest";

import { linearToCss, plateColor } from "./color";
import { categoryOfTile, keyEntry, MAP_MODES, mapKey } from "./index";

const plates = [
  { plate: 1, speedCmPerYear: 2.34, driftCmPerYear: 1 },
  { plate: 4, speedCmPerYear: 0.5, driftCmPerYear: 3 },
];
const tile = { plate: 4, rock: "gneiss", feature: "island arc" } as TileInfo;

describe("MAP_MODES", () => {
  it("lists every view of the simulation once", () => {
    const ids = MAP_MODES.map((mode) => mode.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const view of PLATE_SIM_VIEWS) expect(ids).toContain(view);
  });
});

describe("mapKey", () => {
  it("lists the plates there are, by their own numbers", () => {
    const key = mapKey("plates", plates)!;
    expect(key.entries.map((entry) => entry.category)).toEqual([1, 4]);
    expect(key.entries[0]).toMatchObject({ name: "Plate 1", note: "2.3 cm/yr" });
  });

  it("numbers rocks and features by their place in the simulation's legends", () => {
    expect(mapKey("lithology", []).entries.map((entry) => entry.name)).toEqual(
      PLATE_SIM_ROCKS.map((rock) => rock.name),
    );
    mapKey("features", []).entries.forEach((entry, index) => {
      expect(entry).toMatchObject({ category: index, name: PLATE_SIM_FEATURES[index].name });
    });
  });

  it("has no key for views that are not a classification", () => {
    expect(mapKey("terrain", plates)).toBeNull();
    expect(mapKey("hexCells", plates)).toBeNull();
  });
});

describe("categoryOfTile", () => {
  it("finds a tile's entry in each key", () => {
    expect(categoryOfTile("plates", tile)).toBe(4);
    expect(PLATE_SIM_ROCKS[categoryOfTile("lithology", tile)!].name).toBe("gneiss");
    expect(PLATE_SIM_FEATURES[categoryOfTile("features", tile)!].name).toBe("island arc");
  });

  it("is null without a tile, a key, or a feature", () => {
    expect(categoryOfTile("plates", null)).toBeNull();
    expect(categoryOfTile("terrain", tile)).toBeNull();
    expect(categoryOfTile("features", { ...tile, feature: null })).toBeNull();
  });
});

describe("keyEntry", () => {
  it("finds the entry of a category, and is null otherwise", () => {
    const key = mapKey("plates", plates);
    expect(keyEntry(key, 4)).toMatchObject({ name: "Plate 4" });
    expect(keyEntry(key, 2)).toBeNull();
    expect(keyEntry(key, null)).toBeNull();
    expect(keyEntry(null, 4)).toBeNull();
  });
});

describe("colours", () => {
  it("prints the simulation's legend colours as written", () => {
    expect(mapKey("lithology", [])!.entries[0].color).toBe(PLATE_SIM_ROCKS[0].color);
  });

  it("shows a linear colour as the lighter sRGB the screen draws", () => {
    expect(linearToCss(0, 0, 0)).toBe("#000000");
    expect(linearToCss(1, 1, 1)).toBe("#ffffff");
    expect(linearToCss(0.5, 0.5, 0.5)).toBe("#bcbcbc");
  });

  it("gives each plate a stable colour of its own", () => {
    expect(plateColor(3)).toBe(plateColor(3));
    expect(new Set([1, 2, 3, 4, 5, 6].map(plateColor)).size).toBe(6);
    expect(plateColor(1)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
