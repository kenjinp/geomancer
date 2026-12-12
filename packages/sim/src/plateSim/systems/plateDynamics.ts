import {
  Fn,
  If,
  Loop,
  atomicLoad,
  cos,
  cross,
  dot,
  float,
  instanceIndex,
  int,
  length,
  max,
  normalize,
  select,
  sin,
  storage,
  uint,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Plate } from "../types";
import type { World } from "../world";
import { SHORTEST_CONTACT, type ForceTuning } from "../plates/forces";
import { SHIFT_YEARS } from "../plates/mantle";
import { DRIVE_SCALE, type Mantle } from "./mantle";
import {
  CONTINENT_DRAG,
  COUNTER_AREA,
  COUNTER_CONTINENT,
  COUNTER_CRASHES,
  COUNTER_GRIP,
  COUNTER_PULL,
  COUNTER_PUSH,
  COUNTER_RESIST,
  COUNTER_TRENCH,
  COUNTERS_PER_PLATE,
  FORCE_SCALE,
  GRIP_GAIN,
  PLATE_SIM_MAX_PLATES,
  PLATE_SIM_MAX_RATE,
  PULL_GAIN,
  PUSH_SCALE,
  RESIST_GAIN,
} from "../constants";

const N = PLATE_SIM_MAX_PLATES;
const STRIDE = 6;
const CLOCK = N * STRIDE;
// Guard the displacement bound against f32 rounding in length and division.
const SAFE_ANGLE = 0.3 * (1 - 1e-6);

/**
 * Experimental continuous dynamics on a fixed set of plates. The benchmark
 * feeds these passes the same integer totals as the CPU reference. Discrete
 * changes of topology or of a random mantle target require a new initial state.
 *
 * Six vec4s per plate: rotation, spin/active, load/passed, flow/area,
 * target/continent, drive/hold. A final vec4 holds dt and the maximum speed.
 */
