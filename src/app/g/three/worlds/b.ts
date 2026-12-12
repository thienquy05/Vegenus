import * as THREE from "three";
import { byId, flat, group, instances, landmarks, lit, mesh, orb, points, ribbon, ring, seeded, v } from "./kit";
import type { Item } from "./kit";
import type { Framing, Point, WorldDef } from "./types";

const minor = 64;
const major = 90;
const arc = 1.34;
const orbitAngle = (t: number) => arc * (t - 0.5) + 0.09 * t ** 6;
const center = v(-22, 0, -55);
const onOrbit = (angle: number) => v(center.x + minor * Math.cos(angle), 0, center.z - major * Math.sin(angle));
const altitude = (t: number) => 7 * Math.sin(Math.PI * t * 2) ** 2 + 2 * t;
const stops: Point[] = Array.from({ length: 5 }, (_, i) => onOrbit(orbitAngle(i / 4)).setY(altitude(i / 4)).toArray());
const star = center.clone().add(v(0, 43, -Math.sqrt(major ** 2 - minor ** 2)));
const framing: Framing = {
  phone: [
    [0.322, 8.355, -0.301, 0.417, 0.237, 0.436],
    [0.48, 9.818, -0.336, 0.429, 0.365, 0.414],
    [0.433, 8.6, -0.418, 0.361, 0.487, 0.467],
    [0.551, 8.724, -0.884, 0.368, 0.845, 0.516],
    [0.541, 9.237, -0.908, 0.346, 0.768, 0.503],
  ],
  laptop: [
    [0.82, 6.45, -0.53, 0.312, 1.142, 1.104],
    [0.953, 7.509, -0.729, 0.344, 1.092, 0.968],
    [0.666, 6.68, -0.854, 0.284, 0.996, 1.059],
    [0.688, 7.4, -0.772, 0.314, 1.134, 0.962],
    [1.004, 6.685, -0.315, 0.338, 1.126, 1.155],
  ],
};

// The board's ellipse through all 5 slots. With n stations the rail is the same ellipse from slot 0 to slot n - 1
// (rail time t covers slot 0 to slot n - 1, so station i sits at t = i / (n - 1), exactly where the board puts it for n = 5).
class Orbit extends THREE.Curve<THREE.Vector3> {
  private reach: number;
  constructor(n: number) {
    super();
    this.reach = Math.max(0, n - 1) / 4;
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const u = t * this.reach;
    return target.copy(onOrbit(orbitAngle(u))).setY(altitude(u));
  }
  getTangent(t: number, target = new THREE.Vector3()) {
    const angle = orbitAngle(t * this.reach);
    return target.set(-minor * Math.sin(angle), 0, -major * Math.cos(angle)).normalize();
  }
}

type Look = [THREE.Color, THREE.Color, THREE.Color, THREE.Color, number, number];

