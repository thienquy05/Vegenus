import { scenery } from "./scenery";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { box, byId, flat, flock, group, heart, instances, landmarks, lit, mesh, orb, points, ribbon, rounded, seeded, v } from "./kit";
import type { Item } from "./kit";
import type { Framing, Point, WorldDef } from "./types";

const stops: Point[] = [[0, 0.135, 0], [12, 0.135, -24], [13, 0.135, -50], [0, 0.135, -75], [-29, 0.135, -99]];
const framing: Framing = {
  phone: [
    [0.353, 8.38, 0.586, 0.398, 0.815, 0.437],
    [0.435, 8.419, 0.649, 0.372, 0.422, 0.47],
    [0.46, 7.912, 0.512, 0.369, 0.622, 0.504],
    [0.437, 7.817, 0.647, 0.364, 0.766, 0.414],
    [0.358, 9.554, 0.661, 0.358, 0.901, 0.424],
  ],
  laptop: [
    [0.593, 7.683, 0.622, 0.392, 0.68, 0.748],
    [0.691, 7.156, 0.45, 0.357, 0.874, 0.84],
    [0.689, 7.027, 0.721, 0.343, 1.082, 0.803],
    [0.679, 6.637, 0.137, 0.338, 0.395, 0.814],
    [0.701, 6.768, 0.35, 0.371, 0.78, 0.972],
  ],
};

