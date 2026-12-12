import type { StorageBufferAttribute, WebGPURenderer } from "three/webgpu";

export interface StagingStats {
  maps: number;
  bytes: number;
  allocated: number;
  reused: number;
  residentBytes: number;
  elapsedMs: number;
}

// Three r186 exposes single-attribute readbacks. The WebGPU backend already
// owns COPY_SRC buffers. Only the adapter below needs their native handles.
type Backend = {
  device?: GPUDevice;
  get?(attribute: StorageBufferAttribute): { buffer?: GPUBuffer };
};

/** Per-planet staging for small results. A busy buffer is never reused. */
export function createStaging() {
  let closed = false;
  const idle = new Map<GPUDevice, Map<number, GPUBuffer>>();
  const stats: StagingStats = {
    maps: 0,
    bytes: 0,
    allocated: 0,
    reused: 0,
    residentBytes: 0,
    elapsedMs: 0,
  };
  return {
    stats: () => ({ ...stats }),
    async read(
      renderer: WebGPURenderer,
      ...sources: StorageBufferAttribute[]
    ): Promise<ArrayBuffer> {
      if (closed) throw new Error("Disposed readback pool");
      const backend = renderer.backend as unknown as Backend;
      const device = backend.device;
      const buffers = sources.map((source) => backend.get?.(source)?.buffer);
      // Allow other backends to implement the public Three contract.
      if (!device || !buffers.every((buffer): buffer is GPUBuffer => !!buffer)) {
        const parts = await Promise.all(
          sources.map((source) => renderer.getArrayBufferAsync(source)),
        );
        if (parts.length === 1) return parts[0];
        const packed = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
        let offset = 0;
        for (const part of parts) {
          packed.set(new Uint8Array(part), offset);
          offset += part.byteLength;
        }
        return packed.buffer;
      }
      const size = sources.reduce((n, source) => n + source.array.byteLength, 0);
      let pool = idle.get(device);
      if (!pool) {
        pool = new Map();
        idle.set(device, pool);
      }
      let staging = pool.get(size);
      if (staging) {
        pool.delete(size);
        stats.reused++;
      } else {
        staging = device.createBuffer({
          label: "plate readback",
          size,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        stats.allocated++;
        stats.residentBytes += size;
      }
      const start = performance.now();
      let success = false;
      try {
        const encoder = device.createCommandEncoder();
        let offset = 0;
        for (const [index, buffer] of buffers.entries()) {
          const length = sources[index].array.byteLength;
          encoder.copyBufferToBuffer(buffer, 0, staging, offset, length);
          offset += length;
        }
        device.queue.submit([encoder.finish()]);
        stats.maps++;
        stats.bytes += size;
        await staging.mapAsync(GPUMapMode.READ);
        // CPU decisions can outlive this map, including an awaited rift survey.
        const data = staging.getMappedRange().slice(0);
        staging.unmap();
        success = true;
        return data;
      } finally {
        stats.elapsedMs += performance.now() - start;
        if (success && !closed && !pool.has(size)) pool.set(size, staging);
        else {
          staging.destroy();
          stats.residentBytes -= size;
        }
      }
    },
    dispose() {
      closed = true;
      for (const pool of idle.values())
        for (const [size, buffer] of pool) {
          buffer.destroy();
          stats.residentBytes -= size;
        }
      idle.clear();
    },
  };
}