export const world: WorldDef = {
  stops, framing, horizon: "bg", fogDensity: 0.013, star,
  orbitRail: (n) => new Orbit(n),
  build({ scene, stations, rail, color, brush, preset }) {
    const random = seeded(2039);
    const blue = color("line"), gold = color("accent"), stars = color("text"), navy = color("bg");
    const orbit = group(scene, center.x, -0.56, center.z);
    ring(orbit, 1, blue, 0.23).scale.set(minor, 1, major);
    ribbon(scene, rail, flat(blue, { side: THREE.DoubleSide }), 0.105, (p) => p.y - 0.56);
    orb(scene, flat(gold, { fog: false }), 2.8, star.x, star.y, star.z);
    const glow = brush.glow(scene, gold, 0.94, star.x, star.y, star.z + 0.05, 30);
    glow.material.fog = false;
    const fields: [THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>, number][] = [];
    for (let layer = 0; layer < 3; layer++) {
      const field = points(scene, Array.from({ length: preset.particles.count * 2 }, () =>
        v((random() - 0.5) * (215 - layer * 23), (random() - 0.42) * (90 - layer * 15),
          15 - layer * 35 - random() * 76)),
      layer === 2 ? gold : stars, 0.10 + layer * 0.067, 0.53 + layer * 0.12, brush.mask);
      field.material.fog = false;
      fields.push([field, field.material.opacity]);
    }
    brush.glow(scene, blue, 0.38, 17, 10, -85, 104, 41, false).material.fog = false;
    // Planets (round 3): a procedural surface per station (banded gas, marbled cloud or ice with caps),
    // a soft terminator towards the star, an atmosphere that glows on the sunlit limb, banded rings
    // that take the planet's shadow. All colours come from the theme tokens.
    const noise = `
      float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }`;
    const surface = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        c0: { value: new THREE.Color() }, c1: { value: new THREE.Color() }, c2: { value: new THREE.Color() }, atmo: { value: new THREE.Color() },
        light: { value: v(0, 1, 0) }, kind: { value: 0 }, seed: { value: 0 }, spin: { value: 0 },
      }]),
      fog: true,
      vertexShader: `
        #include <fog_pars_vertex>
        varying vec3 normalV, localV, viewV;
        void main() {
          localV = normalize(position);
          normalV = normalMatrix * normal;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
          viewV = -mvPosition.xyz;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform vec3 c0, c1, c2, atmo, light;
        uniform float kind, seed, spin;
        varying vec3 normalV, localV, viewV;
        ${noise}
        void main() {
          vec3 p = localV;
          float cs = cos(spin), sn = sin(spin);
          p.xz = mat2(cs, -sn, sn, cs) * p.xz;
          vec3 s = p + seed;
          float warp = fbm(s * 2.2);
          vec3 col;
          if (kind < .5) {
            float lat = p.y + (warp - .5) * .2;
            float band = .5 + .5 * sin(lat * 17. + fbm(vec3(lat * 5., s.xz)) * 4.5);
            float fine = fbm(vec3(lat * 34., s.x * 2., s.z * 2.));
            col = mix(c2, c1, smoothstep(.12, .88, band));
            col = mix(col, c0, smoothstep(.5, .85, fine) * .75);
            float storm = length((p - normalize(vec3(.62, -.3, .72))) * vec3(1., 2.3, 1.));
            col = mix(col, mix(c0, c1, .35), smoothstep(.2, .07, storm));
          } else if (kind < 1.5) {
            float m = fbm(s * 2.8 + warp * 2.6);
            col = mix(c2, c1, smoothstep(.28, .64, m));
            col = mix(col, c0, smoothstep(.6, .78, m));
          } else {
            float m = fbm(s * 3.6);
            col = mix(c1, c2, smoothstep(.32, .74, m) * .7);
            col = mix(col, c0, smoothstep(.68, .84, abs(p.y) + (m - .5) * .3));
          }
          vec3 n = normalize(normalV), l = normalize((viewMatrix * vec4(light, 0.)).xyz), e = normalize(viewV);
          float ndl = dot(n, l);
          float day = smoothstep(-.14, .42, ndl);
          float fresnel = pow(1. - max(dot(n, e), 0.), 2.4);
          vec3 shade = col * (.075 + 1.12 * day * (.32 + .68 * max(ndl, 0.)));
          shade += atmo * fresnel * (.06 + .75 * smoothstep(-.3, .45, ndl));
          gl_FragColor = vec4(shade, 1.);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const limb = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { tint: { value: new THREE.Color() }, light: { value: v(0, 1, 0) } },
      vertexShader: `
        varying vec3 normalV, viewV;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.);
          viewV = -p.xyz;
          normalV = normalMatrix * normal;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform vec3 tint, light;
        varying vec3 normalV, viewV;
        void main() {
          vec3 n = normalize(normalV);
          float rim = pow(1. - max(dot(n, normalize(viewV)), 0.), 3.2);
          float side = smoothstep(-.4, .5, dot(n, normalize((viewMatrix * vec4(light, 0.)).xyz)));
          float haze = exp(-.00032 * dot(viewV, viewV));
          gl_FragColor = vec4(tint, rim * (.1 + .85 * side) * haze);
          #include <colorspace_fragment>
        }`,
    });
    const ringSurface = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        c0: { value: new THREE.Color() }, c1: { value: new THREE.Color() }, light: { value: v(0, 1, 0) },
        centre: { value: v(0, 0, 0) }, radius: { value: 1 }, inner: { value: 1 }, outer: { value: 2 }, seed: { value: 0 },
      },
      vertexShader: `
        varying vec3 worldV; varying float r;
        void main() {
          r = length(position.xy);
          vec4 w = modelMatrix * vec4(position, 1.);
          worldV = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `
        uniform vec3 c0, c1, light, centre;
        uniform float radius, inner, outer, seed;
        varying vec3 worldV; varying float r;
        ${noise}
        void main() {
          float t = (r - inner) / (outer - inner);
          float bands = .45 + .55 * noise(vec3(t * 38. + seed, seed, 0.));
          float gap = 1. - .85 * smoothstep(.035, 0., abs(t - .63));
          float edge = smoothstep(0., .06, t) * smoothstep(1., .9, t);
          vec3 l = normalize(light);
          vec3 oc = worldV - centre;
          float b = dot(oc, l), h = b * b - dot(oc, oc) + radius * radius;
          float shadow = b < 0. ? mix(1., .18, smoothstep(-.04, .04, h / (radius * radius))) : 1.;
          vec3 col = mix(c1, c0, smoothstep(.2, .9, bands)) * shadow;
          gl_FragColor = vec4(col, bands * gap * edge * .82);
          #include <colorspace_fragment>
        }`,
    });
    const spinning: [{ value: number }, number][] = [];
    // look: [light, mid, dark, atmosphere, kind (0 gas, 1 marbled, 2 ice), ring]
    function planet(parent: THREE.Object3D, look: Look, radius: number, x: number, y: number, z: number, seed: number, speed = 0.05) {
      const [c0, c1, c2, atmo, kind, ringed] = look;
      const body = mesh(parent, new THREE.SphereGeometry(radius, 64, 40), surface.clone(), x, y, z);
      const u = body.material.uniforms;
      u.c0.value = c0; u.c1.value = c1; u.c2.value = c2; u.atmo.value = atmo; u.kind.value = kind; u.seed.value = seed;
      const glow = mesh(parent, new THREE.SphereGeometry(radius * 1.05, 48, 32), limb.clone(), x, y, z);
      glow.material.uniforms.tint.value = atmo;
      const lights: THREE.Vector3[] = [u.light.value, glow.material.uniforms.light.value];
      let rings: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial> | undefined;
      if (ringed) {
        const tilt = group(parent, x, y, z);
        tilt.rotation.set(-Math.PI / 2 + 0.3, 0, 0.35);
        rings = mesh(tilt, new THREE.RingGeometry(radius * 1.2, radius * (1.2 + ringed), 160, 1), ringSurface.clone());
        const r = rings.material.uniforms;
        r.c0.value = c0; r.c1.value = c1.clone().lerp(c2, 0.4); r.seed.value = seed;
        r.inner.value = radius * 1.2; r.outer.value = radius * (1.2 + ringed);
        lights.push(r.light.value);
      }
      body.onBeforeRender = () => {
        body.getWorldPosition(lights[0]);
        lights[0].sub(star).negate();
        for (const light of lights.slice(1)) light.copy(lights[0]);
        if (rings) {
          const r = rings.material.uniforms;
          body.getWorldPosition(r.centre.value);
          r.radius.value = radius * body.getWorldScale(v(0, 0, 0)).x;
        }
      };
      spinning.push([u.spin, speed]);
      return body;
    }
    const rose = color("slot-1"), violet = color("slot-4"), deep = color("slot-0"), mint = color("success"), ink = color("art-ink");
    // Per slot; the banded ring is Together's, wherever Together sits on the rail.
    const looks: Look[] = [
      [stars.clone().lerp(blue, 0.35), deep.clone().lerp(blue, 0.3), navy.clone().lerp(deep, 0.45), blue, 0, 0],
      [color("danger"), rose, violet.clone().lerp(navy, 0.45), rose.clone().lerp(stars, 0.3), 1, 0],
      [gold, ink.clone().lerp(rose, 0.25), violet.clone().lerp(navy, 0.3), gold, 0, 0],
      [stars, mint.clone().lerp(blue, 0.35), deep.clone().lerp(navy, 0.5), mint, 2, 0],
      [blue.clone().lerp(stars, 0.3), violet, navy.clone().lerp(violet, 0.25), violet.clone().lerp(blue, 0.5), 1, 0],
    ];
    stations.forEach(({ id, group: station }, i) => {
      const r = i === 3 ? 1.5 : 1.68; // round planets (no longer squashed) stay inside the framing's one-third rule
      const look = looks[i];
      if (id === "together") look[5] = 0.17;
      planet(group(station, 0, 0.03, 0), look, r, 0, 0.2 - r, 0, 3.1 + i * 7.3, 0.035 + i * 0.008);
      if (id !== "zodiac" && !look[5]) { // thin orbit lines where a planet has no ring (the dome sits on Zodiac's)
        const bands = group(station, 0, -1.35, 0);
        bands.rotation.set(0.26, 0, -0.29 + i * 0.07);
        ring(bands, 2.0, look[3], 0.7);
        ring(bands, i === 3 ? 2.34 : 2.22, look[3], 0.42, 0.21);
      }
    });
    // Home's motif: two small planets circling each other over the Home station (absent without Home).
    const homeStation = stations.find((s) => s.id === "home")?.group;
    let twins: THREE.Group | undefined;
    if (homeStation) {
      const pair = group(homeStation, 0, 1.16, 0);
      pair.name = "landmark";
      pair.rotation.z = -0.23;
      const track = group(pair);
      track.rotation.x = 0.60;
      ring(track, 1.71, stars, 0.55, 0.17); // Codex review 8: the orbit is a guide behind the planets
      twins = group(track);
      planet(twins, [stars.clone().lerp(blue, 0.3), deep.clone().lerp(blue, 0.4), navy.clone().lerp(deep, 0.5), blue, 1, 0], 0.67, -0.87, 0.12, 0.57, 41, 0.12);
      planet(twins, [gold, ink, violet.clone().lerp(navy, 0.4), gold, 0, 0.55], 0.42, 0.97, -0.03, -0.65, 57, 0.16);
    }
    // Surroundings: an asteroid belt outside the orbit, moons around every planet, comets.
    const belt = group(scene, center.x, -1.2, center.z);
    const rocks = Array.from({ length: 520 }, (): Item => {
      const angle = random() * Math.PI * 2;
      const spread = 1.12 + random() * 0.2;
      const size = 0.12 + random() ** 3 * 0.85;
      return [Math.cos(angle) * minor * spread, (random() - 0.5) * 3.2, Math.sin(angle) * major * spread,
        size, size * (0.6 + random() * 0.5), size * (0.7 + random() * 0.4), stars.clone().lerp(navy, 0.35 + random() * 0.3), random() * 6];
    });
    instances(belt, new THREE.IcosahedronGeometry(1, 0), lit(new THREE.Color(1, 1, 1), { flatShading: true }), rocks);
    const moonSet = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 12), lit(new THREE.Color(1, 1, 1), { emissive: blue, emissiveIntensity: 0.35 }), stations.length * 2);
    moonSet.frustumCulled = false;
    scene.add(moonSet);
    const moons = stations.flatMap(({ group: station }, i) => [0, 1].map((k) => ({
      station, radius: 2.9 + k * 1.1, size: 0.1 + ((i + k) % 3) * 0.045, speed: 0.32 - k * 0.12, phase: i * 1.7 + k * 2.4,
      tilt: 0.35 + k * 0.3, tint: [stars, gold, blue][(i + k) % 3].clone().lerp(stars, 0.6).multiplyScalar(1.6),
    })));
    moons.forEach((moon, i) => moonSet.setColorAt(i, moon.tint));
    const comets = Array.from({ length: 3 }, (_, i) => {
      const tail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 28 }, () => v(0, 0, 0))),
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      const colors = Array.from({ length: 28 }, (_, k) => stars.clone().multiplyScalar((1 - k / 27) ** 1.6).toArray()).flat();
      tail.geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      tail.frustumCulled = false;
      scene.add(tail);
      const head = brush.glow(scene, stars, 0.95, 0, 0, 0, 1.3);
      head.material.fog = false;
      return { tail, head, from: v(-120 + i * 70, 48 - i * 9, -150 - i * 25), dir: v(1, -0.32, 0.18 + i * 0.1).normalize(), period: 17 + i * 6, offset: i * 7 };
    });
    const object = new THREE.Object3D();
    landmarks(byId(stations), color, brush, { edge: "line", paper: "text", ink: "bg", detail: "accent" });
    return (t) => {
      if (twins) twins.rotation.y = -0.22 + t * preset.idle.speed * 0.18;
      for (const [spin, speed] of spinning) spin.value = t * speed;
      belt.rotation.y = t * 0.006;
      moons.forEach((moon, i) => {
        const a = moon.phase + t * moon.speed;
        object.position.copy(moon.station.position).add(v(Math.cos(a) * moon.radius, -1.3 + Math.sin(a) * moon.radius * Math.sin(moon.tilt), Math.sin(a) * moon.radius * Math.cos(moon.tilt)));
        object.scale.setScalar(moon.size);
        object.updateMatrix();
        moonSet.setMatrixAt(i, object.matrix);
      });
      moonSet.instanceMatrix.needsUpdate = true;
      for (const comet of comets) {
        const travel = ((t + comet.offset) % comet.period) / comet.period * 260;
        const position = comet.tail.geometry.attributes.position;
        for (let k = 0; k < 28; k++) {
          const p = comet.from.clone().addScaledVector(comet.dir, Math.max(0, travel - k * 0.55));
          position.setXYZ(k, p.x, p.y, p.z);
        }
        position.needsUpdate = true;
        comet.head.position.copy(comet.from).addScaledVector(comet.dir, travel);
      }
      fields.forEach(([field, base], i) => { field.material.opacity = base * (0.8 + 0.2 * Math.sin(t * (1.3 + i * 0.7) + i)); });
    };
  },
};
