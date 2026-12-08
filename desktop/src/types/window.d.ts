import type { Vector3 } from "three";

declare global {
  interface Window {
    /** Debug hook: fly the orbit camera to look at a point on the planet. */
    moveToTarget?: (targetPoint: Vector3, duration?: number) => void;
  }
}
