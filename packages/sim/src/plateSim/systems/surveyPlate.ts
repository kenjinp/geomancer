import { hexCenter } from "@geomancer/hex/tsl";
import {
  Fn,
  If,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cross,
  dot,
  float,
  floor,
  instanceIndex,
  int,
  normalize,
  storage,
  uint,
  uniform,
  vec3,
} from "three/tsl";
import { Vector3, type WebGPURenderer } from "three/webgpu";
import { PLATE_SIM_MAX_HOTSPOTS } from "../constants";
import { isContinent, restPosition } from "../crust";
import type { CellPass, World } from "../world";

type Vec3 = [number, number, number];

/** Ways the planes face: half a turn about the plate's middle, in equal steps. */
const SURVEY_TURNS = 24;
/**
 * How far to one side of the middle each is tried, as the sine of the
 * angle: through the middle, and a quarter, a half and three quarters of
 * the way to a hemisphere's edge on either side.
 */
const SURVEY_OFFSETS = [0, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75];
/** Planes tried per survey. */
export const SURVEY_CUTS = SURVEY_TURNS * SURVEY_OFFSETS.length;
/** Positions are summed as whole numbers of this many to the unit. */
const SCALE = 256;
/** Numbers kept for the whole plate, then one per hotspot, then five per cut. */
const WHOLE = 5;
const PER_CUT = 5;
const SIZE = WHOLE + PLATE_SIM_MAX_HOTSPOTS + SURVEY_CUTS * PER_CUT;

/** What a survey finds out about one plate, all in the plate's rest frame. */
export type PlateSurvey = {
  cells: number;
  continentCells: number;
  middle: Vec3;
  /** For each hotspot: whether continent of this plate lies within reach of it. */
  underContinent: boolean[];
  cuts: {
    normal: Vec3;
    /** How far the plane lies from the planet's centre, towards `normal`. */
    offset: number;
    /** Cells, and cells of continent, on the far side of the plane. */
    far: number;
    farContinent: number;
    /** The middle of each side. */
    anchors: [Vec3, Vec3];
  }[];
};