export const world: WorldDef = {
  stops, framing, horizon: "bg",
  build({ scene, stations, rail, color, brush, preset }) {
    const random = seeded(3023);
    const palette = Array.from({ length: 5 }, (_, i) => color("slot-" + i));
    // Matte painted wood catches graded light on the bevels of the miniature town.
    const painted = (tint: THREE.ColorRepresentation) => lit(tint, { roughness: 0.72 });
    box(scene, flat(color("bg")), 330, 0.68, 340, 0, -0.59, -110);
    // Low, overlapping hills continue past the last bend in the road.
    const hills: Item[] = [];
    const ridge = seeded(379);
    for (let i = 0; i < 48; i++) {
      const angle = i * Math.PI / 24;
      const radius = 84 + ridge() * 16;
      hills.push([radius * Math.cos(angle), -1, -48 + radius * Math.sin(angle),
        10 + ridge() * 8, 4 + ridge() * 11, 13, palette[i % 5].clone().lerp(color("bg"), 0.38)]);
    }
    instances(scene, new THREE.SphereGeometry(1, 20, 12), painted(new THREE.Color(1, 1, 1)), hills);
    const sun = orb(scene, flat(palette[2], { fog: false }), 4.6, -28, 12, -113);
    brush.glow(scene, palette[2], 0.52, sun.position.x, sun.position.y, sun.position.z, 29, 27, false).material.fog = false;
    const puffs: Item[] = [];
    for (const [x, y, z, spread] of [[-30, 14, -38, 1], [12, 13, -48, 1.2], [42, 16, -74, 1.35],
      [-39, 17, -89, 1.6], [6, 12, -108, 1.7], [33, 15, -125, 1.7], [-19, 14, -137, 1.5]]) {
      for (const [dx, dy, radius] of [[-3.3, 0, 1.28], [-1.55, 0.7, 1.87], [0.5, 0.9, 2.16], [2.75, 0.2, 1.56]]) {
        puffs.push([x + dx * spread, y + dy * spread, z, radius * spread, radius * spread * 0.67, radius * spread,
          color("card-bg")]);
      }
    }
    instances(scene, new THREE.SphereGeometry(1, 16, 10), painted(color("text-on-accent")), puffs);
    const tile = new RoundedBoxGeometry(4.55, 0.39, 3.63, 2, 0.17);
    stations.forEach(({ group: station }, i) => {
      mesh(station, tile, lit(palette[i], { roughness: 0.68 }), 0, -0.195, 0).rotation.y = i % 2 ? -0.13 : 0.12;
    });
    // Extend the mask past the rounded tile so its soft edge is visible beyond the footprint.
    instances(scene, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), flat(color("map-shadow"), {
      map: brush.mask, transparent: true, opacity: 0.46, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    }), stations.map(({ group: station }, i): Item => [station.position.x, -0.243, station.position.z, 6.7, 1, 5.4, undefined, station.rotation.y + (i % 2 ? -0.13 : 0.12)]));
    const matTint = color("slot-2").clone().lerp(color("bg"), 0.62);
    for (const { group: station } of stations) {
      brush.shadow(scene, station.position.x, -0.246, station.position.z, 52, 56, 0.38, matTint);
    }
    ribbon(scene, rail, flat(color("line"), { side: THREE.DoubleSide }), 1.22, () => -0.236);
    ribbon(scene, rail, flat(color("art-board-edge"), { side: THREE.DoubleSide }), 1.02, () => -0.225);
    const road = Array.from({ length: 115 }, (_, i) => rail.getPointAt(i / 114));
    instances(scene, new THREE.BoxGeometry(1, 1, 1), flat(color("bg")), road.map((p, i): Item => {
      const direction = rail.getTangentAt(i / 114);
      return [p.x, -0.215, p.z, 0.065, 0.012, 0.48, null, Math.atan2(direction.x, direction.z)];
    }));
    const houses: Item[] = [], crowns: Item[] = [], windows: Item[] = [];
    for (let i = 0; i < 46; i++) {
      const p = rail.getPoint(i / 45);
      const x = p.x + (i % 2 ? 1 : -1) * (4.9 + random() * 10.5);
      const z = p.z + (random() - 0.5) * 6;
      const h = 0.55 + random() * 1.35;
      const w = 0.62 + random() * 0.73;
      houses.push([x, h / 2 - 0.23, z, w, h, w, palette[i % 5]]);
      crowns.push([x, h + 0.04, z, w * 1.14, 0.51, w * 1.14, palette[(i + 2) % 5], Math.PI / 4]);
      windows.push([x, h * 0.57 - 0.13, z + w * 0.501, 0.24, 0.32, 0.045, color("card-text")]);
    }
    instances(scene, new RoundedBoxGeometry(1, 1, 1, 2, 0.16), painted(color("surface")), houses);
    instances(scene, new THREE.ConeGeometry(0.7, 1, 4), painted(color("surface")), crowns);
    instances(scene, new THREE.BoxGeometry(1, 1, 1), flat(color("surface")), windows);
    instances(scene, new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), flat(color("surface")), Array.from({ length: 38 }, (_, i): Item =>
      [(i % 2 ? 1 : -1) * (2.55 + random() * 5.8), -0.253, 6 - random() * 37, 0.23 + random() * 0.48, 1, 0.27 + random() * 0.45, palette[i % 5]]));
    const trunks: Item[] = [], trees: Item[] = [], fences: Item[] = [];
    for (let i = 0; i < 66; i++) {
      const t = i / 65;
      const p = rail.getPoint(t);
      const dir = rail.getTangent(t);
      const side = v(-dir.z, 0, dir.x);
      const sign = i % 2 ? 1 : -1;
      const tree = p.clone().addScaledVector(side, sign * (3.3 + random() * 22));
      const height = 0.55 + random() * 1.5;
      trunks.push([tree.x, height * 0.31 - 0.25, tree.z, 0.15, height * 0.67, 0.15, color("art-board-edge")]);
      trees.push([tree.x, height * 0.79, tree.z, height * 0.7, height, height * 0.7, palette[i % 3]]);
      if (i % 5 === 0 || i % 5 === 1) {
        const post = p.clone().addScaledVector(side, 2.65 * sign);
        const yaw = Math.atan2(dir.x, dir.z);
        fences.push([post.x, 0.04, post.z, 0.16, 0.63, 0.16, color("art-board-edge")],
          [post.x, 0.21, post.z, 0.08, 0.13, 1.36, color("art-board-edge"), yaw]);
      }
    }
    instances(scene, new THREE.BoxGeometry(1, 1, 1), painted(color("surface")), [...trunks, ...fences]);
    instances(scene, new THREE.IcosahedronGeometry(0.64, 1), painted(color("surface")), trees);
    const bubbles = group(scene);
    points(bubbles, Array.from({ length: preset.particles.count }, () => v((random() - 0.5) * 19, 1 + random() * 5, -random() * 36)),
      palette[2], 0.21, 0.66, brush.mask);
    // Home's motif: a small town of rounded blocks and two hearts on the Home tile (absent without Home).
    const homeStation = stations.find((s) => s.id === "home")?.group;
    let top: THREE.Mesh | undefined;
    if (homeStation) {
      const home = group(homeStation);
      home.name = "landmark";
      rounded(home, painted(palette[0]), 1.86, 1.30, 1.52, 0.15, -0.51, 0.64, -0.04).rotation.y = 0.24;
      rounded(home, painted(palette[2]), 1.42, 1.03, 1.35, 0.15, 0.7, 0.52, 0.23).rotation.y = -0.27;
      const block = rounded(home, painted(palette[3]), 1.31, 0.98, 1.16, 0.14, -0.4, 1.73, -0.12);
      block.name = "heart-block";
      block.rotation.y = -0.38;
      const badge = heart(block, lit(color("accent"), { roughness: 0.38 }), 0.44);
      badge.name = "heart-badge";
      // The deepest bevel meets the box face in its local coordinates.
      badge.position.set(0, -0.04, 0.69);
      top = heart(home, painted(palette[4]), 0.35);
      top.position.set(-0.3, 2.52, -0.08);
      top.rotation.y = -0.24;
      box(home, painted(color("card-text")), 0.055, 0.36, 0.055, -0.3, 2.32, -0.1);
      brush.shadow(homeStation, 0, 0.015, 0, 3.7, 2.9);
    }
    // Surroundings: cars on the road, windmills, hot-air balloons, lamp posts, flower beds, birds.
    const white = new THREE.Color(1, 1, 1); // instance tints carry the token colours
    const near = (p: THREE.Vector3, gap: number) => stations.some(({ group: { position: s } }) => (p.x - s.x) ** 2 + (p.z - s.z) ** 2 < gap * gap);
    const cars = Array.from({ length: 8 }, (_, i) => ({ u: i / 8 + random() * 0.05, speed: 0.012 + random() * 0.006, lane: i % 2 ? 0.5 : -0.5, tint: palette[(i + 1) % 5] }));
    const bodySet = new THREE.InstancedMesh(new RoundedBoxGeometry(0.62, 0.34, 1.05, 2, 0.12), painted(white), cars.length);
    const cabinSet = new THREE.InstancedMesh(new RoundedBoxGeometry(0.52, 0.28, 0.55, 2, 0.1), painted(white), cars.length);
    cars.forEach((car, i) => { bodySet.setColorAt(i, car.tint); cabinSet.setColorAt(i, color("card-bg")); });
    for (const set of [bodySet, cabinSet]) { set.frustumCulled = false; scene.add(set); }
    const mills = [[1, 9.5], [3, -10.5]].map(([i, offset]) => {
      const t = i / 4;
      const p = rail.getPoint(t);
      const tangent = rail.getTangent(t);
      const spot = p.addScaledVector(v(-tangent.z, 0, tangent.x), offset).add(v(tangent.x * 4, 0, tangent.z * 4));
      const mill = group(scene, spot.x, -0.25, spot.z);
      mesh(mill, new THREE.CylinderGeometry(0.42, 0.78, 3.4, 10), painted(color("card-bg")), 0, 1.7, 0);
      mesh(mill, new THREE.ConeGeometry(0.62, 0.7, 10), painted(palette[3]), 0, 3.72, 0);
      const hub = group(mill, 0, 3.15, 0.62);
      hub.rotation.y = Math.atan2(-tangent.z, tangent.x) * 0;
      for (let k = 0; k < 4; k++) {
        const sail = box(hub, painted(color("card-bg")), 0.26, 1.7, 0.05, 0, 0.95, 0);
        sail.position.set(Math.sin(k * Math.PI / 2) * 0.95, Math.cos(k * Math.PI / 2) * 0.95, 0);
        sail.rotation.z = -k * Math.PI / 2;
      }
      orb(hub, painted(color("art-board-edge")), 0.14, 0, 0, 0.04);
      return hub;
    });
    const balloons = Array.from({ length: 5 }, (_, i) => {
      const p = rail.getPoint(0.08 + i * 0.2);
      const tangent = rail.getTangent(0.08 + i * 0.2);
      return { base: p.addScaledVector(v(-tangent.z, 0, tangent.x), (i % 2 ? 1 : -1) * (9 + random() * 7)).add(v(0, 6 + random() * 4, 0)), phase: random() * 6, tint: palette[(i + 3) % 5] };
    });
    const envelopeSet = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), painted(white), balloons.length);
    const basketSet = new THREE.InstancedMesh(new RoundedBoxGeometry(0.5, 0.36, 0.5, 2, 0.07), painted(color("art-board-edge")), balloons.length);
    balloons.forEach((balloon, i) => envelopeSet.setColorAt(i, balloon.tint));
    for (const set of [envelopeSet, basketSet]) { set.frustumCulled = false; scene.add(set); }
    const posts: Item[] = [], lamps: Item[] = [];
    for (let i = 0; i <= 44; i++) {
      const t = i / 44;
      const p = rail.getPoint(t);
      if (near(p, 4.2)) continue;
      const tangent = rail.getTangent(t);
      const lamp = p.addScaledVector(v(-tangent.z, 0, tangent.x), (i % 2 ? 1 : -1) * 1.75);
      posts.push([lamp.x, 0.25, lamp.z, 0.09, 1, 0.09, color("art-board-edge")]);
      lamps.push([lamp.x, 0.82, lamp.z, 0.2, 0.2, 0.2, palette[2]]);
    }
    // Low benches on alternate sides keep the roadside open near each landmark.
    for (const [i, { group: station }] of stations.entries()) {
      const side = i % 2 ? -1 : 1;
      const { x, z } = station.position;
      const benchX = x + side * 4.4;
      posts.push(
        [benchX, 0.06, z - 0.55, 1.15, 0.14, 0.48, palette[i], station.rotation.y],
        [benchX, -0.13, z - 0.55, 0.75, 0.25, 0.34, color("art-board-edge"), station.rotation.y],
      );
    }
    instances(scene, new THREE.BoxGeometry(1, 1, 1), painted(white), posts);
    instances(scene, new THREE.SphereGeometry(1, 10, 8), flat(white), lamps);
    const flowers: Item[] = [];
    for (let bed = 0; bed < 34; bed++) {
      const t = random();
      const p = rail.getPoint(t);
      if (near(p, 4.5)) continue;
      const tangent = rail.getTangent(t);
      const center = p.addScaledVector(v(-tangent.z, 0, tangent.x), (bed % 2 ? 1 : -1) * (2.3 + random() * 2.4));
      for (let k = 0; k < 9; k++) {
        flowers.push([center.x + (random() - 0.5) * 1.3, -0.12, center.z + (random() - 0.5) * 1.3, 0.1, 0.1, 0.1, palette[(bed + k) % 5]]);
      }
    }
    instances(scene, new THREE.IcosahedronGeometry(1, 0), painted(white), flowers);
    const birds = flock(scene, { count: 12, center: v(6, 0, -40), radius: 14, height: 8, tint: color("card-text"), seed: 61 });
    const object = new THREE.Object3D();
    landmarks(byId(stations), color, brush, "c_cozy", { edge: "art-board-edge", paper: "card-bg", ink: "card-text", detail: "accent" });
    const breeze = scenery(scene, stations, framing, "c_cozy", color, brush);
    return (t) => {
      breeze(t);
      cars.forEach((car, i) => {
        const u = (car.u + t * car.speed) % 1;
        const p = rail.getPointAt(car.lane > 0 ? u : 1 - u);
        const tangent = rail.getTangentAt(car.lane > 0 ? u : 1 - u);
        p.addScaledVector(v(-tangent.z, 0, tangent.x), car.lane);
        const yaw = Math.atan2(tangent.x, tangent.z) + (car.lane > 0 ? 0 : Math.PI);
        const hidden = near(p, 3.1); // cars pass under the station tiles
        object.rotation.set(0, yaw, 0);
        object.scale.setScalar(hidden ? 0 : 1);
        object.position.set(p.x, -0.02, p.z);
        object.updateMatrix();
        bodySet.setMatrixAt(i, object.matrix);
        object.position.set(p.x, 0.24, p.z - 0);
        object.translateZ(-0.12);
        object.updateMatrix();
        cabinSet.setMatrixAt(i, object.matrix);
      });
      bodySet.instanceMatrix.needsUpdate = cabinSet.instanceMatrix.needsUpdate = true;
      for (const hub of mills) hub.rotation.z = -t * 0.9;
      balloons.forEach((balloon, i) => {
        const x = balloon.base.x + Math.sin(t * 0.12 + balloon.phase) * 2;
        const y = balloon.base.y + Math.sin(t * 0.5 + balloon.phase) * 0.6;
        object.rotation.set(0, 0, 0);
        object.position.set(x, y, balloon.base.z);
        object.scale.set(1.1, 1.3, 1.1);
        object.updateMatrix();
        envelopeSet.setMatrixAt(i, object.matrix);
        object.position.set(x, y - 1.75, balloon.base.z);
        object.scale.setScalar(1);
        object.updateMatrix();
        basketSet.setMatrixAt(i, object.matrix);
      });
      envelopeSet.instanceMatrix.needsUpdate = basketSet.instanceMatrix.needsUpdate = true;
      birds(t);
      if (top) top.position.y = 2.52 + 0.065 * Math.sin(t * 2.4);
      bubbles.position.y = 0.15 * Math.sin(t * 0.65);
    };
  },
};
