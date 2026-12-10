import {
  CLIMATE_SCALES,
  PLATE_SIM_FEATURES,
  PLATE_SIM_PROVINCES,
  PLATE_SIM_ROCKS,
  type PlateSimView,
  type TileInfo,
} from "@geomancer/sim/plateSim";

import { KOPPEN } from "@geomancer/sim/climate";
import { plateColor } from "./color";

/** The simulation's views, and one of the display grid alone. */
export type MapModeId = PlateSimView | "hexCells";

export type MapModeGroup = "tectonic" | "climate";

export interface MapMode {
  id: MapModeId;
  /** Which tab of the panel it is listed under. Tectonic unless said. */
  group?: MapModeGroup;
  label: string;
  description: string;
}

export const MAP_MODES: MapMode[] = [
  {
    id: "terrain",
    label: "Terrain",
    description: "Land by height and sea by depth.",
  },
  {
    id: "tectonic",
    label: "Tectonic map",
    description:
      "The kind of ground each place is: ranges being built, old ones, and the platform they stand on.",
  },
  {
    id: "crust",
    label: "Crust",
    description: "Bare rock: lighter where higher, sea floor darker with age, new crust glowing.",
  },
  { id: "plates", label: "Plates", description: "The rigid plates the crust is divided into." },
  {
    id: "lithology",
    label: "Lithology",
    description: "The rock at the top of each column, read off what the column holds now.",
  },
  {
    id: "features",
    label: "Tectonic features",
    description: "What tectonics is doing to each place right now.",
  },
  { id: "elevation", label: "Elevation", description: "Height above and depth below sea level." },
  {
    id: "age",
    label: "Crust age",
    description: "Sea floor from red (new) to blue (old), banded every 20 million years.",
  },
  {
    id: "uplift",
    label: "Uplift",
    description:
      "How fast tectonics is raising the ground (orange to yellow) or letting it sink (blue), from 1 m to 1 km per million years. Rivers are left out.",
  },
  { id: "stress", label: "Stress", description: "How hard each place is being squeezed." },
  {
    id: "volcanism",
    label: "Volcanism",
    description: "Where volcanic rock lies (violet) and where it is being added to (orange).",
  },
  {
    id: "mantle",
    label: "Mantle",
    description: "Heat under the plates: blue cold and sinking, orange warm and rising.",
  },
  { id: "land", label: "Land", description: "Everything above sea level." },
  {
    id: "surface",
    group: "climate",
    label: "Surface",
    description:
      "The planet as it would look from above this month: forest, grassland, desert and tundra as the climate makes them, with snow on the land and ice on the sea where it is cold enough.",
  },
  {
    id: "temperature",
    group: "climate",
    label: "Temperature",
    description:
      "The month's mean air temperature at the ground: the sunlight's balance at sea level, colder by 6.5 °C for each km of height.",
  },
  {
    id: "seaTemperature",
    group: "climate",
    label: "Sea temperature",
    description:
      "The month's mean temperature of the sea's surface: cooler where the winds draw water up from below and where currents come from the poles, warmer where they come from the tropics. It goes no colder than sea water freezes, -1.8 °C.",
  },
  {
    id: "koppen",
    group: "climate",
    label: "Climate zones",
    description:
      "Köppen's climate zones, which are also near enough what grows there: from the year's temperatures and rain, with every mountain colder by its height. Pick a zone in the key to find it.",
  },
  {
    id: "oceanCurrent",
    group: "climate",
    label: "Ocean currents",
    description:
      "The month's currents at the sea's surface: the gyres the winds set turning, fast along the western shores, and the drift the wind pushes across itself. The lines run the way the water flows.",
  },
  {
    id: "snowIce",
    group: "climate",
    label: "Snow and ice",
    description: "Where snow lies on the land and ice on the sea this month, over the terrain.",
  },
  {
    id: "insolation",
    group: "climate",
    label: "Insolation",
    description: "Sunlight reaching the top of the air this month, averaged over day and night.",
  },
  {
    id: "pressure",
    group: "climate",
    label: "Pressure",
    description:
      "The month's mean pressure at sea level, with a line every 4 hPa: low over what is warm, high over what is cold, and a belt of highs and lows either side of the westerlies.",
  },
  {
    id: "windLow",
    group: "climate",
    label: "Wind, near the ground",
    description:
      "The month's mean wind near the ground: its speed, and lines running the way it blows.",
  },
  {
    id: "windMid",
    group: "climate",
    label: "Wind, 500 hPa",
    description: "The month's mean wind about 5.5 km up, where pressure is 500 hPa.",
  },
  {
    id: "windHigh",
    group: "climate",
    label: "Wind, 250 hPa",
    description:
      "The month's mean wind about 10 km up, where pressure is 250 hPa: the height of the jet streams.",
  },
  {
    id: "precipitation",
    group: "climate",
    label: "Precipitation",
    description:
      "The month's rain and snow. Mountains wring rain from wind that climbs them and leave a dry lee behind.",
  },
  {
    id: "humidity",
    group: "climate",
    label: "Humidity",
    description: "How full of water the air is this month, from the ground to the top.",
  },
  {
    id: "cloud",
    group: "climate",
    label: "Cloud",
    description: "The share of the sky under cloud this month.",
  },
  {
    id: "evaporation",
    group: "climate",
    label: "Evaporation",
    description: "Water taken up by the air this month, from the sea and from what the soil holds.",
  },
  {
    id: "hexCells",
    label: "Hex cells",
    description: "Every cell of the display grid in its own colour. A debugging view of the grid.",
  },
];