const normalised = (v: number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const crossed = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * Survey a plate before it rifts: where its middle is, how much of it is
 * continent, which hotspots sit under its continents, and, for each of a
 * set of planes through its middle and to either side of it, what lies
 * on either side.
 *
 * The cells are added up on the GPU, in two passes, and only the totals
 * (under two hundred numbers) come back:
 *
 * 1. `whole`: count the plate's cells and its continent, add up their rest
 *    positions, and mark each hotspot that has continent of the plate
 *    within `reach` of it.
 * 2. `sides`: with the middle now known, for each plane count the cells and
 *    the continent on its far side and add up their positions.
 *
 * Positions are added as whole numbers, negative ones wrapping round, which
 * comes out right when the total is read as a signed number.
 */
export function createSurveyPlate(world: CellPass & Pick<World, "hotspots">, reach: number) {
  const rest = world.rest.write[0];
  const crust = world.crust.write[0];
  const attribute = world.resources.buffer("surveyPlate", new Uint32Array(SIZE), 1);
  const totals = storage(attribute, "uint", SIZE).toAtomic();
  const plate = uniform(0);
  const sway = uniform(new Vector3(0, 0, 1));
  const add = (at: number, amount: unknown) =>
    atomicAdd(totals.element(uint(at)), uint(amount as never));
  const whole = (amount: unknown) =>
    uint(
      int(
        floor(
          float(amount as never)
            .mul(SCALE)
            .add(0.5),
        ),
      ),
    );
  const signed = (at: number) => float(int(atomicLoad(totals.element(uint(at)))));

  const clear = Fn(() => {
    atomicStore(totals.element(instanceIndex), uint(0));
  })()
    .compute(SIZE)
    .setName(`plateSimSurveyClear${world.level}`);

  const wholePass = world
    .forEachCell((slot, cell) => {
      const parcel = rest.element(slot).toVar();
      If(parcel.w.equal(plate), () => {
        const position = restPosition(parcel).toVar();
        const continent = isContinent(crust.element(slot)).toVar();
        add(0, 1);
        add(2, whole(position.x));
        add(3, whole(position.y));
        add(4, whole(position.z));
        If(continent, () => {
          add(1, 1);
          const center = hexCenter(cell, int(world.level)).toVar();
          for (let h = 0; h < PLATE_SIM_MAX_HOTSPOTS; h++) {
            const hotspot = world.hotspots.node.element(int(h));
            If(hotspot.w.greaterThan(0.5).and(dot(hotspot.xyz, center).greaterThan(reach)), () => {
              atomicStore(totals.element(uint(WHOLE + h)), uint(1));
            });
          }
        });
      });
    })
    .setName(`plateSimSurveyWhole${world.level}`);

  const sidesPass = world
    .forEachCell((slot) => {
      const parcel = rest.element(slot).toVar();
      If(parcel.w.equal(plate), () => {
        const position = restPosition(parcel).toVar();
        const continent = isContinent(crust.element(slot)).toVar();
        const middle = normalize(vec3(signed(2), signed(3), signed(4))).toVar();
        const across = normalize(cross(middle, sway)).toVar();
        const along = cross(middle, across).toVar();
        for (let c = 0; c < SURVEY_CUTS; c++) {
          const angle = (Math.floor(c / SURVEY_OFFSETS.length) / SURVEY_TURNS) * Math.PI;
          const offset = SURVEY_OFFSETS[c % SURVEY_OFFSETS.length];
          const normal = across.mul(Math.cos(angle)).add(along.mul(Math.sin(angle)));
          const at = WHOLE + PLATE_SIM_MAX_HOTSPOTS + c * PER_CUT;
          If(dot(position, normal).greaterThan(offset), () => {
            add(at, 1);
            If(continent, () => {
              add(at + 1, 1);
            });
            add(at + 2, whole(position.x));
            add(at + 3, whole(position.y));
            add(at + 4, whole(position.z));
          });
        }
      });
    })
    .setName(`plateSimSurveySides${world.level}`);

  const sequence = [clear, wholePass, sidesPass];
  return {
    /** Survey plate number `number` (from 1). `random` picks which way the first plane faces. */
    run: async (renderer: WebGPURenderer, number: number, random: Vec3): Promise<PlateSurvey> => {
      plate.value = number;
      sway.value.set(random[0], random[1], random[2]);
      renderer.compute(sequence);
      const read = new Int32Array(await world.resources.staging.read(renderer, attribute));
      const sum: Vec3 = [read[2], read[3], read[4]];
      const middle = normalised(sum);
      const across = normalised(crossed(middle, random));
      const along = crossed(middle, across);
      const cuts = Array.from({ length: SURVEY_CUTS }, (_, c) => {
        const angle = (Math.floor(c / SURVEY_OFFSETS.length) / SURVEY_TURNS) * Math.PI;
        const at = WHOLE + PLATE_SIM_MAX_HOTSPOTS + c * PER_CUT;
        const farSum: Vec3 = [read[at + 2], read[at + 3], read[at + 4]];
        return {
          normal: [0, 1, 2].map(
            (k) => across[k] * Math.cos(angle) + along[k] * Math.sin(angle),
          ) as Vec3,
          offset: SURVEY_OFFSETS[c % SURVEY_OFFSETS.length],
          far: read[at],
          farContinent: read[at + 1],
          anchors: [
            normalised([sum[0] - farSum[0], sum[1] - farSum[1], sum[2] - farSum[2]]),
            normalised(farSum),
          ] as [Vec3, Vec3],
        };
      });
      return {
        cells: read[0],
        continentCells: read[1],
        middle,
        underContinent: Array.from(
          { length: PLATE_SIM_MAX_HOTSPOTS },
          (_, h) => read[WHOLE + h] > 0,
        ),
        cuts,
      };
    },
    dispose: () => {
      for (const pass of [clear, wholePass, sidesPass]) pass.dispose();
    },
  };
}

export type SurveyPlate = ReturnType<typeof createSurveyPlate>;
