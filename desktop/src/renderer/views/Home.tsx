import { useStore } from "zustand";

import { EARTH_AUTHALIC_RADIUS } from "@/constants";
import store from "@/state/Context";

import { GroundCamera } from "../components/GroundCamera";
import { OrbitCamera } from "../components/OrbitCamera";
import { TerrainRenderer } from "../components/TerrainRenderer";

/** Closest the orbiting camera may come to the surface, in metres. */
const MIN_ALTITUDE = 12_000;

export const Home: React.FC = () => {
  const cameraMode = useStore(store, (state) => state.cameraMode);
  return (
    <group>
      <TerrainRenderer radius={EARTH_AUTHALIC_RADIUS}>
        {cameraMode === "orbit" ? (
          <OrbitCamera planetRadius={EARTH_AUTHALIC_RADIUS} maxAltitudeOffset={MIN_ALTITUDE} />
        ) : (
          <GroundCamera planetRadius={EARTH_AUTHALIC_RADIUS} mode={cameraMode} />
        )}
      </TerrainRenderer>
    </group>
  );
};