export function createPlateDynamics(world: World, mantle: Mantle, tuning: ForceTuning) {
  const { resources, cellKm } = world;
  const rows = new Float32Array((CLOCK + 1) * 4);
  const state = resources.buffer("dynamics", rows, 4);
  const plates = storage(state, "vec4", CLOCK + 1);
  const history = resources.buffer("dynamics", new Uint32Array(N * COUNTERS_PER_PLATE), 1);
  const previous = storage(history, "uint", N * COUNTERS_PER_PLATE);
  const steps = uniform(1);

  const integrate = Fn(() => {
    const row = int(instanceIndex).mul(STRIDE).toVar();
    const counter = int(instanceIndex).mul(COUNTERS_PER_PLATE).toVar();
    const since = (key: number) => {
      const at = counter.add(key);
      const now = atomicLoad(world.counters.totals.element(at)).toVar();
      // Difference modulo 2^32 before signed interpretation, as in takeCensus.
      const delta = int(now.sub(previous.element(at))).toVar();
      previous.element(at).assign(now);
      return float(delta).div(steps);
    };
    const force = (key: number) =>
      vec3(since(key), since(key + 1), since(key + 2)).div(FORCE_SCALE);
    const old = plates.element(row.add(1)).toVar();
    If(old.w.greaterThan(0), () => {
      const area = since(COUNTER_AREA).toVar();
      If(area.lessThan(1), () => {
        plates.element(row.add(1)).assign(vec4(0));
      }).Else(() => {
        const continent = since(COUNTER_CONTINENT).toVar();
        const trench = since(COUNTER_TRENCH).div(FORCE_SCALE).toVar();
        const crashes = since(COUNTER_CRASHES).toVar();
        const pull = force(COUNTER_PULL);
        const push = force(COUNTER_PUSH).div(PUSH_SCALE);
        const grip = force(COUNTER_GRIP);
        const resist = force(COUNTER_RESIST);

        const driveAt = int(instanceIndex).mul(4);
        const drive = (axis: number) => float(atomicLoad(mantle.drive.element(driveAt.add(axis))));
        const weight = drive(3).mul(DRIVE_SCALE).toVar();
        const under = vec3(drive(0), drive(1), drive(2)).div(max(weight, 1));
        const target = plates.element(row.add(4)).xyz.toVar();
        const desired = select(
          weight.greaterThan(0),
          target
            .mul(1 - tuning.mantleDrive)
            .add(under.mul(PLATE_SIM_MAX_RATE * tuning.mantleDrive)),
          target,
        );
        const flow = plates.element(row.add(3)).xyz.toVar();
        const years = plates.element(uint(CLOCK)).x.mul(steps);
        flow.addAssign(desired.sub(flow).mul(years.div(SHIFT_YEARS).min(1)));

        const slab = trench.mul(PULL_GAIN * tuning.slabPull).toVar();
        const hold = area
          .add(continent.mul(CONTINENT_DRAG - 1))
          .mul((cellKm * cellKm) / 1e6)
          .add(slab)
          .toVar();
        const speed = float(PLATE_SIM_MAX_RATE).div(hold).toVar();
        const driven = flow.add(pull.add(push).mul(speed.mul(PULL_GAIN * tuning.slabPull))).toVar();
        const front = crashes.mul(cellKm / 1000).toVar();
        const stiffness = front
          .mul(GRIP_GAIN * tuning.collisionGrip)
          .div(hold)
          .toVar();
        const load = select(
          crashes.greaterThan(0),
          driven.sub(old.xyz).div(PLATE_SIM_MAX_RATE).mul(hold).div(max(front, SHORTEST_CONTACT)),
          vec3(0),
        );
        const balanced = driven
          .add(resist.mul(speed.mul(RESIST_GAIN * tuning.collisionGrip)))
          .add(grip.mul(speed.mul(GRIP_GAIN * tuning.collisionGrip)))
          .add(old.xyz.mul(stiffness))
          .div(stiffness.add(1));
        plates.element(row.add(1)).assign(vec4(old.xyz.add(balanced.sub(old.xyz).mul(0.5)), 1));
        plates.element(row.add(2)).assign(vec4(load, float(1).sub(slab.div(hold))));
        plates.element(row.add(3)).assign(vec4(flow, area));
        plates.element(row.add(4)).assign(vec4(target, continent));
        plates.element(row.add(5)).assign(vec4(driven, hold));
      });
    });
  })()
    .compute(N)
    .setName("plateSimBalanceForces");

  // A single invocation reads all 48 rows after force integration. The
  // angular speed stays constant for the next block of motion dispatches.
  const limit = Fn(() => {
    const fastest = float(PLATE_SIM_MAX_RATE).toVar();
    Loop(N, ({ i }) => {
      const spin = plates.element(i.mul(STRIDE).add(1));
      fastest.assign(max(fastest, length(spin.xyz)));
    });
    plates
      .element(uint(CLOCK))
      .assign(vec4(float(SAFE_ANGLE * world.cellAngle).div(fastest), fastest, 0, 0));
  })()
    .compute(1)
    .setName("plateSimStableTimestep");

  const turn = Fn(() => {
    const row = int(instanceIndex).mul(STRIDE).toVar();
    const spin = plates.element(row.add(1)).xyz.toVar();
    const rate = length(spin).toVar();
    If(rate.greaterThanEqual(1e-12), () => {
      const half = rate
        .mul(plates.element(uint(CLOCK)).x)
        .mul(0.5)
        .toVar();
      const a = spin.mul(sin(half).div(rate)).toVar();
      const w = cos(half).toVar();
      const b = plates.element(row).toVar();
      const xyz = b.xyz.mul(w).add(a.mul(b.w)).add(cross(a, b.xyz));
      plates.element(row).assign(normalize(vec4(xyz, w.mul(b.w).sub(dot(a, b.xyz)))));
    });
  })()
    .compute(N)
    .setName("plateSimTurnPlates");

  return {
    state,
    integrate,
    limit,
    turn,
    steps,
    reset(initial: Plate[]) {
      rows.fill(0);
      for (const [i, plate] of initial.entries()) {
        if (!plate.active) continue;
        const at = i * STRIDE * 4;
        rows.set(plate.rotation, at);
        rows.set([...plate.spin, 1], at + 4);
        rows.set(plate.load, at + 8);
        rows.set(plate.flow, at + 12);
        rows.set(plate.flowTarget, at + 16);
      }
      state.needsUpdate = true;
      history.needsUpdate = true; // Its CPU mirror always holds zero.
    },
    dispose() {
      for (const pass of [integrate, limit, turn]) pass.dispose();
    },
  };
}

export function unpackDynamics(data: Float32Array) {
  return {
    dt: data[CLOCK * 4],
    fastest: data[CLOCK * 4 + 1],
    plate(index: number) {
      const offset = index * STRIDE * 4;
      return {
        rotation: data.slice(offset, offset + 4),
        spin: data.slice(offset + 4, offset + 7),
        active: data[offset + 7] === 1,
        load: data.slice(offset + 8, offset + 11),
        passed: data[offset + 11],
        flow: data.slice(offset + 12, offset + 15),
        area: data[offset + 15],
        continent: data[offset + 19],
        drive: data.slice(offset + 20, offset + 23),
        hold: data[offset + 23],
      };
    },
  };
}
