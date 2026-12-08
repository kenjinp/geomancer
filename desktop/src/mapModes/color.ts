/**
 * The plates view makes its colours up in linear light, and the screen
 * shows sRGB. These give such a colour as it is drawn, for the key.
 */
const encode = (linear: number) =>
  Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055))
    .toString(16)
    .padStart(2, "0");

/** Linear `[r, g, b]` in 0..1 as the `#rrggbb` the screen shows for it. */
export const linearToCss = (r: number, g: number, b: number) =>
  `#${encode(r)}${encode(g)}${encode(b)}`;

/**
 * The colour the plates view gives a plate on land, by plate number from 1.
 * The same hash as `plateColor` in `@geomancer/sim`'s `views/palettes.ts`.
 */
export function plateColor(plate: number): string {
  let h = (Math.imul(plate, 747796405) + 2891336453) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  const channel = (shift: number) => (((h >>> shift) & 255) / 255) * 0.7 + 0.25;
  return linearToCss(channel(0), channel(8), channel(16));
}
