/** A unit direction from the planet's centre, in the simulation's frame: +Z is north. */
export type Direction = [number, number, number];

const RAD2DEG = 180 / Math.PI;

/**
 * The simulation's direction for a point given relative to the planet's
 * centre in scene coordinates.
 *
 * The scene has +Y up, the simulation and `@geomancer/hex` have +Z north, so
 * this is a quarter turn about X. `planetDirectionNode` in the terrain
 * material does the same on the GPU. Returns `null` for the centre itself.
 */
export function planetDirection(point: { x: number; y: number; z: number }): Direction | null {
  const distance = Math.hypot(point.x, point.y, point.z);
  if (distance === 0) return null;
  return [point.x / distance, -point.z / distance, point.y / distance];
}

/** Latitude and longitude of a direction, in degrees: longitude 0 along +X, east positive. */
export function latLon([x, y, z]: Direction): { lat: number; lon: number } {
  return {
    lat: Math.asin(Math.max(-1, Math.min(1, z))) * RAD2DEG,
    lon: Math.atan2(y, x) * RAD2DEG,
  };
}
