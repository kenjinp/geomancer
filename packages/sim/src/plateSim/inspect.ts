import { hexCenter } from "@geomancer/hex";
import { locateJittered } from "./jitter";
import {
  CONTINENT_MIN,
  CRUST_KM_PER_HEIGHT,
  LAND_METRES,
  PLANET_RADIUS_KM,
  PLATE_SIM_MAX_HOTSPOTS,
  CRUST_DENSITY,
  OCEAN_CRUST,
  PLATE_SIM_MAX_RATE,
  SEA_LEVEL_CRUST,
  SEDIMENT_DENSITY,
  SEDIMENT_METRES,
  UNDER_WATER,
  VOLCANIC_DENSITY,
  VOLCANIC_METRES,
  WATER_DENSITY,
} from "./constants";
import {
  CAUSE_COLLISION,
  CAUSE_UNDER_CONTINENT,
  CAUSE_UNDER_SEA_FLOOR,
  elevationCpu,
  trenchBendCpu,
  warmthCpu,
  closingRateCpu,
  closingShareCpu,
} from "./crust";
import { BUILDING, OLD_RANGE, RANGE, STILL_WARM } from "./views/tectonic";
import type { Plate, TileCause, TileColumn, TileFeature, TileInfo } from "./types";
import {
  ARC_REACH,
  COVER_METRES,
  HARD_SQUEEZE,
  PILE,
  REEF_DEPTH,
  REEF_LATITUDE,
  ROOT_KM,
  SHIELD_MYR,
  THIN,
} from "./views/lithology";
import type { World } from "./world";

/**
 * The cell drawn under a direction: the one whose jittered centre is
 * nearest when cells are drawn jittered, the true cell otherwise. Matches
 * `views/sample.ts`, so what is picked is what is seen.
 */
export function pickCell(
  world: World,
  direction: [number, number, number],
  jittered: boolean,
): { i: number; j: number; slot: number } {
  const cell = locateJittered(
    direction[0],
    direction[1],
    direction[2],
    world.level,
    jittered ? 1 : 0,
    [0, 0],
  );
  return { i: cell[0], j: cell[1], slot: cell[0] + world.n + (cell[1] + world.n) * world.width };
}

const CAUSES: Record<number, TileCause> = {
  [CAUSE_COLLISION]: "continent pressed into continent",
  [CAUSE_UNDER_CONTINENT]: "sea floor sinking under continent",
  [CAUSE_UNDER_SEA_FLOOR]: "sea floor sinking under sea floor",
};

/**
 * Turn a cell's raw records (from `systems/probe.ts`) into something a
 * person can read: unpacked, in Earth's units, and labelled the way the
 * features view labels it.
 */
