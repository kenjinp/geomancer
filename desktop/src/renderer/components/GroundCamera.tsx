import { useTerrainContext } from "@hello-terrain/react";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { MathUtils, Vector3 } from "three";

interface GroundCameraProps {
  planetRadius: number;
  /** Flying free of the ground, or held to it at eye height. */
  mode: "fly" | "walk";
}

/** How high the eye is above the ground when walking, and the closest flying comes to it, in metres. */
const EYE_HEIGHT = 1.7;
/** Flying starts no higher than this above the ground, in metres. */
const START_ALTITUDE = 30_000;
/** Walking pace, in metres a second, and how much faster Shift makes it. */
const WALK_SPEED = 5;
const RUN = 10;
/** Flying covers its own height above the ground each second, and never less than this. */
const SLOWEST_FLIGHT = 20;
const BOOST = 5;
/** Radians turned for each pixel dragged. */
const LOOK = 0.003;
const STEEPEST = MathUtils.degToRad(88);

const KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "KeyE", "KeyQ", "ShiftLeft", "ShiftRight"];

/**
 * A camera near the ground. "Up" is away from the planet's centre wherever
 * it is; it looks along a heading across the ground, tipped up or down.
 */
export function GroundCamera({ planetRadius, mode }: GroundCameraProps) {
  const terrain = useTerrainContext();
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const heading = useRef(new Vector3());
  const pitch = useRef(-0.3);
  const pace = useRef(1);
  const ground = useRef(0);
  const held = useRef(new Set<string>());

  // Start over the place the camera was above, facing north.
  useEffect(() => {
    const up = camera.position.clone().normalize();
    heading.current.set(0, 1, 0).addScaledVector(up, -up.y);
    if (heading.current.lengthSq() < 1e-6) heading.current.set(1, 0, 0);
    heading.current.normalize();
    const height = camera.position.length() - planetRadius;
    camera.position.copy(up).multiplyScalar(planetRadius + Math.min(height, START_ALTITUDE));
    return () => {
      camera.up.set(0, 1, 0);
    };
  }, [camera, planetRadius]);

  useEffect(() => {
    const keys = held.current;
    const typing = (event: KeyboardEvent) =>
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(event.target.tagName));
    const down = (event: KeyboardEvent) => {
      if (KEYS.includes(event.code) && !typing(event)) keys.add(event.code);
    };
    const up = (event: KeyboardEvent) => keys.delete(event.code);
    const clear = () => keys.clear();
    let dragging = false;
    const press = (event: PointerEvent) => {
      dragging = true;
      canvas.setPointerCapture(event.pointerId);
    };
    const release = () => {
      dragging = false;
    };
    const drag = (event: PointerEvent) => {
      if (!dragging) return;
      const away = camera.position.clone().normalize();
      heading.current.applyAxisAngle(away, -event.movementX * LOOK);
      pitch.current = MathUtils.clamp(pitch.current - event.movementY * LOOK, -STEEPEST, STEEPEST);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      pace.current = MathUtils.clamp(pace.current * Math.exp(-event.deltaY * 0.001), 0.05, 200);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    canvas.addEventListener("pointerdown", press);
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("pointermove", drag);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      keys.clear();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      canvas.removeEventListener("pointerdown", press);
      canvas.removeEventListener("pointerup", release);
      canvas.removeEventListener("pointercancel", release);
      canvas.removeEventListener("pointermove", drag);
      canvas.removeEventListener("wheel", wheel);
    };
  }, [camera, canvas]);

  useFrame((_, delta) => {
    const keys = held.current;
    const groundAt = (away: Vector3) => {
      // Not known until the terrain has been read back; the last answer holds meanwhile.
      const metres = terrain.runtime.sphereQuery?.getElevationByDirection(away);
      if (typeof metres === "number" && Number.isFinite(metres)) ground.current = metres;
      return ground.current;
    };
    const away = camera.position.clone().normalize();
    // Carry the heading along: it stays level as the ground curves away.
    const ahead = heading.current.addScaledVector(away, -heading.current.dot(away)).normalize();
    const right = new Vector3().crossVectors(ahead, away);
    const look = ahead
      .clone()
      .multiplyScalar(Math.cos(pitch.current))
      .addScaledVector(away, Math.sin(pitch.current));

    const forward = Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
    const sideways = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
    const fast = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const step = new Vector3();
    if (mode === "fly") {
      const height = camera.position.length() - planetRadius - groundAt(away);
      const rise = Number(keys.has("KeyE")) - Number(keys.has("KeyQ"));
      step.addScaledVector(look, forward).addScaledVector(right, sideways);
      step.addScaledVector(away, rise);
      step.multiplyScalar(Math.max(height, SLOWEST_FLIGHT) * (fast ? BOOST : 1));
    } else {
      step.addScaledVector(ahead, forward).addScaledVector(right, sideways);
      step.multiplyScalar(WALK_SPEED * (fast ? RUN : 1));
    }
    // A long frame is not a long stride.
    camera.position.addScaledVector(step, pace.current * Math.min(delta, 0.1));

    const now = camera.position.clone().normalize();
    const floor = planetRadius + groundAt(now) + EYE_HEIGHT;
    if (mode === "walk" || camera.position.length() < floor) camera.position.setLength(floor);

    camera.up.copy(now);
    camera.lookAt(camera.position.clone().add(look));
  });

  return null;
}
