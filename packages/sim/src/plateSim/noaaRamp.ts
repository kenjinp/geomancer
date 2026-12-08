import { clamp, float, mix } from "three/tsl";
import type { Node } from "three/webgpu";
import { rgb as screenColor } from "./crust";

/**
 * The NOAA-style elevation ramp used by geomancer's cartography
 * (`desktop/src/lib/cartography/colors.ts`), highest first. Elevations in metres.
 */
export const NOAA_RAMP = [
  { color: "#ffffff", elevation: 8000 },
  { color: "#E0D7D0", elevation: 4000 },
  { color: "#CDB99C", elevation: 2000 },
  { color: "#BA9468", elevation: 1000 },
  { color: "#9B7E43", elevation: 500 },
  { color: "#75752D", elevation: 250 },
  { color: "#456C18", elevation: 50 },
  { color: "#175515", elevation: 10 },
  { color: "#004023", elevation: 0.1 },
  { color: "#E0FCE4", elevation: 0 },
  { color: "#ABE2D7", elevation: -2 },
  { color: "#79C6CD", elevation: -10 },
  { color: "#5CACCA", elevation: -50 },
  { color: "#3F91C7", elevation: -250 },
  { color: "#2D75B0", elevation: -1000 },
  { color: "#225580", elevation: -2000 },
  { color: "#1D4052", elevation: -4000 },
  { color: "#1A3434", elevation: -8000 },
] as const;

/** Colour for an elevation in metres, interpolated along the ramp. */
export function noaaRampColor(metres: Node): Node {
  const rgb = (css: string) => screenColor(Number.parseInt(css.slice(1), 16));
  // Start at the deepest stop and blend upwards one segment at a time; each
  // blend only moves while the elevation is inside its segment.
  let color: Node = rgb(NOAA_RAMP[NOAA_RAMP.length - 1].color);
  for (let i = NOAA_RAMP.length - 2; i >= 0; i--) {
    const low = NOAA_RAMP[i + 1].elevation;
    const high = NOAA_RAMP[i].elevation;
    color = mix(
      color,
      rgb(NOAA_RAMP[i].color),
      clamp(
        float(metres)
          .sub(low)
          .div(high - low),
        0,
        1,
      ),
    );
  }
  return color;
}
