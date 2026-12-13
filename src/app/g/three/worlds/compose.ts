import * as THREE from "three";
import type { Framing, Point, Pose, Size } from "./types";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const railOf = (stops: Point[]) => new THREE.CatmullRomCurve3(stops.map((point) => v(...point)));

// Tablet (820 x 1180, portrait) has its own composition: the phone's poses with a 20 % wider lens, so
// more of the world shows around the hero (about 0.52-0.57 of the width), with the sheet docked at the bottom.
export const posesOf = (framing: Framing, size: Size): Pose[] =>
  size === "tablet"
    ? framing.phone.map((pose) => pose.map((value, k) => (k === 5 ? value * 1.2 : value)) as Pose)
    : framing[size];

// `poses`: the (size-resolved, see posesOf) framing rows of the stations on the rail, one per station.
// `flight` (optional): { arc, from, to } in rail time (0..1) while flying. One arc spans the whole flight, so a jump over
// several stations is one smooth sweep instead of a bounce at every station it passes.
export function compose(
  camera: THREE.PerspectiveCamera,
  rail: THREE.Curve<THREE.Vector3>,
  time: number,
  size: Size,
  sheet: number,
  aspect: number,
  poses: Pose[],
  flight?: { arc: number; from: number; to: number },
) {
  const wide = size === "laptop";
  const legs = poses.length - 1;
  const anchor = rail.getPoint(time);
  const leg = legs ? Math.min(legs - 1, Math.floor(time * legs)) : 0;
  const fraction = legs ? time * legs - leg : 0;
  const t = fraction * fraction * (3 - 2 * fraction);
  const span = flight ? Math.max(1, Math.abs(flight.to - flight.from) * legs) : 1;
  const sweep = Math.sin(Math.PI * (flight ? flight.arc : fraction));
  const transit = sweep ** 2;
  const next = rail.getPoint(flight ? flight.to : legs ? (leg + 1) / legs : 0);
  const direction = (index: number) => {
    if (!legs) return v(0, 0, -1); // one station: no rail to follow, look down the world
    const start = rail.getPoint(Math.min(index, legs - 1) / legs);
    return rail.getPoint(Math.min(index + 1, legs) / legs).sub(start).setY(0).normalize();
  };
  const to = poses[Math.min(leg + 1, legs)];
  const [yaw, distance, aimY, pitch, offset, lens] = poses[leg].map((value, i) => THREE.MathUtils.lerp(value, to[i], t));
  const view = direction(leg).lerp(direction(leg + 1), t).normalize().applyAxisAngle(v(0, 1, 0), yaw);
  const side = v(-view.z, 0, view.x);
  const target = anchor.clone().add(v(0, aimY, 0)).addScaledVector(side, offset);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(lens / aspect));
  camera.aspect = aspect;
  const smoothRetreat = sweep * 10.5 - transit * 10.8 + (span - 1) * 4.5 * sweep;
  camera.position.copy(anchor).addScaledVector(view, -distance - smoothRetreat)
    .addScaledVector(side, sweep * 6.4 - transit * 2.1).add(v(0, aimY + distance * Math.tan(pitch) - transit * 1.15 + (span - 1) * 2.6 * sweep, 0));
  target.lerp(next.clone().add(v(0, 0.7, 0)), transit * 0.78);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  if (sheet) camera.projectionMatrix.elements[wide ? 8 : 9] += wide ? 0.38 : size === "tablet" ? -0.5 : -0.75;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld();
}

export type Bounds = { front: false; crossesNear: boolean }
  | { front: true; crossesNear: boolean; left: number; right: number; top: number; bottom: number };

export function projectBounds(boxes: THREE.Vector3[][], camera: THREE.PerspectiveCamera, width: number, height: number): Bounds {
  const pixels: THREE.Vector3[] = [];
  let crossesNear = false;
  for (const corners of boxes) {
    const view = corners.map((point) => point.clone().applyMatrix4(camera.matrixWorldInverse));
    const front = view.filter((point) => point.z <= -camera.near);
    if (front.length && front.length !== view.length) {
      // Only a near-plane crossing inside the frustum can clip a visible landmark.
      const slice: THREE.Vector3[] = [];
      for (const a of front) for (const b of view) {
        if (b.z > -camera.near) slice.push(a.clone().lerp(b, (-camera.near - a.z) / (b.z - a.z)).applyMatrix4(camera.projectionMatrix));
      }
      const spansScreen = (axis: "x" | "y") => slice.some((p) => p[axis] >= -1) && slice.some((p) => p[axis] <= 1);
      crossesNear ||= spansScreen("x") && spansScreen("y");
      continue;
    }
    pixels.push(...front.map((point) => point.applyMatrix4(camera.projectionMatrix)));
  }
  if (!pixels.length) return { front: false, crossesNear };
  return {
    front: true, crossesNear,
    left: (1 + Math.min(...pixels.map((p) => p.x))) * width / 2,
    right: (1 + Math.max(...pixels.map((p) => p.x))) * width / 2,
    top: (1 - Math.max(...pixels.map((p) => p.y))) * height / 2,
    bottom: (1 - Math.min(...pixels.map((p) => p.y))) * height / 2,
  };
}

// The eight corners of every mesh and line under a station (skipping instances and the 64-px glow masks), in world space.
export function boundsOf(station: THREE.Object3D): THREE.Vector3[][] {
  const boxes: THREE.Vector3[][] = [];
  station.updateWorldMatrix(true, true);
  station.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line) || object instanceof THREE.InstancedMesh) return;
    const material: unknown = object.material;
    const map = Array.isArray(material) ? undefined : (material as THREE.MeshBasicMaterial).map;
    if ((map?.image as { width?: number } | undefined)?.width === 64) return;
    const geometry = object.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    const { min, max } = geometry.boundingBox;
    const corners: THREE.Vector3[] = [];
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
      corners.push(v(x, y, z).applyMatrix4(object.matrixWorld));
    }
    boxes.push(corners);
  });
  return boxes;
}
