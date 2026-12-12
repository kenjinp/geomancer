import assert from "node:assert/strict";
import type { StorageBufferAttribute, WebGPURenderer } from "three/webgpu";
import { afterEach, test, vi } from "vitest";
import { createStaging } from "../src/plateSim/staging";

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  vi.stubGlobal("GPUBufferUsage", { MAP_READ: 1, COPY_DST: 8 });
  vi.stubGlobal("GPUMapMode", { READ: 1 });
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const destroy = vi.fn();
  const device = {
    createBuffer({ size }: { size: number }) {
      return {
        data: new Uint8Array(size),
        mapAsync: () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
        unmap() {
          this.data.fill(0);
        },
        getMappedRange() {
          return this.data.buffer;
        },
        destroy,
      };
    },
    createCommandEncoder: () => ({
      copyBufferToBuffer(
        source: Uint8Array,
        _start: number,
        target: { data: Uint8Array },
        offset: number,
      ) {
        target.data.set(source, offset);
      },
      finish: vi.fn(),
    }),
    queue: { submit: vi.fn() },
  };
  const renderer = {
    backend: {
      device,
      get: (source: StorageBufferAttribute) => ({ buffer: new Uint8Array(source.array.buffer) }),
    },
  } as unknown as WebGPURenderer;
  const source = (...values: number[]) =>
    ({ array: new Uint32Array(values) }) as StorageBufferAttribute;
  return {
    renderer,
    pending,
    destroy,
    source,
    staging: createStaging(),
    submit: device.queue.submit,
  };
}

test("checkpoint reads pack attributes in order, reuse an idle buffer and retain independent CPU copies", async () => {
  const { staging, renderer, source, submit, pending, destroy } = fixture();
  const read = staging.read(renderer, source(5, 4), source(9));
  assert.equal(submit.mock.calls.length, 1);
  pending[0].resolve();
  const result = await read;
  const next = staging.read(renderer, source(1, 2, 3));
  pending[1].resolve();
  assert.deepEqual([...new Uint32Array(await next)], [1, 2, 3]);
  assert.deepEqual([...new Uint32Array(result)], [5, 4, 9]);
  assert.equal(staging.stats().reused, 1);
  assert.equal(staging.stats().bytes, 24);
  staging.dispose();
  assert.equal(destroy.mock.calls.length, 1);
});

test("overlapping requests cannot reuse a busy map, even when a planet retires", async () => {
  const { staging, renderer, source, pending, destroy } = fixture();
  const first = staging.read(renderer, source(1));
  const second = staging.read(renderer, source(2));
  assert.equal(staging.stats().allocated, 2);
  pending[1].resolve();
  assert.equal(new Uint32Array(await second)[0], 2);
  staging.dispose();
  assert.equal(staging.stats().residentBytes, 4);
  pending[0].resolve();
  assert.equal(new Uint32Array(await first)[0], 1);
  assert.equal(staging.stats().residentBytes, 0);
  assert.equal(destroy.mock.calls.length, 2);
  await assert.rejects(staging.read(renderer, source(3)), /Disposed/);
});

test("failed maps are discarded", async () => {
  const { staging, renderer, source, pending, destroy } = fixture();
  const read = staging.read(renderer, source(1));
  pending[0].reject(new Error("device lost"));
  await assert.rejects(read, /device lost/);
  assert.equal(destroy.mock.calls.length, 1);
  assert.equal(staging.stats().residentBytes, 0);
  staging.dispose();
});

test("a renderer without native handles still returns one packed result", async () => {
  const staging = createStaging();
  const renderer = {
    backend: {},
    getArrayBufferAsync: async (source: StorageBufferAttribute) => source.array.buffer,
  } as unknown as WebGPURenderer;
  const inputs = [[2, 4], [8]].map(
    (values) => ({ array: new Uint32Array(values) }) as StorageBufferAttribute,
  );
  const bytes = await staging.read(renderer, ...inputs);
  assert.deepEqual([...new Uint32Array(bytes)], [2, 4, 8]);
  assert.equal(staging.stats().allocated, 0);
  staging.dispose();
});
