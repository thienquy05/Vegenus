import * as THREE from "three";
import { world as a } from "./a";
import { world as b } from "./b";
import { world as c } from "./c";
import { world as d } from "./d";
import { railOf } from "./compose";
import type { WorldDef } from "./types";

export * from "./types";
export { railOf, posesOf, compose, projectBounds, boundsOf } from "./compose";
export { palette, brushes, zodiac, landmarks } from "./kit";

// The rail through the first n slots. One station still gets a curve (on to the theme's next slot): C's road and D's
// runner are laid along it.
export const railFor = (def: WorldDef, n: number) => def.orbitRail?.(n) ?? railOf(def.stops.slice(0, Math.max(2, n)));

export const WORLDS: Record<"a_dreamy" | "b_cosmic" | "c_cozy" | "d_elegant", WorldDef> = {
  a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d,
};

// Frees the GPU side of a built world: every geometry, material (with its maps) under root, and the brush textures.
export function dispose(root: THREE.Object3D, textures: THREE.Texture[]) {
  const mapsOf = (material: THREE.Material) =>
    Object.values(material).filter((value): value is THREE.Texture => value instanceof THREE.Texture);
  root.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) object.dispose(); // its instance buffers are freed only by its own event
    if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        mapsOf(material).forEach((map) => map.dispose());
        material.dispose();
      }
    } else if (object instanceof THREE.Sprite) {
      object.material.map?.dispose();
      object.material.dispose();
    }
  });
  textures.forEach((texture) => texture.dispose());
}
