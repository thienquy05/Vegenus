import * as THREE from "three";
import { flat, group, lit, mesh, orb, rounded } from "./kit";
import type { ColorOf } from "./types";

// The rail controls travel. The last part of each flight leaves camera space
// and settles on the near shoulder of the destination.
export function courier(root: THREE.Group, theme: string, color: ColorOf) {
  const craft = group(root);
  craft.name = `courier:${theme}`;
  craft.visible = false;
  const shell = lit(color("accent"), { roughness: 0.28, metalness: 0.24 });
  const pearl = lit(color("card-bg"), { roughness: 0.23 });
  const trim = lit(color("text-muted"), { metalness: 0.65, roughness: 0.24 });
  const light = flat(color("accent-text"));
  const wings: THREE.Group[] = [];
  const hoop = (r: number, y: number) => {
    mesh(craft, new THREE.TorusGeometry(r, 0.025, 8, 48), trim, 0, y).rotation.x = Math.PI / 2;
  };
  if (theme === "a_dreamy") {
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      orb(craft, i % 2 ? pearl : shell, 0.29, Math.sin(a) * 0.26, 0.24, Math.cos(a) * 0.26).scale.y = 2;
    }
    hoop(0.24, -0.29);
    for (const side of [-1, 1]) mesh(craft, new THREE.CylinderGeometry(0.012, 0.012, 0.31, 6), trim, side * 0.15, -0.43);
    rounded(craft, trim, 0.37, 0.23, 0.32, 0.045, 0, -0.66, 0);
  } else if (theme === "b_cosmic") {
    orb(craft, shell, 0.42, 0, 0.12, 0).scale.y = 0.86;
    orb(craft, pearl, 0.82, 0, 0, 0).scale.y = 0.24;
    hoop(0.81, 0);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      orb(craft, light, 0.057, Math.cos(a) * 0.7, -0.1, Math.sin(a) * 0.7);
    }
  } else if (theme === "c_cozy") {
    orb(craft, shell, 0.46, 0, 0, 0).scale.y = 1.24;
    for (let i = -3; i <= 3; i++) hoop(0.46 * Math.sqrt(1 - (i / 4) ** 2), i * 0.14);
    mesh(craft, new THREE.CylinderGeometry(0.19, 0.19, 1.19, 20), trim);
    orb(craft, light, 0.075, 0, -0.67, 0).scale.y = 2;
  } else {
    orb(craft, trim, 0.07, 0, 0, 0).scale.y = 5;
    for (const side of [-1, 1]) {
      const antenna = mesh(craft, new THREE.CylinderGeometry(0.012, 0.018, 0.28, 6), trim, side * 0.085, 0.42, 0.07);
      antenna.rotation.z = -side * 0.54;
      orb(craft, shell, 0.035, side * 0.16, 0.54, 0.07);
      const wing = group(craft);
      wings.push(wing);
      orb(wing, pearl, 0.34, side * 0.35, 0.23, 0).scale.set(1, 1.22, 0.16);
      orb(wing, shell, 0.24, side * 0.26, -0.22, 0).scale.z = 0.2;
      orb(wing, shell, 0.07, side * 0.46, 0.34, 0.06).scale.z = 0.3;
    }
  }
  const landing = new THREE.Vector3(), direction = new THREE.Vector3();
  return (camera: THREE.PerspectiveCamera, destination: THREE.Vector3, arc?: number) => {
    craft.visible = arc !== undefined;
    if (arc === undefined) return;
    const bank = Math.sin(Math.PI * arc);
    const approach = THREE.MathUtils.smoothstep(arc, 0.76, 0.985);
    landing.copy(destination).addScaledVector(direction.subVectors(camera.position, destination).normalize(), 1.35);
    landing.y = destination.y + 0.18 + 0.72 * (1 - approach);
    craft.position.set((arc - 0.5) * 1.1, 0.48 * bank - 0.28, -4).applyMatrix4(camera.matrixWorld).lerp(landing, approach);
    craft.quaternion.copy(camera.quaternion);
    craft.rotateZ(0.18 * Math.sin(2 * Math.PI * arc));
    if (theme === "b_cosmic") craft.rotateX(0.32 * bank);
    wings.forEach((wing, i) => { wing.rotation.y = (i ? 1 : -1) * (0.4 + 0.36 * Math.sin(arc * 32)); });
    craft.scale.setScalar(0.32 + 0.18 * bank);
  };
}
