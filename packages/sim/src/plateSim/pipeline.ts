import { graph, task, type Task } from "@hello-terrain/work";

const FAULTS_EVERY = 4;
export const REORGANISE_EVERY = 12;

type Step<R> = { renderer: R; dt: number; index: number };
type Pass<R> = (step: Step<R>) => void | Promise<void>;

export interface PlatePasses<R> {
  motion: Pass<R>;
  faults: Pass<R>;
  flex: Pass<R>;
  grade: Pass<R>;
  move: Pass<R>;
  folds?: Pass<R>;
  age: Pass<R>;
  mantle: Pass<R>;
  reduce?: Pass<R>;
  commit: Pass<R>;
  reorganise: Pass<R>;
}

/** One graph per planet. Every pass mutates shared buffers, so even identical
 * inputs must execute in order. Discovery may retry the part before work(). */
export function createPipeline<R>(
  passes: PlatePasses<R>,
  stepYears: () => number,
  afterPass?: (name: keyof PlatePasses<R>) => void | Promise<void>,
) {
  const schedule = graph();
  const totals = new Map<string, { calls: number; elapsedMs: number }>();
  let current: Step<R>;
  let stopped = false;
  let busy = false;
  let failed = false;
  let index = 0;
  let remainder = 0;
  // Recover low bits lost when a frame contributes only a fraction of a step.
  let correction = 0;
  function addTime(span: number) {
    const adjusted = span - correction;
    const next = remainder + adjusted;
    correction = next - remainder - adjusted;
    remainder = next;
  }
  let failure: unknown;
  schedule.on("task:error", (event) => {
    failure = event.error;
  });

  function stage(
    name: keyof PlatePasses<R>,
    run: Pass<R>,
    after?: Task<void>,
    due?: (index: number) => boolean,
  ) {
    const node = task((get, work) => {
      if (after) get(after);
      return work(() => {
        if (stopped || (due && !due(current.index))) return;
        const start = performance.now();
        const finish = () => {
          const stats = totals.get(name) ?? { calls: 0, elapsedMs: 0 };
          stats.calls++;
          stats.elapsedMs += performance.now() - start;
          totals.set(name, stats);
          return afterPass?.(name);
        };
        const result = run(current);
        if (result) return result.then(finish);
        return finish();
      });
    })
      .displayName(name)
      .cache("none");
    schedule.add(node);
    return node;
  }

  const motion = stage("motion", passes.motion);
  const faults = stage("faults", passes.faults, motion, (index) => index % FAULTS_EVERY === 0);
  const flex = stage("flex", passes.flex, faults);
  const grade = stage("grade", passes.grade, flex);
  const move = stage("move", passes.move, grade);
  const folds = passes.folds ? stage("folds", passes.folds, move) : move;
  const age = stage("age", passes.age, folds);
  const mantle = stage("mantle", passes.mantle, age);
  const due = (index: number) => (index + 1) % REORGANISE_EVERY === 0;
  const counters = passes.reduce ? stage("reduce", passes.reduce, mantle, due) : mantle;
  const commit = stage("commit", passes.commit, counters);
  const checkpoint = stage("reorganise", passes.reorganise, commit, due);

  async function advance(renderer: R, amount: number, exactSteps: boolean) {
    if (busy || stopped || failed) throw new Error("Plate pipeline unavailable");
    if (!Number.isFinite(amount) || amount < 0 || (exactSteps && !Number.isSafeInteger(amount)))
      throw new RangeError("Invalid simulation interval");
    busy = true;
    if (!exactSteps) addTime(amount);
    try {
      for (let count = 0; !stopped; count++) {
        const dt = stepYears();
        if (!(dt > 0 && Number.isFinite(dt))) throw new RangeError("Invalid plate timestep");
        if (
          exactSteps ? count >= amount : remainder < dt && dt - remainder > 4 * Number.EPSILON * dt
        )
          break;
        current = { renderer, dt, index };
        const report = await schedule.run({ targets: [checkpoint] });
        if (report.status !== "ok") throw failure ?? new Error("Plate pipeline " + report.status);
        if (!exactSteps) addTime(-dt);
        index++;
      }
    } catch (error) {
      // A partially submitted GPU step cannot safely be retried.
      failed = true;
      throw error;
    } finally {
      busy = false;
      if (stopped) schedule.dispose();
    }
  }

  return {
    timings: () =>
      Object.fromEntries([...totals].map(([name, stats]) => [name, { ...stats }] as const)),
    advance: (renderer: R, myr: number) => advance(renderer, myr, false),
    runSteps: (renderer: R, count: number) => advance(renderer, count, true),
    dispose() {
      stopped = true;
      if (!busy) schedule.dispose();
    },
  };
}
