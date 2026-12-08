import { EARTH_AUTHALIC_RADIUS } from "@/constants";

import { OrbitCamera } from "../components/OrbitCamera";
import { TerrainRenderer } from "../components/TerrainRenderer";

/** Closest the camera may come to the surface, in metres. */
const MIN_ALTITUDE = 12_000;

export const Home: React.FC = () => {
  return (
    <group>
      <TerrainRenderer radius={EARTH_AUTHALIC_RADIUS} />
      <OrbitCamera planetRadius={EARTH_AUTHALIC_RADIUS} maxAltitudeOffset={MIN_ALTITUDE} />
    </group>
  );
};