export function describeTile(
  world: World,
  plates: Plate[],
  cell: { i: number; j: number },
  records: Float32Array,
): TileInfo {
  const [, , sediment, plateWord, continental, squeezed, heat, age, tag, , , pile] = records;
  const flex = records[14] ?? 0;
  const elevation =
    elevationCpu(continental, age, sediment, pile, trenchBendCpu(tag, squeezed)) + flex;
  const land = elevation > 0;
  const continent = continental > CONTINENT_MIN;
  const kind = continent ? "continent" : land ? "island" : "sea floor";
  const squeeze = Math.max(0, Math.min(1, squeezed));
  const causeNumber = Math.floor(tag);
  const onOverlap = tag - causeNumber > 0.25;
  const cause = squeeze >= 0.03 ? (CAUSES[causeNumber] ?? null) : null;

  const center = hexCenter(cell.i, cell.j, world.level, [0, 0, 0]);
  let hotspot = false;
  for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
    const [x, y, z, strength] = world.hotspots.data.subarray(h * 4, h * 4 + 4);
    if (strength > 0 && x * center[0] + y * center[1] + z * center[2] > world.hotspotReach)
      hotspot = true;
  }

  // How fast the plate carries this spot: |spin x position|, as cm per year
  // on an Earth-sized planet (1 km per million years is 0.1 cm a year).
  const plate = plates[Math.round(plateWord) - 1];
  const [sx, sy, sz] = plate?.active ? plate.spin : [0, 0, 0];
  const speed = Math.hypot(
    sy * center[2] - sz * center[1],
    sz * center[0] - sx * center[2],
    sx * center[1] - sy * center[0],
  );

  // Same order of precedence as the features view, highest first.
  let feature: TileFeature | null = null;
  if (hotspot) feature = "hotspot";
  else if (!land && age < 6) feature = "spreading ridge";
  else if (cause && onOverlap && causeNumber >= CAUSE_UNDER_CONTINENT) feature = "subduction front";
  else if (cause && causeNumber === CAUSE_UNDER_SEA_FLOOR) feature = "island arc";
  else if (cause && causeNumber === CAUSE_UNDER_CONTINENT) feature = "continental arc";
  else if (cause && causeNumber === CAUSE_COLLISION) feature = "collision belt";
  else if (pile > 0.03 && heat > 0.6) feature = "active volcano";
  else if (pile > 0.05) feature = "old volcano";
  else if (kind === "island") feature = "volcanic islands";

  // The same order as the lithology view, later over earlier.
  const overSlab = causeNumber === CAUSE_UNDER_CONTINENT || causeNumber === CAUSE_UNDER_SEA_FLOOR;
  const crustKm = continental * CRUST_KM_PER_HEIGHT;
  let rock: TileInfo["rock"] = continent ? "granite" : "basalt";
  if (continent && age > SHIELD_MYR) rock = "gneiss";
  if (continent && overSlab && squeezed > ARC_REACH) rock = "granodiorite";
  if (
    continent &&
    (crustKm > ROOT_KM || (causeNumber === CAUSE_COLLISION && squeezed > HARD_SQUEEZE))
  )
    rock = "metamorphic";
  if (sediment * SEDIMENT_METRES > COVER_METRES)
    rock = continent ? (land ? "sandstone" : "shale") : "oceanic sediment";
  if (pile > PILE) rock = overSlab || continental > THIN ? "andesite" : "hotspot basalt";
  if (!land && elevation > -REEF_DEPTH / LAND_METRES && Math.abs(center[2]) < REEF_LATITUDE)
    rock = "carbonate";

  // The same order as the tectonic map, later over earlier.
  let province: TileInfo["province"] = "oceanic crust";
  if (kind === "island") province = "volcanic islands";
  if (!continent && causeNumber === CAUSE_UNDER_SEA_FLOOR && squeezed > ARC_REACH)
    province = "island arc";
  if (continent) province = age > SHIELD_MYR ? "shield" : "platform";
  if (continent && !land) province = "shelf";
  const high = land && elevation > OLD_RANGE;
  if (continent && high) province = "ancient mountain belt";
  const pressed = causeNumber === CAUSE_COLLISION || overSlab;
  if (
    continent &&
    land &&
    elevation > RANGE &&
    ((pressed && squeezed > BUILDING) || (high && heat > STILL_WARM))
  )
    province = "mountain belt";

  const bend = trenchBendCpu(tag, squeezed);
  const crustHeight = Math.max(continental, OCEAN_CRUST);
  const dry = crustHeight + sediment + pile + warmthCpu(age) - SEA_LEVEL_CRUST;
  const layers: TileColumn["layers"] = [
    {
      name: "sea" as const,
      thicknessMetres: Math.max(-elevation, 0) * LAND_METRES,
      density: WATER_DENSITY,
      addsMetres: 0,
    },
    {
      name: "sediment" as const,
      thicknessMetres: sediment * SEDIMENT_METRES,
      density: SEDIMENT_DENSITY,
      addsMetres: sediment * LAND_METRES,
    },
    {
      name: "volcanic rock" as const,
      thicknessMetres: pile * VOLCANIC_METRES,
      density: VOLCANIC_DENSITY,
      addsMetres: pile * LAND_METRES,
    },
    {
      name: "crust" as const,
      thicknessMetres: crustHeight * CRUST_KM_PER_HEIGHT * 1000,
      density: CRUST_DENSITY,
      addsMetres: crustHeight * LAND_METRES,
    },
  ].filter((layer) => layer.thicknessMetres >= 0.5);
  const rockMetres = layers
    .filter((layer) => layer.name !== "sea")
    .reduce((sum, layer) => sum + layer.thicknessMetres, 0);
  const column: TileColumn = {
    layers,
    warmthMetres: warmthCpu(age) * LAND_METRES * (dry > 0 ? 1 : UNDER_WATER),
    flexMetres: flex * LAND_METRES,
    trenchMetres: bend * LAND_METRES,
    crustBaseKm: (rockMetres - elevation * LAND_METRES) / 1000,
    riverMetresPerMyr: (records[13] ?? 0) * LAND_METRES,
    upliftMetresPerMyr: (records[15] ?? 0) * LAND_METRES,
    closing: closingShareCpu(records[12] ?? 0.5),
    closingCmPerYear:
      closingRateCpu(records[12] ?? 0.5) * PLATE_SIM_MAX_RATE * PLANET_RADIUS_KM * 0.1,
  };

  return {
    column,
    rock,
    province,
    cell: { i: cell.i, j: cell.j, level: world.level },
    plate: Math.round(plateWord),
    plateSpeedCmPerYear: speed * PLANET_RADIUS_KM * 0.1,
    kind,
    elevationMetres: land
      ? Math.max(elevation, 0.002) * LAND_METRES
      : Math.min(elevation, -0.0001) * LAND_METRES,
    ageMillionYears: age,
    heat,
    squeeze,
    cause,
    feature,
    hotspot,
    volcanicPileMetres: pile * VOLCANIC_METRES,
    crustKm: crustHeight * CRUST_KM_PER_HEIGHT,
    sedimentMetres: sediment * SEDIMENT_METRES,
    erupting: pile > 0.03 && heat > 0.6,
  };
}