export const groupOf = (mode: MapMode): MapModeGroup => mode.group ?? "tectonic";

/** A colour scale to draw under a map mode that has one: values and `#rrggbb` colours, lowest first. */
export interface MapScale {
  unit: string;
  stops: { value: number; color: string }[];
}

export function mapScale(id: MapModeId): MapScale | null {
  if (!(id in CLIMATE_SCALES)) return null;
  const scale = CLIMATE_SCALES[id as keyof typeof CLIMATE_SCALES];
  return {
    unit: scale.unit,
    stops: scale.stops.map(([value, color]) => ({
      value,
      color: `#${color.toString(16).padStart(6, "0")}`,
    })),
  };
}

export const mapMode = (id: MapModeId) => MAP_MODES.find((mode) => mode.id === id)!;

/** One line of a map mode's key: a kind of place that can be picked out on the map. */
export interface KeyEntry {
  /** What the simulation calls it (see `PlateSim.setHighlight`). */
  category: number;
  name: string;
  /** `#rrggbb`, as drawn on the map. */
  color: string;
  /** One line saying what it is. */
  note?: string;
  /** Facts shown when the entry is picked. */
  details: { label: string; value: string }[];
}

export interface MapKey {
  title: string;
  /** In the order they are listed. */
  entries: KeyEntry[];
}

/** A plate as the simulation reports it (`PlateSim.plates`). */
export interface PlateSummary {
  plate: number;
  speedCmPerYear: number;
  driftCmPerYear: number;
}

const speed = (cmPerYear: number) => `${cmPerYear.toFixed(1)} cm/yr`;

const legendKey = (
  title: string,
  legend: readonly { name: string; color: string; note: string }[],
): MapKey => ({
  title,
  entries: legend.map((item, category) => ({
    category,
    name: item.name,
    color: item.color,
    note: item.note,
    details: [],
  })),
});

const ROCKS_KEY = legendKey("Rocks", PLATE_SIM_ROCKS);
const FEATURES_KEY = legendKey("Features", PLATE_SIM_FEATURES);
const PROVINCES_KEY = legendKey("Provinces", PLATE_SIM_PROVINCES);
const ZONES_KEY = legendKey(
  "Climate zones",
  KOPPEN.map((zone) => ({
    name: `${zone.code} · ${zone.name}`,
    color: zone.color,
    note: zone.note,
  })),
);

/** The key of a map mode, if it has one. The plates' key follows the plates there are now. */
export function mapKey(id: MapModeId, plates: PlateSummary[]): MapKey | null {
  if (id === "lithology") return ROCKS_KEY;
  if (id === "features") return FEATURES_KEY;
  if (id === "tectonic") return PROVINCES_KEY;
  if (id === "koppen") return ZONES_KEY;
  if (id !== "plates") return null;
  return {
    title: "Plates",
    entries: plates.map((plate) => ({
      category: plate.plate,
      name: `Plate ${plate.plate}`,
      color: plateColor(plate.plate),
      note: speed(plate.speedCmPerYear),
      details: [
        { label: "Speed", value: speed(plate.speedCmPerYear) },
        { label: "Mantle drift beneath", value: speed(plate.driftCmPerYear) },
      ],
    })),
  };
}

/** Which entry of a mode's key a tile belongs to, if any. */
export function categoryOfTile(id: MapModeId, tile: TileInfo | null): number | null {
  if (!tile) return null;
  if (id === "plates") return tile.plate;
  if (id === "lithology") return PLATE_SIM_ROCKS.findIndex((rock) => rock.name === tile.rock);
  if (id === "tectonic")
    return PLATE_SIM_PROVINCES.findIndex((province) => province.name === tile.province);
  if (id === "features") {
    const index = PLATE_SIM_FEATURES.findIndex((feature) => feature.name === tile.feature);
    return index < 0 ? null : index;
  }
  return null;
}

/** The entry of a key for a category, if there is one. */
export function keyEntry(key: MapKey | null, category: number | null): KeyEntry | null {
  if (category === null || !key) return null;
  return key.entries.find((entry) => entry.category === category) ?? null;
}
