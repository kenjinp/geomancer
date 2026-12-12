/** Share only in-flight reads. A resolved result belongs to its original caller. */
export function createReadbacks<T>() {
  let current: { device: object; planet: number; step: number; pending: Promise<T> } | undefined;
  let reads = 0,
    shared = 0,
    elapsedMs = 0;
  return {
    stats: () => ({ reads, shared, elapsedMs }),
    read(device: object, planet: number, step: number, load: () => Promise<T>) {
      if (
        current &&
        current.device === device &&
        current.planet === planet &&
        current.step === step
      ) {
        shared++;
        return current.pending;
      }
      const start = performance.now();
      reads++;
      const pending = load().finally(() => {
        elapsedMs += performance.now() - start;
        if (current?.pending === pending) current = undefined;
      });
      current = { device, planet, step, pending };
      return pending;
    },
  };
}
