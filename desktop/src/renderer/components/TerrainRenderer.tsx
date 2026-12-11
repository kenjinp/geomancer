import { Terrain, TerrainProvider, useTerrain, type TerrainTask } from "@hello-terrain/react";
import {
  compileComputeTask,
  createCubeSphereTopology,
  leafGpuBufferTask,
  quadtreeUpdate,
  type ElevationCallback,
  type UpdateParams,
} from "@hello-terrain/three";
import { param, task } from "@hello-terrain/work";
import type { PlateSim } from "@geomancer/sim/plateSim";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type PropsWithChildren } from "react";
import {
  Fn,
  cross,
  dot,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  uniform,
  varying,
  vec3,
} from "three/tsl";
import { Vector3 } from "three/webgpu";
import type { Node, WebGPURenderer } from "three/webgpu";
import { useStore } from "zustand";

import { planetDirection } from "@/lib/coordinate-systems/planet";
import store, { MapLayer } from "@/state/Context";

import { usePlateSim } from "../hooks/usePlateSim";
import {
  applyHexOverlay,
  createHexOverlayUniforms,
  type HexOverlayUniforms,
} from "../terrain/nodes/hexOverlay";

interface TerrainRendererProps {
  radius: number;
}

// The quadtree: tiles are split until one's bounding sphere is
// `TILE_PIXELS` in radius on screen, down to `MAX_LEVEL` (where a tile is
// some 40 m across, for standing on the ground). Tiles on the far side are
// split too (nothing culls them), so `MAX_NODES` must hold the whole
// sphere: when it runs out, whole faces are left unsplit.
const MAX_LEVEL = 18;
const MAX_NODES = 4096;
const INNER_TILE_SEGMENTS = 13;
const TILE_PIXELS = 160;

// The ground is the simulation's, which moves: hello-terrain works a tile's
// heights out when the tiles change, so this task does it again each time
// `groundAge` is set. (The heights it hands back for standing on are still
// only read when the tiles change: `triggerSnapshotReadback` skips the rest.)
const GROUND_KEEPS_SECONDS = 0.1;
const groundAge = param(0).displayName("groundAge");
const raiseGroundTask = task<{ renderer: WebGPURenderer }>((get, work, { resources }) => {
  get(groundAge);
  const { execute } = get(compileComputeTask);
  const leaves = get(leafGpuBufferTask);
  return work(() => {
    if (resources?.renderer) execute(resources.renderer, leaves.count);
  });
})
  .displayName("raiseGroundTask")
  .lane("gpu");
const GROUND_TASKS = [raiseGroundTask] as unknown as readonly TerrainTask[];

/** Direction from the planet centre toward the sun. */
const SUN_DIRECTION = new Vector3(1, 0.35, 0.6).normalize();

/** Scene +Y is the simulation's +Z (see `planetDirection`). */
const toSimulation = (vector: Node) => vec3(vector.x, vector.z.negate(), vector.y);

/**
 * The planet's surface: the simulation's current view, lit by the sun when
 * asked, under the hex grid overlay.
 */
function PlanetMaterial({
  positionNode,
  sim,
  hex,
  sunlit,
  relief,
}: {
  positionNode: Node;
  sim: PlateSim;
  hex: HexOverlayUniforms;
  sunlit: Node;
  relief: Node;
}) {
  const color = useMemo(() => {
    // Worked out per vertex: normalising 6.37e6 m positions per fragment
    // would shimmer with float32 rounding.
    const surface = varying(normalize(positionWorld));
    return Fn(() => {
      const light = max(dot(normalize(surface), vec3(SUN_DIRECTION)), 0)
        .mul(1.15)
        .add(0.04);
      const direction = normalize(toSimulation(surface)).toVar();
      // From near the ground the shape of the land is told by its shading:
      // lit as a relief map is, from the north-west and half way up the
      // sky wherever one stands, so that no place is in the dark.
      const up = normalize(surface).toVar();
      const east = normalize(cross(vec3(0, 1, 0), up)).toVar();
      const north = cross(up, east);
      const lamp = normalize(up.add(north.sub(east).mul(Math.SQRT1_2)));
      const level = dot(up, lamp);
      const shade = max(dot(normalize(normalWorld), lamp), 0).div(level);
      const color = sim
        .colorAt(direction)
        .mul(mix(1, light, sunlit))
        .mul(mix(1, shade.mul(0.75).add(0.25), relief));
      return applyHexOverlay(color, direction, hex);
    })();
  }, [sim, hex, sunlit, relief]);

  return <meshBasicNodeMaterial positionNode={positionNode} colorNode={color} />;
}

