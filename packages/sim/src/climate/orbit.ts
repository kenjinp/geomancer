/** How a planet goes round its star: what sets the sunlight each place gets through the year. */
export type Orbit = {
  /** Sunlight at the planet's distance, in W per square metre facing the star. */
  solarConstant: number;
  /** Tilt of the axis, in radians. */
  obliquity: number;
  /** How far the orbit is from a circle: 0 is a circle. */
  eccentricity: number;
  /** Where on the orbit the planet is nearest its star, in radians on from the northern spring equinox. */
  perihelion: number;
  /** When in the year the northern spring equinox falls: 0 is the start of the first month. */
  equinox: number;
  /** Length of the year, in seconds. */
  yearSeconds: number;
};

/** The Earth's orbit as it is now. */
export const EARTH_ORBIT: Orbit = {
  solarConstant: 1361,
  obliquity: (23.44 * Math.PI) / 180,
  eccentricity: 0.0167,
  // Nearest the Sun on about the 3rd of January.
  perihelion: (283 * Math.PI) / 180,
  // The 20th of March.
  equinox: 79 / 365.25,
  yearSeconds: 365.25 * 86400,
};

/** Where the sun stands at a time of year (0 to 1): how far north it is overhead, and how much nearer than average. */
export function sunAt(orbit: Orbit, year: number) {
  const { eccentricity: e, perihelion } = orbit;
  const mean = 2 * Math.PI * (year - orbit.equinox);
  // The planet runs ahead of an even pace near its star and behind far from it.
  const longitude = mean + 2 * e * Math.sin(mean - perihelion);
  const declination = Math.asin(Math.sin(orbit.obliquity) * Math.sin(longitude));
  const nearness = ((1 + e * Math.cos(longitude - perihelion)) / (1 - e * e)) ** 2;
  return { declination, nearness };
}

/**
 * Sunlight on the top of the air over a day at a latitude, in W per square
 * metre of ground, and how high the sun stood while it shone (the cosine of
 * its angle from overhead, weighted by the light).
 */
export function daylight(orbit: Orbit, latitude: number, year: number) {
  const { declination, nearness } = sunAt(orbit, year);
  const s = Math.sin(latitude) * Math.sin(declination);
  const c = Math.cos(latitude) * Math.cos(declination);
  // Half the day's length, as an angle: none in polar night, all of it in polar day.
  const half = c <= 1e-12 ? (s > 0 ? Math.PI : 0) : Math.acos(Math.max(-1, Math.min(1, -s / c)));
  const light = half * s + c * Math.sin(half);
  if (light <= 1e-9) return { insolation: 0, height: 0 };
  const squared =
    half * s * s + 2 * s * c * Math.sin(half) + c * c * (half / 2 + Math.sin(2 * half) / 4);
  return {
    insolation: (orbit.solarConstant * nearness * light) / Math.PI,
    height: squared / light,
  };
}
