import { createStaging } from "./staging";
import { StorageBufferAttribute, type WebGPURenderer, type DataTexture } from "three/webgpu";

/** Attribute payloads and texture data, excluding driver overhead and CPU mirrors. */
export function createResources() {
  const bytes = new Map<string, number>();
  const attributes = new Set<StorageBufferAttribute>();
  const renderers = new Set<WebGPURenderer>();
  const owned = new Set<{ dispose(): void }>();
  function own<T extends { dispose(): void }>(resource: T): T {
    owned.add(resource);
    return resource;
  }
  function record(group: string, size: number) {
    bytes.set(group, (bytes.get(group) ?? 0) + size);
  }
  return {
    own,
    bind: (renderer: WebGPURenderer) => {
      renderers.add(renderer);
    },
    staging: own(createStaging()),
    buffer(group: string, data: Float32Array | Uint32Array | Int32Array, size: number) {
      record(group, data.byteLength);
      const attribute = new StorageBufferAttribute(data, size);
      attributes.add(attribute);
      return attribute;
    },
    texture(texture: DataTexture) {
      record("climate", texture.image.data?.byteLength ?? 0);
      own(texture);
    },
    usage: () => Object.fromEntries(bytes),
    dispose() {
      for (const item of [...owned].reverse()) item.dispose();
      owned.clear();
      // Three r186 disposes compute bind groups but leaves their storage
      // attributes alive. Use the same deletion path Three uses for geometry
      // so the buffer and renderer.info accounting are both released.
      for (const renderer of renderers) {
        const cache = (
          renderer as unknown as {
            _attributes?: { delete(attribute: StorageBufferAttribute): unknown };
          }
        )._attributes;
        if (cache) for (const attribute of attributes) cache.delete(attribute);
      }
      attributes.clear();
      renderers.clear();
    },
  };
}
