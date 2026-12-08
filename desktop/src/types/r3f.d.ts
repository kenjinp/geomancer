import type { ThreeElements } from "@react-three/fiber";

declare module "@react-three/fiber" {
  interface ThreeElements {
    meshBasicNodeMaterial: ThreeElements["meshBasicMaterial"];
    pointsNodeMaterial: ThreeElements["pointsMaterial"];
  }
}
