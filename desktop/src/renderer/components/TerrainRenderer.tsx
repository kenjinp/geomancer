import { Terrain, useTerrain } from "@hello-terrain/react";
import { createCubeSphereTopology, quadtreeUpdate, type UpdateParams } from "@hello-terrain/three";
import type { PlateSim } from "@geomancer/sim/plateSim";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Fn, dot, max, mix, normalize, positionWorld, uniform, varying, vec3 } from "three/tsl";
import { Vector3 } from "three/webgpu";
import type { Node } from "three/webgpu";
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

// The quadtree: the planet is a smooth sphere, so tiles only need to be fine
// enough to keep it round. They are split until one's bounding sphere is
// `TILE_PIXELS` in radius on screen. Tiles on the far side are split too
// (nothing culls them), so `MAX_NODES` must hold the whole sphere: when it
// runs out, whole faces are left unsplit.
const MAX_LEVEL = 9;
const MAX_NODES = 4096;
const INNER_TILE_SEGMENTS = 13;
const TILE_PIXELS = 160;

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
}: {
  positionNode: Node;
  sim: PlateSim;
  hex: HexOverlayUniforms;
  sunlit: Node;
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
      const color = sim.colorAt(direction).mul(mix(1, light, sunlit));
      return applyHexOverlay(color, direction, hex);
    })();
  }, [sim, hex, sunlit]);

  return <meshBasicNodeMaterial positionNode={positionNode} colorNode={color} />;
}

export function TerrainRenderer({ radius }: TerrainRendererProps) {
  const mapMode = useStore(store, (state) => state.mapMode);
  const mapLayers = useStore(store, (state) => state.mapLayers);
  const hexLevel = useStore(store, (state) => state.hexLevel);

  const { sim, pointAt, click } = usePlateSim();
  const topology = useMemo(() => createCubeSphereTopology({ radius, invert: false }), [radius]);
  const terrain = useTerrain({
    topology,
    radius,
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

  const hex = useMemo(() => createHexOverlayUniforms(), []);
  const sunlit = useMemo(() => uniform(0), []);

  useEffect(() => {
    hex.level.value = hexLevel;
    hex.gridOpacity.value = mapLayers.includes(MapLayer.HEXGRID) ? 1 : 0;
    hex.cellColorOpacity.value = mapMode === "hexCells" ? 1 : 0;
    sunlit.value = mapLayers.includes(MapLayer.REALISTIC_LIGHTING) ? 1 : 0;
  }, [hex, sunlit, hexLevel, mapLayers, mapMode]);

  return (
    <>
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
          <PlanetMaterial positionNode={positionNode} sim={sim} hex={hex} sunlit={sunlit} />
        )}
      </Terrain>
    </>
  );
}
