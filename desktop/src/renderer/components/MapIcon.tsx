import type { MapModeId } from "@/mapModes/index";

// Each glyph shares a 24-unit grid. The wind maps mark altitude with bars.
const wind = "M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M3 16h7a3 3 0 1 1-3 3";
const paths: Record<MapModeId, string> = {
  terrain: "M1 20 9 5l5 9 3-5 6 11ZM6 11l3 2 2-3M13 12l4 8",
  tectonic: "M2 5l7-2 6 3 7-2v15l-7 2-6-3-7 2ZM9 3v15m6-12v15M3 14l4-5 6 5 5-6 3 2",
  crust: "M2 7l10-5 10 5-10 5ZM2 7v10l10 5 10-5V7M2 12l10 5 10-5m-10 0v10",
  plates: "M3 3h10l-4 7-6 2ZM3 15l7-3 4 9H3ZM16 3h5v11l-9-4ZM13 13l8 4v4h-4Z",
  lithology: "M2 15l5-10 8-2 7 8-4 9-11 1ZM7 5l5 7-5 9m5-9 10-1m-10 1 6 8",
  features: "M2 19l6-9 4 6 5-10 5 13ZM2 6h7M6 3l3 3-3 3M12 21h10",
  elevation: "M3 20h18M5 16h14M8 12h8M12 9V2m-4 4 4-4 4 4",
  age: "M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4m1-3h8M9 9h6",
  uplift: "M2 20l5-5 5 2 5-5 5 3M7 11V3m-4 4 4-4 4 4m6 2V2m-3 3 3-3 3 3",
  stress: "M2 12h7m-4-4 4 4-4 4m17-4h-7m4-4-4 4 4 4M13 2l-2 6 2 8-2 6",
  volcanism: "M2 21l6-9 2-4h4l2 4 6 9ZM8 12l3 2 2-2 4 3M12 5V2M7 6 4 3m13 3 3-3",
  mantle: "M12 2c2 6 8 8 8 13a8 7 0 0 1-16 0c0-3 2-6 4-8l1 5q4-4 3-10Zm0 11q-8 9 0 9t0-9Z",
  land: "M2 17q2-5 7-5t7 1 6 4M2 20h20M9 12l2-8m0 0Q5 1 3 7m8-3q6-4 9 2m-9-2q4 1 4 5M11 4Q7 4 6 9",
  hexCells: "M12 2l9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10",
  surface: "M12 2 5 11h3l-5 7h18l-5-7h3ZM12 18v4",
  temperature: "M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 17V9m6-4h3m-3 4h2m-2 4h3",
  seaTemperature:
    "M5 11V4a2 2 0 1 1 4 0v7a4 4 0 1 1-4 0ZM7 14V9m7 0q2-2 4 0t4 0m-8 5q2-2 4 0t4 0M2 20q2-2 5 0t5 0 5 0 5 0",
  koppen:
    "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM3 7h18M2 12h20M3 17h18M12 2q-9 10 0 20 9-10 0-20",
  oceanCurrent: "M2 7q6-6 13 0t7 0M2 13q4-4 10 0t10 0M2 19q4-4 10 0t9-1m-5 0h5v5",
  snowIce:
    "M12 2v20M3 7l18 10M3 17 21 7M9 3l3 3 3-3M9 21l3-3 3 3M3 10l4-1-1-4m12 0-1 4 4 1M3 14l4 1-1 4m12 0-1-4 4-1",
  insolation:
    "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  pressure: "M4 19a10 10 0 1 1 16 0ZM12 15l5-7M5 12h2m0-5 1 1m4-3v2m5 5h2M10 15h4",
  windLow: wind + "M15 21h6",
  windMid: wind + "M15 21h6m-6-3h6",
  windHigh: wind + "M15 21h6m-6-3h6m-6-3h6",
  precipitation: "M6 14a4 4 0 1 1 0-8 6 6 0 0 1 11 2 3 3 0 1 1 1 6ZM7 17l-2 4m8-4-2 4m8-4-2 4",
  humidity: "M12 2c2 4 8 9 8 13a8 7 0 1 1-16 0c0-4 6-9 8-13ZM8 15q0 3 3 3",
  cloud: "M6 18a5 5 0 1 1 1-10 6 6 0 0 1 12 2 4 4 0 1 1-1 8Z",
  evaporation: "M2 20q2-2 5 0t5 0 5 0 5 0M6 15V6L3 9m3-3 3 3m3 6V2L9 5m3-3 3 3m3 10V6l-3 3m3-3 3 3",
};
export function MapIcon({ id }: { id: MapModeId }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[id]} />
    </svg>
  );
}
