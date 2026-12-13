import { scenery } from "./scenery";
import * as THREE from "three";
import { byId, drift, flat, flock, group, heart, instances, landmarks, lit, mesh, points, ring, seeded, v } from "./kit";
import type { Item } from "./kit";
import type { Framing, Point, WorldDef } from "./types";

const stops: Point[] = [[0, 0.1, 0], [13, 1.4, -24], [11, 5.2, -51], [3, 0.5, -77], [-28, 4, -100]];
const framing: Framing = {
  phone: [
    [0.488, 9.008, 0.767, 0.354, 0.693, 0.422],
    [0.376, 8.157, 0.396, 0.354, 0.386, 0.517],
    [0.577, 9.009, 0.154, 0.369, 0.712, 0.48],
    [0.339, 7.878, 0.707, 0.373, 0.805, 0.477],
    [0.501, 8.297, 0.397, 0.359, 0.803, 0.488],
  ],
  laptop: [
    [0.823, 7.53, 0.4, 0.359, 0.954, 0.758],
    [0.974, 6.343, 0.03, 0.281, 0.964, 0.997],
    [0.754, 7.2, 0.532, 0.359, 1.052, 0.857],
    [0.721, 6.068, 0.453, 0.363, 0.708, 0.99],
    [0.837, 6.948, -0.03, 0.343, 0.35, 0.946],
  ],
};

