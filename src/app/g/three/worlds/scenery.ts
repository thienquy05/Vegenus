import * as THREE from "three";
import { flat, instances, lit, seeded, v, type Brush, type Item } from "./kit";
import type { ColorOf, Framing } from "./types";

// Build in the frame of the rail, outside the landmarks and their hit bounds.
// Several stops share each draw call. All coordinates stay fixed as the eye moves.
export function scenery(scene: THREE.Object3D, stops: { group: THREE.Group }[], framing: Framing,
  theme: string, color: ColorOf, brush: Brush) {
  const random = seeded(630);
  const cloud = theme === "a_dreamy", space = theme === "b_cosmic", cozy = theme === "c_cozy";
  const bodies: Item[] = [], crowns: Item[] = [], flecks: Item[] = [], shadows: Item[] = [];
  const white = new THREE.Color(1, 1, 1);
  const palette = Array.from({ length: 5 }, (_, i) => color("slot-" + i));
  const rock = color("bg");
  const cream = color("card-bg"), accent = color("accent");
  stops.forEach(({ group }, i) => {
    const j = Math.min(i, stops.length - 2);
    const forward = j < 0 ? v(0, 0, -1) : stops[j + 1].group.position.clone().sub(stops[j].group.position).setY(0).normalize();
    forward.applyAxisAngle(v(0, 1, 0), framing.phone[i][0]);
    const right = v(-forward.z, 0, forward.x);
    const at = (x: number, y: number, z: number) => group.position.clone().addScaledVector(right, x).addScaledVector(forward, z).add(v(0, y, 0));
    for (const side of [-1, 1]) {
      for (let k = 0; k < 8; k++) {
        const distance = 2.7 + random() * 1.4;
        const p = at(side * distance, 0, -4.8 + k * 1.9);
        const tint = palette[(i + k) % 5];
        if (cloud) {
          // Wind-swept banks of layered, pearl-coloured cloud.
          const y = p.y - 1.55 - random() * 1.4;
          for (let n = -2; n <= 2; n++) {
            const r = (1.12 - Math.abs(n) * 0.21) * (0.75 + random() * 0.5);
            bodies.push([p.x + n * 0.56, y, p.z, r, r * 0.68, r, tint.clone().lerp(cream, 0.72)]);
          }
          crowns.push([p.x, y + 1.3 + random(), p.z, 0.08, 0.24, 0.08, cream]);
        } else if (space) {
          // A ribbon of broken rock with small icy fragments at its edges.
          for (let n = 0; n < 6; n++) {
            const r = 0.025 + random() ** 5 * 0.28;
            const q = at(side * (distance + random() - 0.5), -3 + 0.34 * k + random() * 0.5, -4 + k * 1.4 + random());
            bodies.push([q.x, q.y, q.z, r, r * 0.78, r * 1.25, rock.clone().lerp(tint, 0.048 + 0.14 * random()), random() * 6]);
          }
          crowns.push([p.x, p.y - 2.1, p.z, 0.04, 0.06, 0.04, accent]);
        } else if (cozy) {
          const h = k < 3 ? 0.3 + random() * 0.32 : 1 + random() * 1.9;
          const y = p.y - 0.25;
          bodies.push([p.x, y + h * 0.28, p.z, h * 0.064, h * 0.56, h * 0.064, color("art-board-edge")]);
          for (let n = 0; n < 3; n++) {
            const r = h * (0.33 - 0.06 * n);
            crowns.push([p.x, y + h * (0.54 + 0.2 * n), p.z, r, h * 0.46, r, tint.clone().lerp(cream, n * 0.16)]);
          }
          shadows.push([p.x, y + 0.008, p.z, h * 0.35, 1, h * 0.23]);
        } else {
          // Pools of candlelight on the gallery floor, taper heights in groups of three.
          const y = p.y - 0.54;
          for (let n = 0; n < 3; n++) {
            const x = p.x + 0.24 * n, z = p.z + (n === 1 ? -0.2 : 0);
            const h = 0.2 + random() * 0.58;
            bodies.push([x, y + h / 2, z, 0.099, h, 0.099, cream]);
            crowns.push([x, y + h + 0.08, z, 0.037, 0.094, 0.037, color("line-gold")]);
          }
          shadows.push([p.x + 0.24, y + 0.018, p.z, 0.59, 1, 0.32]);
        }
      }
      for (let k = 0; k < 46; k++) {
        const p = at(side * (0.65 + random() * 5), (cozy ? -0.16 : space ? -3.8 : cloud ? -1.6 : -0.47) + random() * (space || cloud ? 7 : 0.18), random() * 9 - 5);
        const r = space ? 0.018 : 0.02 + random() * 0.045;
        flecks.push([p.x, p.y, p.z, r, r * (space ? 1 : 0.32), r * 1.65, space ? color("text") : cozy || cloud ? palette[k % 5] : accent, random() * Math.PI]);
      }
    }
  });
  const geometry = cloud ? new THREE.SphereGeometry(1, 10, 6) : space ? new THREE.IcosahedronGeometry(1, 0) : new THREE.CylinderGeometry(1, 1, 1, 12);
  instances(scene, geometry, lit(white, { roughness: 0.74 }), bodies).name = "foreground";
  const tips = instances(scene, cozy ? new THREE.ConeGeometry(1, 1, 12) : new THREE.OctahedronGeometry(1),
    cozy ? lit(white) : flat(white), crowns);
  if (shadows.length) instances(scene, new THREE.PlaneGeometry(3, 3).rotateX(-Math.PI / 2),
    flat(color("map-shadow"), { map: brush.mask, transparent: true, depthWrite: false, opacity: 0.33 }), shadows);
  const petals = instances(scene, new THREE.OctahedronGeometry(1), flat(white), flecks);
  const dummy = new THREE.Object3D();
  petals.name = "foreground-flecks";
  let previous: number | undefined;
  return (t: number) => {
    if (previous === t) return;
    previous = t;
    const moving = cloud || space ? petals : tips;
    if (cozy) {
      // The flexible tops move farther than the trunks, in a travelling gust.
      crowns.forEach(([x, y, z, w, h, d], k) => {
        const bend = Math.sin(1.18 * t + x * 0.36 + z * 0.14) * (k % 3 + 1) * 0.016;
        dummy.position.set(x + bend * h, y, z);
        dummy.rotation.z = -bend;
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        tips.setMatrixAt(k, dummy.matrix);
      });
      tips.instanceMatrix.needsUpdate = true;
      return;
    }
    (cloud || space ? flecks : crowns).forEach(([x, y, z, w, h, d], k) => {
      const phase = t * (0.45 + (k % 7) * 0.061) + k;
      if (cloud || space) {
        dummy.position.set(x + Math.sin(phase) * 0.36, y + 0.42 * Math.cos(phase * 0.73), z);
        dummy.rotation.set(phase, k, phase * 0.6);
        dummy.scale.set(w, h, d);
      } else {
        dummy.position.set(x, y, z);
        dummy.rotation.z = Math.sin(phase * 6) * 0.1;
        dummy.scale.set(w, h * (1 + Math.sin(phase * 9) * 0.15), d);
      }
      dummy.updateMatrix();
      moving.setMatrixAt(k, dummy.matrix);
    });
    moving.instanceMatrix.needsUpdate = true;
  };
}
