import { afterEach, expect, test, vi } from "vitest";
import type { PlateSim, TileInfo } from "@geomancer/sim/plateSim";
import type { WebGPURenderer } from "three/webgpu";
import store from "../../state/Context";
import { inspectionController, type Target } from "./inspection";

afterEach(() => store.setState(store.getInitialState(), true));

function fixture() {
  const inspect = vi.fn(async () => ({ plate: 7 }) as TileInfo);
  const target: Target = {
    cell: { slot: 1 } as Target["cell"],
    direction: [1, 0, 0],
    clicked: true,
  };
  const picked: { current: Target | null } = { current: null };
  const read = inspectionController(
    { inspect } as unknown as PlateSim,
    {} as WebGPURenderer,
    { current: target },
    picked,
    new AbortController().signal,
  );
  return { read, inspect, picked, target };
}
test.each(["fly", "walk"] as const)(
  "%s suppresses hover, click and pinned GPU reads",
  async (cameraMode) => {
    const { read, inspect, picked, target } = fixture();
    picked.current = target;
    store.setState({ cameraMode });
    await read(500);
    expect(inspect).not.toHaveBeenCalled();
    expect(picked.current).toBe(target);
    store.setState({ cameraMode: "orbit" });
    await read(600);
    expect(inspect).toHaveBeenCalledTimes(1);
  },
);
test("a tile readback arriving after leaving orbit cannot change the selection or key", async () => {
  const { read, picked } = fixture();
  store.setState({ mapMode: "plates" });
  const pending = read(500);
  store.setState({ cameraMode: "fly" });
  await pending;
  expect(picked.current).toBeNull();
  expect(store.getState()).toMatchObject({ hover: null, selected: null, selectedCategory: null });
});
