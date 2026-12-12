import { DataUtils, Vector3 } from "three/webgpu";
import { describeTile, pickCell } from "./inspect";
import { createProbe } from "./systems/probe";
import { BOUNDARY_REACH_KM, createBoundaryLines } from "./systems/boundaryLines";
import { createColorNode, viewColor } from "./views/colorNode";
import { groundMetres, sampleCrust } from "./views/crustSampler";
import { PLANET_RADIUS_KM } from "./constants";
import { PLATE_SIM_VIEWS, type PlateSim } from "./types";
import type { createEngine } from "./engine";
import { createViewState } from "./views/state";

export function attachViews({
  core,
  world: physics,
  mantle,
  grade,
  clock,
  plates,
}: ReturnType<typeof createEngine>): PlateSim {
  const world = createViewState(physics);
  const lines = world.resources.own(createBoundaryLines(world));
  const probe = world.resources.own(createProbe(world));
  const boundaries = { stale: true, planet: -1, epoch: -1 };
  type Color = ReturnType<typeof createColorNode>;
  let globe: Color | undefined;
  let map: Color | undefined;
  let windowView: Color | undefined;

  return {
    ...core,
    get colorNode() {
      return (globe ??= createColorNode(world, mantle, lines, grade));
    },
    get mapColorNode() {
      return (map ??= createColorNode(world, mantle, lines, grade, "mercator"));
    },
    get windowColorNode() {
      return (windowView ??= createColorNode(world, mantle, lines, grade, "window"));
    },
    colorAt: (direction, ground) => viewColor(world, mantle, lines, grade, direction, ground),
    setHighlight(category) {
      world.uniforms.highlight.value = category ?? 0;
      world.uniforms.highlighting.value = category === null ? 0 : 1;
    },

    setWindow(center, up, widthKm) {
      const { windowCenter, windowRight, windowUp, windowTan } = world.uniforms;
      const c = new Vector3(...center).normalize();
      // East is up-cross-centre for a viewer outside the planet; then true up.
      const right = new Vector3(...up).cross(c).normalize();
      windowCenter.value.copy(c);
      windowRight.value.copy(right);
      windowUp.value.copy(c.clone().cross(right).normalize());
      windowTan.value = Math.tan(widthKm / 2 / PLANET_RADIUS_KM);
    },
    cellAngle: world.cellAngle,
    sampleCrust: (direction) => sampleCrust(world, direction),
    groundMetres: (direction) => groundMetres(world, direction),
    groundRevision: () => ({ planet: clock.planet, step: clock.steps }),
    setView(name) {
      world.uniforms.view.value = PLATE_SIM_VIEWS.indexOf(name);
    },
    setClimate(fields) {
      world.uniforms.climateKnown.value = fields ? 1 : 0;
      if (!fields) return;
      const half = DataUtils.toHalfFloat;
      const data = world.climate.image.data as Uint16Array;
      const winds = world.winds.image.data as Uint16Array;
      const aloft = world.windsAloft.image.data as Uint16Array;
      const moisture = world.moisture.image.data as Uint16Array;
      const ocean = world.ocean.image.data as Uint16Array;
      for (let cell = 0; cell < fields.temperature.length; cell++) {
        data[cell * 4] = half(fields.temperature[cell]);
        data[cell * 4 + 1] = half(fields.insolation[cell]);
        data[cell * 4 + 2] = half(fields.seaIce[cell]);
        winds[cell * 4] = half(fields.pressure[cell] - 1013);
        winds[cell * 4 + 1] = half(fields.low.east[cell]);
        winds[cell * 4 + 2] = half(fields.low.north[cell]);
        winds[cell * 4 + 3] = half(fields.water[cell]);
        moisture[cell * 4] = half(fields.rain[cell]);
        moisture[cell * 4 + 1] = half(fields.evaporation[cell]);
        moisture[cell * 4 + 2] = half(fields.humidity[cell]);
        moisture[cell * 4 + 3] = half(fields.cloud[cell]);
        ocean[cell * 4] = half(fields.current.east[cell]);
        ocean[cell * 4 + 1] = half(fields.current.north[cell]);
        ocean[cell * 4 + 2] = half(fields.sea[cell]);
        ocean[cell * 4 + 3] = half(fields.upwelling[cell] * 86400);
        aloft[cell * 4] = half(fields.mid.east[cell]);
        aloft[cell * 4 + 1] = half(fields.mid.north[cell]);
        aloft[cell * 4 + 2] = half(fields.high.east[cell]);
        aloft[cell * 4 + 3] = half(fields.high.north[cell]);
      }
      world.climate.needsUpdate = true;
      world.winds.needsUpdate = true;
      world.windsAloft.needsUpdate = true;
      world.moisture.needsUpdate = true;
      world.ocean.needsUpdate = true;
    },
    setClimateYear(year) {
      const half = DataUtils.toHalfFloat;
      const fill = (
        picture: { image: { data: unknown }; needsUpdate: boolean },
        fields: Float32Array[],
      ) => {
        const data = picture.image.data as Uint16Array;
        fields.forEach((field, channel) => {
          for (let cell = 0; cell < field.length; cell++)
            data[cell * 4 + channel] = half(field[cell]);
        });
        picture.needsUpdate = true;
      };
      fill(world.yearHeat, [year.coldest, year.warmest, year.mean, year.fourth]);
      fill(world.yearRain, [year.rain, year.driest, year.summerShare]);
      fill(world.yearSeasons, [
        year.summerDriest,
        year.summerWettest,
        year.winterDriest,
        year.winterWettest,
      ]);
    },
    setFlowTime(seconds) {
      world.uniforms.flowTime.value = seconds;
    },
    setRivers(on) {
      world.uniforms.rivers.value = on ? 1 : 0;
    },
    setHillshade(on) {
      world.uniforms.hillshade.value = on ? 1 : 0;
    },
    setBoundaries(on, halfWidthKm) {
      if (on && world.uniforms.boundaries.value === 0) boundaries.stale = true;
      world.uniforms.boundaries.value = on ? 1 : 0;
      if (halfWidthKm !== undefined) {
        // No wider than the lines are known out to, teeth and all.
        world.uniforms.boundaryWidth.value = Math.min(halfWidthKm, BOUNDARY_REACH_KM / 6.5);
      }
    },
    traceBoundaries(renderer) {
      const epoch = Math.floor(clock.steps / 8);
      if (world.uniforms.boundaries.value === 0) return;
      if (!boundaries.stale && boundaries.planet === clock.planet && boundaries.epoch === epoch)
        return;
      boundaries.planet = clock.planet;
      boundaries.epoch = epoch;
      boundaries.stale = false;
      // Rendering must never refresh the physics fault buffer.
      world.resources.bind(renderer);
      lines.run(renderer);
    },
    setJitter(on) {
      world.uniforms.jitter.value = on ? 1 : 0;
    },

    pick: (direction) => pickCell(world, direction, world.uniforms.jitter.value > 0.5),
    setHover(cell) {
      world.uniforms.hoverSlot.value = cell ? cell.slot : -1;
    },
    async inspect(renderer, cell) {
      world.resources.bind(renderer);
      const generation = clock.planet;
      const data = await probe.read(renderer, cell.slot);
      if (generation !== clock.planet) throw new Error("Planet changed during inspection");
      return describeTile(world, plates, cell, data);
    },
  };
}