export const world: WorldDef = {
  stops, framing, horizon: "card-bg", fogDensity: 0.014,
  build({ scene, stations, rail, color, brush, preset }) {
    const random = seeded(1009);
    const rose = color("accent"), pearl = color("card-bg"), plum = color("card-text");
    const rock = new THREE.CylinderGeometry(1, 0.4, 1, 11, 2);
    const crown = new THREE.CylinderGeometry(1, 0.97, 0.14, 32);
    // Slot i's island: the stations that exist take the first slots.
    const islands = stops.slice(0, stations.length).map(([x, y, z], i) => [x, y, z, i ? 2.43 : 2.2, i ? 1.05 : 1.3, i ? 1.85 : 1.8]);
    const pastel = Array.from({ length: 5 }, (_, i) => color("slot-" + i));
    const layers = [
      [1, 0.88, 0.29, 0.16], [0.88, 0.72, 0.34, 0.45], [0.72, 0.57, 0.14, 0.28], [0.57, 0.29, 0.23, 0.63],
    ];
    const strata = layers.map(([top, bottom]) => new THREE.CylinderGeometry(top, bottom, 1, 11));
    stations.forEach(({ group: station }, i) => {
      const [, , , w, h, d] = islands[i];
      let depth = 0.13;
      strata.forEach((geometry, band) => {
        const [, , portion, shade] = layers[band];
        const layer = mesh(station, geometry, lit(pastel[i].clone().lerp(plum, shade), { flatShading: true }),
          0, -depth - h * portion / 2, 0);
        layer.scale.set(w, h * portion, d);
        layer.rotation.y = 0.17;
        depth += h * portion;
      });
      mesh(station, crown, lit(pastel[i].clone().lerp(color("text"), 0.37)), 0, -0.075, 0).scale.set(w, 1, d);
      const lip = ring(station, 1, pearl, 0.92);
      lip.scale.set(w * 0.98, 1, d * 0.98);
      brush.glow(scene, rose, 0.51, station.position.x, station.position.y - 1.34, station.position.z, 6.7, 2.1, false);
    });
    if (stations.length > 1) { // the bridge arches between neighbouring stations
      const path = Array.from({ length: 161 }, (_, i) => {
        const t = i / 160;
        return rail.getPoint(t).add(v(0, -0.04 + 0.82 * Math.sin(Math.PI * t * (stations.length - 1)) ** 2, 0));
      });
      const bridge = new THREE.CatmullRomCurve3(path);
      // Keep the bridge legible in the bright cloud bank without outshining the glass heart.
      mesh(scene, new THREE.TubeGeometry(bridge, 160, 0.065, 5), flat(pearl.clone().lerp(rose, 0.38)));
      mesh(scene, new THREE.TubeGeometry(bridge, 160, 0.17, 5), // Codex review 8: a narrower, fainter glow
        flat(rose, { transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
      instances(scene, new THREE.IcosahedronGeometry(1, 0), lit(pearl), path.filter((_, i) => i % 4 === 2).map((p): Item =>
        [p.x, p.y - 0.12, p.z, 0.12, 0.23, 0.12, rose]));
    }
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < 6; i++) {
        const x = (i - 3) * (10 + layer * 4) + (random() - 0.5) * 12;
        const z = 5 - layer * 33 - random() * 18;
        const y = -5 + layer * 1.7 + random() * 2.1;
        const cloud = brush.glow(scene, i % 3 ? pearl : rose, 0.58, x, y, z, 19 + layer * 7, 3.4 + layer * 1.8, false, true);
        cloud.material.fog = layer < 2;
      }
    }
    const crystals = islands.flatMap(([x, y, z, w]): Item[] => [
      [x - w * 0.73, y + 0.18, z - 0.45, 0.18, 0.52, 0.17, pearl, 0.22],
      [x - w * 0.83, y + 0.09, z - 0.26, 0.12, 0.31, 0.12, rose, -0.3],
      [x + w * 0.75, y + 0.12, z - 0.53, 0.14, 0.38, 0.18, color("accent-text"), 0.16],
    ]);
    const pendants = islands.flatMap(([x, y, z, w, h, d], i): Item[] => [
      [x - w * 0.33, y - h * 0.87, z + d * 0.53, 0.14, 0.39, 0.15, pastel[i]],
      [x + w * 0.30, y - h * 0.87, z + d * 0.48, 0.09, 0.24, 0.1, rose],
      [x + w * 0.66, y - h * 0.44, z + d * 0.40, 0.10, 0.25, 0.12, pastel[i]],
    ]);
    instances(scene, new THREE.OctahedronGeometry(1), lit(color("text"), {
      emissive: rose, emissiveIntensity: 0.18,
    }), [...crystals, ...pendants]);
    const lanterns = islands.flatMap(([x, y, z, w, , d], i): Item[] => [
      [x - w * 0.57, y + 0.22, z + d * 0.55, 0.13, 0.19, 0.13, pastel[i]],
      [x + w * 0.56, y + 0.29, z - d * 0.6, 0.15, 0.22, 0.15, rose],
    ]);
    instances(scene, new THREE.BoxGeometry(1, 1, 1), lit(plum), lanterns.map(([x, y, z]): Item =>
      [x, y - 0.13, z, 0.06, 0.27, 0.06]));
    instances(scene, new THREE.IcosahedronGeometry(1, 1), flat(color("text")), lanterns);
    const distant = Array.from({ length: 15 }, (_, i): Item => {
      const side = i % 2 ? 1 : -1;
      const scale = 0.65 + random() * 1.5;
      return [7 + side * (10 + random() * 28), -2.5 - random() * 8 - (i === 12 ? 5 : 0), 4 - random() * 122,
        scale, scale * (0.38 + random() * 0.65), scale * (0.67 + random() * 0.55), pastel[i % 5], random()];
    });
    instances(scene, rock, lit(rose, { flatShading: true }), distant);
    instances(scene, crown, lit(color("text")), distant.map(([x, y, z, w, h, d, tint]): Item =>
      [x, y + h / 2, z, w, h * 0.65, d, tint]));
    const floating = group(scene);
    for (let i = 0; i < 10; i++) {
      const size = 0.44 + random() * 1.9;
      brush.glow(floating, pastel[i % 5], 0.65, (random() - 0.5) * 54, random() * 11 - 3, -random() * 102, size);
    }
    points(floating, Array.from({ length: preset.particles.count }, () =>
      v((random() - 0.5) * 75, random() * 13 - 3, 8 - random() * 120)), rose, 0.29, 0.64, brush.mask);
    // Home's motif: a glass heart over the Home station (absent without Home).
    const homeStation = stations.find((s) => s.id === "home")?.group;
    const home = homeStation && group(homeStation, 0, 1.68, 0);
    if (homeStation && home) {
      home.name = "landmark";
      const glass = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { tint: { value: rose }, highlight: { value: pearl }, core: { value: plum } },
        vertexShader: `
      varying vec3 normalV;
      varying vec3 viewV;
      void main() {
        vec4 positionV = modelViewMatrix * vec4(position, 1.);
        normalV = normalMatrix * normal;
        viewV = -positionV.xyz;
        gl_Position = projectionMatrix * positionV;
      }`,
        fragmentShader: `
      uniform vec3 tint, highlight, core;
      varying vec3 normalV;
      varying vec3 viewV;
      void main() {
        vec3 n = normalize(normalV);
        float rim = pow(1. - max(dot(n, normalize(viewV)), 0.), 1.8);
        float key = pow(max(dot(n, normalize(vec3(-.45,.75,.8))), 0.), 12.);
        gl_FragColor = vec4(mix(mix(core,tint,.59), highlight, clamp(rim + key * .74, 0., 1.)), .62 + rim * .36); // a clear centre, a defined rim
        #include <colorspace_fragment>
      }`,
      });
      heart(home, glass, 1.16);
      const charm = heart(home, lit(pearl, { metalness: 0.34, roughness: 0.16 }), 0.39);
      charm.position.set(0, 0.06, 0.28);
      brush.glow(home, pearl, 0.46, 0, 0, 0.32, 1.7);
      const halo = brush.glow(homeStation, rose, 0.46, 0, 1.68, -0.55, 4.2, 3.5);
      halo.renderOrder = -1;
      brush.shadow(homeStation, 0, 0.024, 0, 3.6, 2.5);
    }
    // Surroundings: trees on every island, light falling from the islands, sky-lanterns, petals, birds.
    const trunks: Item[] = [], canopies: Item[] = [];
    const treeSpots = [[-0.86, -0.32, 0.62], [0.84, -0.42, 0.55], [-0.7, 0.62, 0.5], [0.2, -0.9, 0.58]];
    islands.forEach(([x, y, z, w, , d], i) => {
      for (const [ax, az, scale] of treeSpots) {
        const tx = x + ax * w * 0.82, tz = z + az * d * 0.82;
        trunks.push([tx, y + 0.22 * scale, tz, 0.07 * scale, 0.46 * scale, 0.07 * scale, plum.clone().lerp(pearl, 0.45)]);
        canopies.push([tx, y + 0.62 * scale, tz, 0.34 * scale, 0.3 * scale, 0.34 * scale, pastel[(i + 2) % 5].clone().lerp(pearl, 0.35)]);
        canopies.push([tx + 0.12 * scale, y + 0.8 * scale, tz - 0.06, 0.22 * scale, 0.2 * scale, 0.22 * scale, pastel[(i + 3) % 5].clone().lerp(pearl, 0.45)]);
      }
    });
    distant.forEach(([x, y, z, w, h], i) => {
      canopies.push([x - w * 0.3, y + h * 0.62, z, w * 0.3, w * 0.27, w * 0.3, pastel[(i + 1) % 5].clone().lerp(pearl, 0.4)]);
      canopies.push([x + w * 0.25, y + h * 0.58, z + w * 0.2, w * 0.22, w * 0.2, w * 0.22, pastel[(i + 3) % 5].clone().lerp(pearl, 0.4)]);
    });
    const white = new THREE.Color(1, 1, 1); // instance tints carry the token colours
    instances(scene, new THREE.CylinderGeometry(1, 1, 1, 6), lit(white), trunks);
    instances(scene, new THREE.IcosahedronGeometry(1, 1), lit(white, { flatShading: true, emissive: rose, emissiveIntensity: 0.12 }), canopies);
    // Soft light falling from under each island, fading into the clouds.
    instances(scene, new THREE.CylinderGeometry(1, 1.5, 1, 20, 1, true), flat(rose, {
      map: brush.fade, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }), islands.map(([x, y, z, w, h]): Item => [x, y - h * 1.1 - 2.6, z, w * 0.22, 5, w * 0.22]));
    // Sky-lanterns rising slowly from below the islands and wrapping around.
    const riseLanterns = drift(scene, 46, color("accent-text").clone().lerp(pearl, 0.3), 0.95, 1, brush.mask,
      () => v((random() - 0.5) * 60 + 6, random() * 18 - 9, 6 - random() * 112),
      (p, i, t, out) => { out.set(p.x + Math.sin(t * 0.4 + i) * 0.5, -9 + ((p.y + 9 + t * (0.32 + (i % 5) * 0.05)) % 18), p.z); }, true);
    // Petals drifting on a light wind.
    const petals = drift(scene, 160, rose.clone().lerp(pearl, 0.3), 0.16, 0.85, brush.mask,
      () => v((random() - 0.5) * 70, random() * 10 - 2, 8 - random() * 115),
      (p, i, t, out) => { out.set(-35 + ((p.x + 35 + t * (0.55 + (i % 4) * 0.12)) % 70), p.y + Math.sin(t * 0.9 + i) * 0.5 - ((t * 0.05 * (1 + i % 3)) % 3), p.z + Math.cos(t * 0.7 + i) * 0.4); });
    const birdsNear = flock(scene, { count: 11, center: v(8, 1, -30), radius: 11, height: 6.5, tint: plum, seed: 41 });
    const birdsFar = flock(scene, { count: 9, center: v(-6, 3, -82), radius: 14, height: 8, tint: plum, seed: 43, speed: 0.12 });
    landmarks(byId(stations), color, brush, "a_dreamy", { edge: "accent", paper: "card-bg", ink: "card-text", detail: "accent" });
    const breeze = scenery(scene, stations, framing, "a_dreamy", color, brush);
    return (t) => {
      breeze(t);
      riseLanterns(t);
      petals(t);
      birdsNear(t);
      birdsFar(t);
      if (home) {
        home.position.y = 1.68 + Math.sin(t * 1.5) * 0.13;
        home.rotation.y = -0.29 + Math.sin(t * 0.7) * 0.21;
        home.rotation.z = -0.11;
      }
      floating.position.y = Math.sin(t * 0.35) * 0.28;
    };
  },
};
