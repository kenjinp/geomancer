import { describe, expect, it } from "vitest";

import { latLon, planetDirection } from "./planet";

describe("planetDirection", () => {
  it("puts the scene's up at the simulation's north pole", () => {
    expect(planetDirection({ x: 0, y: 5, z: 0 })).toEqual([0, -0, 1]);
  });

  it("is a rotation: lengths and handedness are kept", () => {
    const x = planetDirection({ x: 1, y: 0, z: 0 })!;
    const y = planetDirection({ x: 0, y: 1, z: 0 })!;
    const z = planetDirection({ x: 0, y: 0, z: 1 })!;
    const cross = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    cross.forEach((value, axis) => expect(value).toBeCloseTo(z[axis]));
  });

  it("normalises, and has no answer at the centre", () => {
    expect(Math.hypot(...planetDirection({ x: 3, y: 4, z: 12 })!)).toBeCloseTo(1);
    expect(planetDirection({ x: 0, y: 0, z: 0 })).toBeNull();
  });
});

describe("latLon", () => {
  it("reads the poles and the equator", () => {
    expect(latLon([0, 0, 1]).lat).toBeCloseTo(90);
    expect(latLon([0, 0, -1]).lat).toBeCloseTo(-90);
    expect(latLon([1, 0, 0])).toEqual({ lat: 0, lon: 0 });
    expect(latLon([0, 1, 0]).lon).toBeCloseTo(90);
    expect(latLon([0, -1, 0]).lon).toBeCloseTo(-90);
  });
});
