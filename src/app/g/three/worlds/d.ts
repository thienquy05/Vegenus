import { scenery } from "./scenery";
import * as THREE from "three";
import { box, byId, drift, flat, group, instances, landmarks, lit, mesh, orb, ribbon, seeded, v } from "./kit";
import type { Item } from "./kit";
import type { Framing, Point, WorldDef } from "./types";

const stops: Point[] = [[0, 0, 0], [-12, 0, -25], [-13.5, 0, -52], [-4, 0, -79], [13, 0, -103]];
const framing: Framing = {
  phone: [
    [0.548, 7.552, 0.06, 0.357, 0.772, 0.478],
    [0.492, 7.681, 0.668, 0.36, 0.531, 0.459],
    [0.399, 8.205, 0.2, 0.4, 0.451, 0.422],
    [0.426, 7.975, 0.65, 0.376, 0.566, 0.419],
    [0.322, 8.854, 0.319, 0.35, 0.893, 0.466],
  ],
  laptop: [
    [0.602, 7.054, 0.301, 0.299, 1.087, 0.78],
    [0.774, 6.32, 0.403, 0.363, 1.002, 0.815],
    [0.627, 6.022, 0.549, 0.365, 0.628, 0.86],
    [0.612, 6.985, 0.083, 0.357, 0.826, 0.782],
    [1.091, 5.927, 0.684, 0.354, 0.441, 1.085],
  ],
};

