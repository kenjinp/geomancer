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
  length,
  select,
  float,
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

import { terrainDrawn } from "../startup";
import { usePlateSim } from "../hooks/usePlateSim";
import { tileLod, tileSettings } from "../terrain/tiles";
import {
  applyHexOverlay,
  createHexOverlayUniforms,
  type HexOverlayUniforms,
} from "../terrain/nodes/hexOverlay";

interface TerrainRendererProps {
  radius: number;
}

// In orbit, update the GPU surface without downloading heights. Near the
// ground, the regular quadtree pipeline also refreshes the camera's query.
const GROUND_KEEPS_SECONDS = 0.1;
const groundAge = param(0).displayName("groundAge");
const raiseGroundTask = task<{ renderer: WebGPURenderer }>((get, work, { resources }) => {
  if (!get(groundAge)) return work(() => {});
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
  radius,
  sim,
  hex,
  sunlit,
  relief,
}: {
  positionNode: Node;
  radius: number;
  sim: PlateSim;
  hex: HexOverlayUniforms;
  sunlit: Node;
  relief: Node;
}) {
  const color = useMemo(() => {
    // Worked out per vertex: normalising 6.37e6 m positions per fragment
    // would shimmer with float32 rounding.
    const surface = varying(normalize(positionWorld));
    // Subtract before interpolation: chord sag between distant vertices
    // would otherwise submerge coasts. Ignore float32 roundoff at Earth
    // radius (0.5 m per ULP, plus direction normalization) and skirts.
    const rise = length(positionWorld).sub(radius);
    const metres = varying(select(rise.greaterThan(1.5), rise, float(0)));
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
        .colorAt(direction, { metres, enabled: relief.greaterThan(0.5) })
        .mul(mix(1, light, sunlit))
        .mul(
          mix(
            1,
            shade.mul(0.75).add(0.25),
            relief.mul(select(metres.greaterThan(0), float(1), float(0))),
          ),
        );
      return applyHexOverlay(color, direction, hex);
    })();
  }, [sim, hex, sunlit, relief, radius]);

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
    ...tileSettings,
  });

  const ground = useStore(store, (state) => state.cameraMode !== "orbit");
  useEffect(() => {
    if (ground) pointAt(null);
  }, [ground, pointAt]);
  // Split tiles by their size on screen.
  const size = useThree((state) => state.size);
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    const fov = "fov" in camera ? (camera.fov * Math.PI) / 180 : Math.PI / 3;
    if (ground) terrain.graph.set(groundAge, 0);
    terrain.graph.set(quadtreeUpdate, (prev: UpdateParams) => ({
      ...prev,
      ...tileLod(size.height, fov, ground),
    }));
  }, [terrain.graph, size.height, camera, ground]);

  const groundLast = useRef(0);
  const lastRevision = useRef<ReturnType<PlateSim["groundRevision"]> | null>(null);
  useFrame(() => {
    const now = performance.now() / 1000;
    if (now - groundLast.current < GROUND_KEEPS_SECONDS) return;
    groundLast.current = now;
    const revision = sim.groundRevision();
    if (
      revision.planet === lastRevision.current?.planet &&
      revision.step === lastRevision.current.step
    )
      return;
    lastRevision.current = revision;

    // Rebuild even if the camera is still. The CPU height cache is keyed
    // by the quadtree generation, so a GPU-only update can bury the eye.
    if (ground) terrain.graph.set(quadtreeUpdate, (prev: UpdateParams) => ({ ...prev }));
    else terrain.graph.set(groundAge, now);
  });

  const hex = useMemo(() => createHexOverlayUniforms(), []);
  const sunlit = useMemo(() => uniform(0), []);
  const relief = useMemo(() => uniform(0), []);
  useEffect(() => {
    relief.value = ground ? 1 : 0;
  }, [relief, ground]);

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
        maxNodes={tileSettings.maxNodes}
        innerTileSegments={tileSettings.innerTileSegments}
        frustumCulled={false}
        onAfterRender={terrainDrawn}
        onPointerMove={
          ground
            ? undefined
            : (event: ThreeEvent<PointerEvent>) => pointAt(planetDirection(event.point))
        }
        onPointerLeave={ground ? undefined : () => pointAt(null)}
        // Clicking the map picks the same thing as clicking its line in the
        // key. R3F only reports a click when the pointer has not been dragged,
        // so orbiting the camera does not select anything.
        onClick={
          ground
            ? undefined
            : (event: ThreeEvent<MouseEvent>) => {
                pointAt(planetDirection(event.point));
                click();
              }
        }
      >
        {({ positionNode }) => (
          <PlanetMaterial
            radius={radius}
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
