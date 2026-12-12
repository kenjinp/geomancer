import { extend, Canvas as ThreeCanvas } from "@react-three/fiber";
import { PropsWithChildren, Suspense } from "react";
import type { WebGPURendererParameters } from "three/src/renderers/webgpu/WebGPURenderer.js";
import * as THREE from "three/webgpu";

import { FOLD_LINES_NEED_BUFFERS } from "@geomancer/sim/plateSim";

import { EARTH_AUTHALIC_RADIUS } from "@/constants";

import { startupStage } from "../startup";
import { SpaceBox } from "./space-box/SpaceBox";

// Register the WebGPU / node-material classes so they are usable as JSX.
extend(THREE as unknown as Record<string, new (...args: unknown[]) => unknown>);

export const Canvas: React.FC<PropsWithChildren> = ({ children }) => {
  return (
    <ThreeCanvas
      id="three-canvas"
      // Drawn when asked: the simulation's loop asks once a turn (`usePlateSim`).
      frameloop="demand"
      // No tone mapping: a map's colours must match its key.
      flat
      style={{ height: "100%" }}
      camera={{
        // Start outside the planet, on the sunlit side. Set here rather than
        // in an effect so it is in place before the orbit controls first run.
        position: [EARTH_AUTHALIC_RADIUS * 1.5, 0, EARTH_AUTHALIC_RADIUS * 1.5],
        near: 0.1,
        far: Number.MAX_SAFE_INTEGER,
      }}
      gl={async (props) => {
        // The simulation is several times quicker with one more storage
        // buffer in a pass than a device gives unasked: ask, where it can.
        startupStage("Preparing the sky…");
        const adapter = await navigator.gpu?.requestAdapter();
        const buffers = adapter?.limits.maxStorageBuffersPerShaderStage ?? 0;
        const renderer = new THREE.WebGPURenderer({
          ...(props as unknown as WebGPURendererParameters),
          requiredLimits:
            buffers >= FOLD_LINES_NEED_BUFFERS
              ? { maxStorageBuffersPerShaderStage: FOLD_LINES_NEED_BUFFERS }
              : {},
          alpha: true,
          antialias: true,
          logarithmicDepthBuffer: true,
        });
        await renderer.init();
        startupStage("Forming the continents…");
        return renderer;
      }}
    >
      <Suspense fallback={null}>
        <SpaceBox />
        {children}
        {/* The sun lives in TerrainRenderer; this just keeps the night side readable. */}
        <ambientLight intensity={Math.PI / 90} />
      </Suspense>
    </ThreeCanvas>
  );
};