export const world: WorldDef = {
  stops, framing, horizon: "surface", fogDensity: 0.026,
  build({ scene, stations, rail, color, brush }) {
    const ink = color("text");
    const cream = color("surface");
    const silver = color("text-muted");
    const red = color("accent");
    const floor = -0.54;
    const stone = cream.clone().lerp(silver, 0.22);
    box(scene, flat(stone), 225, 0.16, 270, 0, floor - 0.08, -88);
    const lines: THREE.Vector3[] = [];
    for (let x = -66; x <= 66; x += 3) lines.push(v(x, floor + 0.002, 30), v(x, floor + 0.002, -161));
    for (let z = 30; z >= -161; z -= 3) lines.push(v(-66, floor + 0.002, z), v(66, floor + 0.002, z));
    scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines),
      new THREE.LineBasicMaterial({ color: silver, transparent: true, opacity: 0.16 }))); // Codex review 8: quieter grid and beams
    const corridor: Item[] = [], beams: Item[] = [], panels: Item[] = [], mats: Item[] = [], prints: Item[] = [];
    const hallWidth = 12;
    for (let i = -2; i <= 26; i++) {
      const t = Math.min(1, Math.max(0, i / 22));
      const tangent = rail.getTangentAt(t);
      const p = rail.getPointAt(t).addScaledVector(tangent, (i < 0 ? i : Math.max(0, i - 22)) * 5);
      const side = v(-tangent.z, 0, tangent.x);
      const left = p.clone().addScaledVector(side, -hallWidth);
      const right = p.clone().addScaledVector(side, hallWidth);
      const yaw = Math.atan2(tangent.x, tangent.z);
      corridor.push([left.x, 4.35, left.z, 0.15, 9.8, 0.23, silver, yaw],
        [right.x, 4.35, right.z, 0.15, 9.8, 0.23, silver, yaw]);
      beams.push([p.x, 9.22, p.z, hallWidth * 2, 0.115, 0.22, cream, yaw]);
      if (i % 3 === 0) {
        for (const [wall, sign] of [[left, 1], [right, -1]] as const) {
          const face = Math.atan2(side.x * sign, side.z * sign);
          const inset = wall.clone().addScaledVector(side, sign * 0.12);
          panels.push([wall.x, 3.1, wall.z, 3.15, 3.8, 0.18, silver, face]);
          mats.push([inset.x, 3.1, inset.z, 2.87, 3.53, 1, cream, face]);
          inset.addScaledVector(side, sign * 0.01);
          prints.push([inset.x, 3.1, inset.z, 1.46, 1.46, 0.22, silver, face]);
        }
      }
    }
    // A curved colonnade closes the far end of the gallery behind the last exhibit.
    const end = stations.at(-1)!.group.position;
    const columns: Item[] = [], caps: Item[] = [];
    for (let i = 0; i < 40; i++) {
      const a = (i / 39 - 0.5) * Math.PI;
      const x = end.x + 17 * Math.sin(a), z = end.z - 17 * Math.cos(a);
      columns.push([x, 4, z, 0.42, 9, 0.42]);
      for (const y of [-0.22, 8.48]) caps.push([x, y, z, 0.57, 0.32, 0.57]);
    }
    instances(scene, new THREE.CylinderGeometry(0.8, 1, 1, 16), lit(cream, { roughness: 0.37 }), columns);
    instances(scene, new THREE.CylinderGeometry(1, 1, 1, 16), lit(color("line-gold"), { metalness: 0.42 }), caps);
    const cube = new THREE.BoxGeometry(1, 1, 1);
    instances(scene, cube, lit(cream), corridor);
    // Repeated half arches with a second fine inlay, like a glazed arcade.
    const arches: Item[] = [];
    for (let i = 0; i <= 18; i++) {
      const p = rail.getPointAt(i / 18);
      const dir = rail.getTangentAt(i / 18);
      arches.push([p.x, floor, p.z, 8.4, 8.4, 5, undefined, Math.atan2(dir.x, dir.z)]);
    }
    instances(scene, new THREE.TorusGeometry(1, 0.034, 10, 56, Math.PI), lit(cream), arches);
    instances(scene, new THREE.TorusGeometry(0.947, 0.007, 6, 56, Math.PI), lit(red, { metalness: 0.46 }), arches);
    instances(scene, cube, flat(cream, { transparent: true, opacity: 0.28 }), beams);
    instances(scene, cube, flat(cream), panels);
    const mat = new THREE.PlaneGeometry(1, 1);
    instances(scene, mat, flat(cream), mats);
    instances(scene, new THREE.BoxGeometry(1, 1, 1).rotateZ(Math.PI / 4), lit(cream, { roughness: 0.4 }), prints);
    ribbon(scene, rail, flat(red, { side: THREE.DoubleSide, transparent: true, opacity: 0.56 }), 0.95, () => floor + 0.008);
    ribbon(scene, rail, flat(stone, { side: THREE.DoubleSide }), 0.86, () => floor + 0.011);
    for (const [i, { group: station }] of stations.entries()) {
      const { x, z } = station.position;
      const w = i ? 4.18 : 4.38;
      const d = i ? 2.6 : 2.91;
      const plinth = box(station, lit(cream, { roughness: 0.27 }), w, 0.48, d, 0, -0.247, 0);
      const edges = new THREE.EdgesGeometry(plinth.geometry);
      const frame = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: cream }));
      frame.position.copy(plinth.position);
      frame.scale.set(1.033, 1.11, 1.05);
      station.add(frame);
      if (i) orb(station, flat(red), 0.092, -w * 0.4, 0.058, d * 0.36);
      brush.shadow(scene, x, floor + 0.016, z, w * 3.6, d * 3.6, 0.48, cream.clone().lerp(red, 0.19));
      brush.shadow(scene, x, floor + 0.021, z, w * 1.06, d * 1.12, 0.34, ink); // a tight contact shadow seats the plinth
    }
    // Home's motif: two interlocked bands over the Home plinth (absent without Home).
    const homeStation = stations.find((s) => s.id === "home")?.group;
    let bands: THREE.Group | undefined;
    if (homeStation) {
      const home = group(homeStation, 0, 1.54, 0);
      home.name = "landmark";
      bands = group(home);
      bands.rotation.z = -0.29;
      // Two wedding bands, tilted through one another. A ruby sits in a silver setting.
      const platinum = lit(cream, { roughness: 0.18, metalness: 0.82 });
      const enamel = lit(red, { roughness: 0.19, metalness: 0.35 });
      for (const side of [-1, 1]) {
        const band = group(bands, side * 0.48, side * 0.12, 0);
        band.rotation.set(side * 0.42, side * 0.55, 0);
        mesh(band, new THREE.TorusGeometry(0.79, 0.096, 16, 80), side > 0 ? platinum : enamel);
        mesh(band, new THREE.TorusGeometry(0.79, 0.015, 8, 80), side > 0 ? enamel : platinum, 0, 0, 0.096);
        if (side > 0) {
          mesh(band, new THREE.CylinderGeometry(0.21, 0.09, 0.17, 8), platinum, 0, 0.92);
          mesh(band, new THREE.OctahedronGeometry(0.23), enamel, 0, 1.05).scale.y = 0.74;
        }
      }
      brush.shadow(homeStation, 0, 0.017, 0, 3.55, 2.32, 0.53);
    }
    // Surroundings: pendant lamps with soft light cones, wire sculptures on small plinths, benches, dust in the light.
    const random = seeded(4049);
    const near = (p: THREE.Vector3, gap: number) => stations.some(({ group: { position: s } }) => (p.x - s.x) ** 2 + (p.z - s.z) ** 2 < gap * gap);
    const cables: THREE.Vector3[] = [];
    const bulbs: Item[] = [], cones: Item[] = [], benches: Item[] = [], pedestals: Item[] = [];
    const sculptures: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const p = rail.getPointAt(t);
      const tangent = rail.getTangentAt(t);
      const side = v(-tangent.z, 0, tangent.x);
      const yaw = Math.atan2(tangent.x, tangent.z);
      for (const sign of [-1, 1]) {
        const lamp = p.clone().addScaledVector(side, sign * 5.6);
        cables.push(v(lamp.x, 9.2, lamp.z), v(lamp.x, 6.35, lamp.z));
        bulbs.push([lamp.x, 6.2, lamp.z, 0.16, 0.16, 0.16]);
        cones.push([lamp.x, 3.0, lamp.z, 1.7, 6.3, 1.7]);
      }
      if (i % 2 === 1 && !near(p, 5)) {
        const bench = p.clone().addScaledVector(side, (i % 4 === 1 ? 1 : -1) * 3.1);
        benches.push([bench.x, floor + 0.42, bench.z, 2.3, 0.1, 0.62, cream, yaw], [bench.x, floor + 0.2, bench.z, 2.0, 0.4, 0.36, silver, yaw]);
      }
      if (i % 4 === 2) {
        const spot = p.clone().addScaledVector(side, (i % 8 === 2 ? -1 : 1) * 8.2);
        pedestals.push([spot.x, floor + 0.55, spot.z, 0.95, 1.1, 0.95, silver, yaw]);
        sculptures.push(spot);
      }
    }
    scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cables), new THREE.LineBasicMaterial({ color: cream, transparent: true, opacity: 0.55 })));
    instances(scene, new THREE.SphereGeometry(1, 12, 8), flat(cream), bulbs);
    instances(scene, new THREE.ConeGeometry(1, 1, 24, 1, true), flat(cream, {
      map: brush.fade, transparent: true, opacity: 0.11, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }), cones);
    instances(scene, new THREE.BoxGeometry(1, 1, 1), lit(new THREE.Color(1, 1, 1)), [...benches, ...pedestals]);
    const forms = [new THREE.IcosahedronGeometry(0.55, 1), new THREE.TorusGeometry(0.45, 0.14, 6, 18), new THREE.OctahedronGeometry(0.6, 0), new THREE.TorusKnotGeometry(0.36, 0.1, 48, 6)];
    const wire = new THREE.LineBasicMaterial({ color: cream, transparent: true, opacity: 0.8 });
    const turning = sculptures.map((spot, i) => {
      const form = new THREE.LineSegments(new THREE.WireframeGeometry(forms[i % forms.length]), wire);
      form.position.set(spot.x, floor + 1.75, spot.z);
      scene.add(form);
      if (i % 3 === 1) orb(form, flat(red), 0.07, 0.5, 0.2, 0.1);
      return form;
    });
    const dust = drift(scene, 260, cream, 0.07, 0.7, brush.mask,
      () => { const p = rail.getPointAt(random()); return v(p.x + (random() - 0.5) * 20, floor + random() * 8, p.z + (random() - 0.5) * 8); },
      (p, i, t, out) => { out.set(p.x + Math.sin(t * 0.23 + i) * 0.6, floor + ((p.y - floor + t * 0.06 * (1 + i % 3)) % 8), p.z + Math.cos(t * 0.19 + i * 1.3) * 0.5); }, true);
    landmarks(byId(stations), color, brush, "d_elegant", { edge: "text", paper: "surface", ink: "text-muted", detail: "text-muted" });
    const breeze = scenery(scene, stations, framing, "d_elegant", color, brush);
    return (t) => {
      breeze(t);
      if (bands) bands.rotation.y = 0.32 * Math.sin(t * 0.32);
      turning.forEach((form, i) => { form.rotation.set(0.3 * Math.sin(t * 0.2 + i), t * (0.18 + i % 3 * 0.05), 0); });
      dust(t);
    };
  },
};