export function TerrainRenderer({ radius, children }: PropsWithChildren<TerrainRendererProps>) {
  const mapMode = useStore(store, (state) => state.mapMode);
  const mapLayers = useStore(store, (state) => state.mapLayers);
  const hexLevel = useStore(store, (state) => state.hexLevel);

  const { sim, pointAt, click } = usePlateSim();
  const topology = useMemo(() => createCubeSphereTopology({ radius, invert: false }), [radius]);
  // The ground stands as high as the simulation says, in metres.
  const elevation = useMemo<ElevationCallback>(
    () =>
      ({ worldPosition }) =>
        sim.groundMetres(normalize(toSimulation(worldPosition))),
    [sim],
  );
  const terrain = useTerrain({
    topology,
    radius,
    elevation,
    elevationScale: 1,
    tasks: GROUND_TASKS,
    maxLevel: MAX_LEVEL,
    maxNodes: MAX_NODES,
    innerTileSegments: INNER_TILE_SEGMENTS,
  });

  // Split tiles by their size on screen.
  const size = useThree((state) => state.size);
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    const fov = "fov" in camera ? (camera.fov * Math.PI) / 180 : Math.PI / 3;
    const projectionFactor = size.height / (2 * Math.tan(fov / 2));
    terrain.graph.set(quadtreeUpdate, (prev: UpdateParams) => ({
      ...prev,
      mode: "screen" as const,
      projectionFactor,
      targetPixels: TILE_PIXELS,
    }));
  }, [terrain.graph, size.height, camera]);

  const groundLast = useRef(0);
  useFrame(() => {
    const now = performance.now() / 1000;
    if (now - groundLast.current < GROUND_KEEPS_SECONDS) return;
    groundLast.current = now;
    terrain.graph.set(groundAge, now);
  });

  const hex = useMemo(() => createHexOverlayUniforms(), []);
  const sunlit = useMemo(() => uniform(0), []);
  const relief = useMemo(() => uniform(0), []);
  const cameraMode = useStore(store, (state) => state.cameraMode);
  useEffect(() => {
    relief.value = cameraMode === "orbit" ? 0 : 1;
  }, [relief, cameraMode]);

  useEffect(() => {
    hex.level.value = hexLevel;
    hex.gridOpacity.value = mapLayers.includes(MapLayer.HEXGRID) ? 1 : 0;
    hex.cellColorOpacity.value = mapMode === "hexCells" ? 1 : 0;
    sunlit.value = mapLayers.includes(MapLayer.REALISTIC_LIGHTING) ? 1 : 0;
  }, [hex, sunlit, hexLevel, mapLayers, mapMode]);

  return (
    <TerrainProvider value={terrain}>
      <Terrain
        terrain={terrain}
        frustumCulled={false}
        onPointerMove={(event: ThreeEvent<PointerEvent>) => pointAt(planetDirection(event.point))}
        onPointerLeave={() => pointAt(null)}
        // Clicking the map picks the same thing as clicking its line in the
        // key. R3F only reports a click when the pointer has not been dragged,
        // so orbiting the camera does not select anything.
        onClick={(event: ThreeEvent<MouseEvent>) => {
          pointAt(planetDirection(event.point));
          click();
        }}
      >
        {({ positionNode }) => (
          <PlanetMaterial
            positionNode={positionNode}
            sim={sim}
            hex={hex}
            sunlit={sunlit}
            relief={relief}
          />
        )}
      </Terrain>
      {children}
    </TerrainProvider>
  );
}
