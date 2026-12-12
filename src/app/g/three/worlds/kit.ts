import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { ColorOf, SectionId } from "./types";

export type { ColorOf };
export type ZodiacArt = Record<string, string[]>;
// x, y, z, scale x, y, z, tint, yaw
export type Item = [number, number, number, number, number, number, (THREE.Color | null)?, number?];
export type Brush = ReturnType<typeof brushes>;
type Parent = THREE.Object3D;

export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function context2d(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("A 2D canvas is needed");
  return ctx;
}

// The theme's colour tokens as three colours (read from the element's computed style, so a theme switch re-reads them).
export function palette(element: Element): ColorOf {
  const style = getComputedStyle(element);
  const cache = new Map<string, THREE.Color>();
  const ctx = context2d(document.createElement("canvas"));
  return (name) => {
    let found = cache.get(name);
    if (!found) {
      const token = style.getPropertyValue("--" + name).trim();
      const value = /^linear-gradient\(/.test(token) && /^slot-\d$/.test(name)
        ? token.match(/#[0-9a-f]{6}/i)?.[0] ?? ""
        : token;
      if (!CSS.supports("color", value)) throw new Error("Expected a colour token: " + name);
      // Canvas canonicalizes CSS colors; Three uses the RGB channels for its materials.
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      found = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      cache.set(name, found);
    }
    return found;
  };
}

export const mesh = <G extends THREE.BufferGeometry, M extends THREE.Material | THREE.Material[]>(
  parent: Parent, geometry: G, material: M, x = 0, y = 0, z = 0,
) => {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
};
export const group = (parent: Parent, x = 0, y = 0, z = 0) => {
  const object = new THREE.Group();
  object.position.set(x, y, z);
  parent.add(object);
  return object;
};
export const box = (parent: Parent, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) =>
  mesh(parent, new THREE.BoxGeometry(w, h, d), material, x, y, z);
export const rounded = (parent: Parent, material: THREE.Material, w: number, h: number, d: number, r: number, x: number, y: number, z: number) =>
  mesh(parent, new RoundedBoxGeometry(w, h, d, 4, r), material, x, y, z);
export const orb = (parent: Parent, material: THREE.Material, r: number, x: number, y: number, z: number) =>
  mesh(parent, new THREE.SphereGeometry(r, 36, 22), material, x, y, z);
export const flat = (color: THREE.ColorRepresentation | undefined, options?: THREE.MeshBasicMaterialParameters) =>
  new THREE.MeshBasicMaterial(color === undefined ? options : { color, ...options });
export const lit = (color: THREE.ColorRepresentation, options?: THREE.MeshStandardMaterialParameters) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.58, metalness: 0.04, ...options });
export const line = (parent: Parent, points: THREE.Vector3[], color: THREE.ColorRepresentation, { opacity = 1, dash = 0 } = {}) => {
  const props = { color, opacity, transparent: opacity < 1 };
  const material = dash
    ? new THREE.LineDashedMaterial({ ...props, dashSize: dash, gapSize: dash * 0.7 })
    : new THREE.LineBasicMaterial(props);
  const object = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
  if (dash) object.computeLineDistances();
  parent.add(object);
  return object;
};
export const ring = (parent: Parent, r: number, color: THREE.ColorRepresentation, opacity?: number, dash?: number) => line(parent,
  Array.from({ length: 97 }, (_, i) => v(r * Math.cos(i * Math.PI / 48), 0, r * Math.sin(i * Math.PI / 48))),
  color, { opacity, dash });

export function ribbon(parent: Parent, rail: THREE.Curve<THREE.Vector3>, material: THREE.Material, halfWidth: number, height: (point: THREE.Vector3, t: number) => number) {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= 160; i++) {
    const t = i / 160;
    const point = rail.getPoint(t);
    const direction = rail.getTangent(t);
    const side = v(-direction.z, 0, direction.x).normalize();
    for (const width of [-halfWidth, halfWidth]) {
      vertices.push(...point.clone().addScaledVector(side, width).setY(height(point, t)).toArray());
    }
    const n = i * 2;
    if (i) indices.push(n - 2, n - 1, n, n - 1, n + 1, n);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return mesh(parent, geometry, material);
}

export function heart(parent: Parent, material: THREE.Material, scale: number) {
  const shape = new THREE.Shape().moveTo(0, -0.77);
  shape.bezierCurveTo(-0.35, -0.46, -1, -0.08, -1, 0.43);
  shape.bezierCurveTo(-1, 1.04, -0.28, 1.15, 0, 0.63);
  shape.bezierCurveTo(0.28, 1.15, 1, 1.04, 1, 0.43);
  shape.bezierCurveTo(1, -0.08, 0.35, -0.46, 0, -0.77);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.24, steps: 1, curveSegments: 14, bevelEnabled: true,
    bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 3,
  });
  geometry.translate(0, 0, -0.12);
  const object = mesh(parent, geometry, material);
  object.scale.setScalar(scale);
  return object;
}

function canvasTexture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, textures: THREE.Texture[]) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  paint(context2d(canvas), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  textures.push(texture);
  return texture;
}

// A photo as a texture that fills a w × h face, cropped evenly (cover, centred).
export function cover(image: HTMLImageElement, w: number, h: number) {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  const ratio = image.naturalWidth / image.naturalHeight / (w / h); // > 1: wider than the face
  texture.repeat.set(Math.min(1, 1 / ratio), Math.min(1, ratio));
  texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
  texture.needsUpdate = true;
  return texture;
}

export function brushes(color: ColorOf, textures: THREE.Texture[]) {
  // Canvas alpha carries the gradient. Tinting the shared mask keeps every colour in the theme.
  const pale = [color("text"), color("card-bg")].sort((a, b) => b.r + b.g + b.b - a.r - a.g - a.b)[0];
  const rgb = (pale.getHexString(THREE.SRGBColorSpace).match(/../g) ?? []).map((x) => parseInt(x, 16)).join(" ");
  const mask = canvasTexture(64, 64, (ctx, w) => {
    const gradient = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    for (const [stop, alpha] of [[0, 1], [0.28, 0.75], [0.65, 0.17], [1, 0]]) {
      gradient.addColorStop(stop, `rgb(${rgb} / ${alpha})`);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, w);
  }, textures);
  let cloud: THREE.CanvasTexture | undefined;
  const cloudTexture = () => canvasTexture(128, 64, (ctx, w, h) => {
    for (const [x, y, radius] of [[21, 36, 19], [42, 31, 26], [64, 25, 24], [82, 33, 25], [105, 38, 18]]) {
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgb(${rgb} / .86)`);
      gradient.addColorStop(0.46, `rgb(${rgb} / .48)`);
      gradient.addColorStop(1, `rgb(${rgb} / 0)`);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    }
  }, textures);
  const thumbnail = canvasTexture(128, 160, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, color("card-bg").getStyle());
    gradient.addColorStop(1, color("text-muted").getStyle());
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = color("card-text").getStyle();
    ctx.lineWidth = 3;
    ctx.strokeRect(42, 62, 44, 36);
    ctx.beginPath();
    ctx.arc(72, 73, 3, 0, Math.PI * 2);
    ctx.moveTo(43, 93);
    ctx.lineTo(56, 79);
    ctx.lineTo(66, 90);
    ctx.lineTo(74, 84);
    ctx.lineTo(85, 94);
    ctx.stroke();
  }, textures);
  // Vertical fade (opaque at the top): light falls, beams and comet tails.
  const fade = canvasTexture(4, 128, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, `rgb(${rgb} / .9)`);
    gradient.addColorStop(0.35, `rgb(${rgb} / .35)`);
    gradient.addColorStop(1, `rgb(${rgb} / 0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  }, textures);
  return {
    mask, thumbnail, fade,
    keep: (texture: THREE.Texture) => textures.push(texture), // loaded images count towards the texture budget
    glow(parent: Parent, tint: THREE.ColorRepresentation, opacity: number, x: number, y: number, z: number, w: number, h = w, additive = true, cloudy = false) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: cloudy ? (cloud ??= cloudTexture()) : mask, color: tint, opacity, depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      }));
      sprite.position.set(x, y, z);
      sprite.scale.set(w, h, 1);
      parent.add(sprite);
      return sprite;
    },
    shadow(parent: Parent, x: number, y: number, z: number, width: number, depth: number, opacity = 0.32, tint: THREE.ColorRepresentation = color("map-shadow")) {
      const plane = mesh(parent, new THREE.PlaneGeometry(width, depth), flat(tint, {
        map: mask, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
      }), x, y, z);
      plane.rotation.x = -Math.PI / 2;
    },
  };
}

export function instances(parent: Parent, geometry: THREE.BufferGeometry, material: THREE.Material, items: Item[]) {
  const set = new THREE.InstancedMesh(geometry, material, items.length);
  const transform = new THREE.Object3D();
  items.forEach(([x, y, z, sx, sy, sz, tint, yaw = 0], i) => {
    transform.position.set(x, y, z);
    transform.rotation.y = yaw;
    transform.scale.set(sx, sy, sz);
    transform.updateMatrix();
    set.setMatrixAt(i, transform.matrix);
    if (tint) set.setColorAt(i, tint);
  });
  set.computeBoundingSphere();
  parent.add(set);
  return set;
}

export function points(parent: Parent, positions: THREE.Vector3[], color: THREE.ColorRepresentation, size: number, opacity: number, mask: THREE.Texture) {
  const cloud = new THREE.Points(new THREE.BufferGeometry().setFromPoints(positions), new THREE.PointsMaterial({
    color, size, opacity, map: mask, alphaTest: 0.035, transparent: true, depthWrite: false,
  }));
  parent.add(cloud);
  return cloud;
}

export type Station = { id: SectionId; group: THREE.Group };
export const byId = (stations: Station[]): Partial<Record<SectionId, THREE.Group>> =>
  Object.fromEntries(stations.map(({ id, group }) => [id, group]));

type Finish = { edge: string; paper: string; ink: string; detail: string };

// Each landmark goes on its section's station; a section that is not on the rail gets none.
export function landmarks(stations: Partial<Record<SectionId, THREE.Group>>, color: ColorOf, brush: Brush, finish: Finish) {
  const feature = (id: SectionId) => {
    const station = stations[id];
    if (!station) return undefined;
    const object = group(station);
    object.name = "landmark";
    return object;
  };
  const memories = feature("memories");
  const together = feature("together");
  const wishes = feature("guestbook");
  const edge = lit(color(finish.edge));
  const paper = lit(color(finish.paper));
  const ink = color(finish.ink);
  const accent = lit(color(finish.detail));
  if (memories) {
    const frames = [
      [-0.94, 1.18, 0.05, 0.33, 0.09, 0.93], [0.08, 1.53, -0.3, 0.08, -0.035, 1.2], [1.03, 0.98, 0.26, -0.32, -0.12, 0.82],
    ].map(([x, y, z, yaw, roll, scale]) => {
      const frame = group(memories, x, y, z);
      frame.rotation.set(-0.12, yaw, roll);
      frame.scale.setScalar(scale);
      box(frame, edge, 1.22, 1.58, 0.14, 0, 0, 0);
      box(frame, paper, 1.12, 1.48, 0.13, 0, 0, 0.035);
      const photo = mesh(frame, new THREE.PlaneGeometry(0.95, 1.19), new THREE.MeshBasicMaterial({ map: brush.thumbnail }), 0, 0.03, 0.106);
      photo.name = "photo";
      return photo;
    });
    // The memories' thumbs (T5.3 step 4), newest first: the large middle frame, then left, then right, each cropped to
    // fill its frame; a frame without an image keeps the motif. Each call releases the textures of the one before.
    let shown: THREE.Texture[] = [];
    memories.userData.photos = (images: (HTMLImageElement | null)[]) => {
      shown.forEach((texture) => texture.dispose());
      shown = [];
      [1, 0, 2].forEach((frame, i) => {
        const image = images[i];
        if (!image) return void (frames[frame].material.map = brush.thumbnail);
        const texture = cover(image, 0.95, 1.19);
        shown.push(texture);
        frames[frame].material.map = texture;
      });
    };
    brush.shadow(memories, 0, 0.02, 0, 3.7, 2);
  }
  if (together) {
    const map = group(together, 0, 0.86, 0);
    map.name = "map";
    map.rotation.set(-1.02, -0.16, -0.12); // face up towards the camera, which always looks down on it
    const face = group(map); // turns about the map's own normal (Together's turn buttons)
    face.name = "map-face";
    rounded(face, edge, 2.85, 1.85, 0.18, 0.09, 0, 0, 0);
    rounded(face, paper, 2.68, 1.67, 0.12, 0.055, 0, 0, 0.09);
    for (const shift of [-0.5, -0.18, 0.22, 0.53]) {
      line(face, [v(-1.22, shift, 0.16), v(-0.47, shift + 0.14, 0.16), v(0.06, shift - 0.07, 0.16), v(1.22, shift + 0.12, 0.16)], ink, { opacity: 0.43 });
    }
    line(face, [v(-0.8, -0.33, 0.17), v(-0.4, 0.17, 0.17), v(0.15, 0.02, 0.17), v(0.76, 0.41, 0.17)], ink, { dash: 0.09 });
    // Place pins (T5.3: the places with a pin, set by `face.userData.pins`): a foot, a stem and a head that lifts with a
    // halo when its place is open. Instanced, so any number of places costs three draw calls and the halo.
    const halo = color(finish.detail === finish.paper ? finish.edge : finish.detail);
    face.userData.pins = (points: [number, number][]): Pins => {
      const set = group(face);
      set.name = "pins";
      const parts = [
        new THREE.InstancedMesh(new THREE.CircleGeometry(0.09, 18), flat(ink, { transparent: true, opacity: 0.5 }), points.length),
        new THREE.InstancedMesh(new THREE.CylinderGeometry(0.026, 0.04, 0.34, 8), edge, points.length),
        new THREE.InstancedMesh(new THREE.SphereGeometry(0.14, 36, 22), flat(color(finish.detail)), points.length),
      ];
      const [foot, stem, head] = parts;
      const glow = brush.glow(set, halo, 0, 0, 0, 0, 0.9);
      glow.name = "halo";
      const o = new THREE.Object3D();
      const at = (x: number, y: number, z: number, rx = 0, scale = 1) => {
        o.position.set(x, y, z);
        o.rotation.set(rx, 0, 0);
        o.scale.setScalar(scale);
        o.updateMatrix();
        return o.matrix;
      };
      points.forEach(([x, y], k) => {
        foot.setMatrixAt(k, at(x, y, 0.165));
        stem.setMatrixAt(k, at(x, y, 0.31, Math.PI / 2));
      });
      const lifts = points.map(() => 0);
      const draw = () => {
        points.forEach(([x, y], k) => head.setMatrixAt(k, at(x, y, 0.49 + 0.42 * lifts[k], 0, 1 + 0.5 * lifts[k])));
        head.instanceMatrix.needsUpdate = true;
        const top = lifts.indexOf(Math.max(0, ...lifts));
        glow.visible = top >= 0 && lifts[top] > 0;
        if (glow.visible) glow.position.set(points[top][0], points[top][1], 0.49 + 0.42 * lifts[top]);
        glow.material.opacity = 0.9 * (lifts[top] ?? 0);
        for (const part of parts) part.computeBoundingSphere();
      };
      set.add(...parts);
      draw();
      set.userData = {
        lifts,
        heads: () => points.map(([x, y], k) => set.localToWorld(v(x, y, 0.49 + 0.42 * lifts[k]))),
      };
      // The pin k lifted (null: none), the boards' ease constant 0.1 s; true while a pin still moves.
      const lift = (k: number | null, dt: number) => {
        let moving = false;
        lifts.forEach((x, i) => {
          const to = i === k ? 1 : 0;
          lifts[i] = Math.abs(to - x) < 1e-3 ? to : x + (to - x) * (1 - Math.exp(-dt / 0.1));
          moving ||= lifts[i] !== to;
        });
        draw();
        return moving;
      };
      // Frees what the pins made, not the materials and the glow mask they share with the landmark.
      const dispose = () => {
        set.removeFromParent();
        for (const part of parts) {
          part.geometry.dispose();
          part.dispose();
        }
        foot.material.dispose();
        head.material.dispose();
        glow.material.dispose();
      };
      return { group: set, lift, dispose };
    };
    brush.shadow(together, 0, 0.02, 0, 3.8, 2.4);
  }
  if (wishes) {
    const post = group(wishes, 0, 0, -0.12);
    post.rotation.y = -0.27;
    box(post, edge, 0.22, 1.07, 0.22, 0, 0.54, 0);
    rounded(post, edge, 1.72, 0.99, 1.02, 0.24, 0, 1.4, 0);
    rounded(post, paper, 1.48, 0.72, 0.12, 0.06, 0, 1.43, 0.53);
    box(post, flat(ink), 1.03, 0.075, 0.025, 0, 1.56, 0.602);
    const envelope = group(post, 0.35, 1.96, 0.46);
    envelope.name = "envelope";
    envelope.rotation.z = -0.24;
    box(envelope, paper, 0.99, 0.62, 0.035, 0, 0, 0);
    line(envelope, [v(-0.49, 0.31, 0.025), v(0, -0.07, 0.025), v(0.49, 0.31, 0.025)], ink);
    mesh(envelope, new THREE.CircleGeometry(0.075, 14), accent, 0, -0.07, 0.027);
    brush.shadow(wishes, 0, 0.02, 0, 2.8, 2);
  }
}

export type Pins = { group: THREE.Group; lift(k: number | null, dt: number): boolean; dispose(): void };

export type Zodiac = {
  (time: number, camera?: THREE.Camera, delta?: number): { center: THREE.Vector3; base: THREE.Vector3 } | undefined;
  busy(): boolean;
  select(slot: number | null): void;
  system(name: string, slots: number[]): void;
  signs(): THREE.Vector3[];
  focus(): THREE.Vector3;
};

export function zodiac(parent: Parent, night: ColorOf, brush: Brush, art: ZodiacArt | null = null): Zodiac {
  const radius = 2.12;
  const base = mesh(parent, new THREE.CylinderGeometry(radius, 2.23, 0.29, 48),
    flat(night("bg")), 0, 0.13, 0);
  ring(base, 2.08, night("line"), 0.65).position.y = 0.16;
  const glass = mesh(parent, new THREE.SphereGeometry(radius, 40, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { tint: { value: night("line") }, highlight: { value: night("text") } },
      vertexShader: `
        varying vec3 normalV, viewV;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.);
          normalV = normalMatrix * normal;
          viewV = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform vec3 tint, highlight;
        varying vec3 normalV, viewV;
        void main() {
          float rim = pow(1. - clamp(dot(normalize(normalV), normalize(viewV)), 0., 1.), 3.);
          float haze = exp(-.00015 * dot(viewV, viewV));
          gl_FragColor = vec4(mix(tint, highlight, rim), (.035 + .67 * rim) * haze);
          #include <colorspace_fragment>
        }`,
    }), 0, 0.28, 0);
  glass.renderOrder = 6;

  const tilt = group(parent, 0, 1.31, 0);
  const nightHaze = brush.glow(tilt, night("bg"), 0.98, 0, 0, 0, 3.88, 2.03, false);
  nightHaze.renderOrder = 2;
  const spin = group(tilt);
  const random = seeded(821);
  const dust = Array.from({ length: 1600 }, (_, i): Item => {
    const halo = i % 4 === 0;
    const radius = Math.pow(random(), halo ? 0.5 : 0.85) * 1.56;
    const angle = halo ? random() * Math.PI * 2
      : (i % 2) * Math.PI + radius * 3.85 + (random() - 0.5) * (0.64 - radius * 0.23);
    const width = halo ? 0.024 + random() * 0.022 : 0.049 + random() * 0.044;
    const tint = i % 7 === 0 ? night("accent-text") : i % 3 ? night("text") : night("line");
    return [Math.cos(angle) * radius, Math.sin(angle) * radius * 0.56, (random() - 0.5) * 0.15,
      width, width, width, tint];
  });
  const cloud = instances(spin, new THREE.PlaneGeometry(1, 1), flat(undefined, {
    map: brush.mask, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.94,
  }), dust);
  cloud.renderOrder = 3;
  brush.glow(tilt, night("accent-text"), 0.78, 0, 0, 0.16, 1.24, 0.82).renderOrder = 4;
  brush.glow(tilt, night("text"), 0.98, 0, 0, 0.18, 0.60, 0.39).renderOrder = 5;

  // The sign wheel (Q179 proposal): 12 sectors in the galaxy's plane, both partners' signs lit and
  // joined by a constellation line. Tapping a sign turns it to the front and raises its artwork.
  const SQUASH = 0.56, R = 1.74, R2 = 1.9, MID = (R + R2) / 2;
  const flatten = group(tilt, 0, 0, 0.02);
  flatten.scale.y = SQUASH;
  const wheel = group(flatten);
  const circle = (r: number) => Array.from({ length: 129 }, (_, i) => v(r * Math.cos(i * Math.PI / 64), r * Math.sin(i * Math.PI / 64), 0));
  line(wheel, circle(R), night("line"), { opacity: 0.6 }).renderOrder = 4;
  line(wheel, circle(R2), night("line"), { opacity: 0.32 }).renderOrder = 4;
  const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 12 }, (_, k) => {
    const a = k * Math.PI / 6;
    return [v(R * Math.cos(a), R * Math.sin(a), 0), v(R2 * Math.cos(a), R2 * Math.sin(a), 0)];
  }).flat()), new THREE.LineBasicMaterial({ color: night("line"), transparent: true, opacity: 0.55 }));
  ticks.renderOrder = 4;
  wheel.add(ticks);
  const nodeAt = (k: number) => v(MID * Math.cos((k + 0.5) * Math.PI / 6), MID * Math.sin((k + 0.5) * Math.PI / 6), 0);
  const nodes = points(wheel, Array.from({ length: 12 }, (_, k) => nodeAt(k)), night("text"), 0.13, 0.75, brush.mask);
  nodes.renderOrder = 4;
  // Sprites go in the unsquashed plane (a scaled parent would stretch them); placed every frame.
  const lit = [0, 1].map(() => {
    const glow = brush.glow(tilt, night("accent-text"), 0.95, 0, 0, 0.03, 0.5);
    glow.renderOrder = 5;
    glow.visible = false;
    return glow;
  });
  const bond = line(wheel, Array.from({ length: 33 }, () => v(0, 0, 0)), night("accent-text"), { opacity: 0.7 });
  bond.name = "bond";
  bond.renderOrder = 5;
  // The partners' signs (T5.3 step 2): sector k is Western sign k or Vietnamese animal k; set by `system`.
  let slots: number[] = [];
  let system = "western";
  function place() {
    lit.forEach((glow, i) => {
      glow.visible = i < slots.length;
      glow.name = glow.visible ? `sign:${slots[i]}` : "";
    });
    bond.visible = slots.length === 2 && slots[0] !== slots[1]; // one sign, or both on one: no line
    if (!bond.visible) return;
    const [a, b] = slots.map(nodeAt);
    const position = bond.geometry.attributes.position;
    const bend = a.clone().add(b).multiplyScalar(0.18);
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const p = a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(bend, 2 * t * (1 - t)).addScaledVector(b, t * t);
      position.setXYZ(i, p.x, p.y, p.z);
    }
    position.needsUpdate = true;
  }
  place();
  // The chosen partner's sign artwork rises above the dome. `art` lists each system's 12 renders; one loads only when its
  // sign is chosen (T5.3: a page shows two of the 24, and each would add 4 MB of texture).
  const loader = new THREE.TextureLoader();
  const pictures = new Map<string, THREE.Texture>();
  let loading = 0;
  const picture = (url: string) => {
    if (!pictures.has(url)) {
      loading++;
      const texture = loader.load(url, () => loading--, undefined, () => loading--);
      texture.colorSpace = THREE.SRGBColorSpace;
      brush.keep(texture);
      pictures.set(url, texture);
    }
    return pictures.get(url)!;
  };
  const figure = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, opacity: 0, depthWrite: false, fog: false }));
  figure.name = "art";
  figure.renderOrder = 7;
  figure.visible = false;
  tilt.add(figure);

  let selected: number | null = null;
  const restTurn = (at: number[]) => -Math.PI / 2 - (at.length ? at.reduce((a, k) => a + k + 0.5, 0) / at.length : 0) * Math.PI / 6;
  let turn = restTurn(slots);
  let show = 0;
  const targetTurn = () => restTurn(selected === null || selected >= slots.length ? slots : [slots[selected]]);
  const animate = (time: number, camera?: THREE.Camera, delta = 0) => {
    spin.rotation.z = time * Math.PI / 120;
    const k = delta === Infinity ? 1 : 1 - Math.exp(-delta / 0.16);
    let goal = targetTurn();
    goal = turn + Math.atan2(Math.sin(goal - turn), Math.cos(goal - turn));
    turn += (goal - turn) * k;
    wheel.rotation.z = turn;
    show += ((selected === null ? 0 : 1) - show) * k;
    if (Math.abs(show) < 1e-3) show = 0;
    figure.visible = show > 0 && !!figure.material.map?.image; // a render still loading is not drawn as a blank card
    figure.material.opacity = Math.min(1, show * 1.1);
    // The sign takes shape inside the glass, in front of the galaxy.
    figure.position.set(0, -0.25 + 0.3 * show, 0.55);
    figure.scale.setScalar(0.8 + 1.0 * show);
    lit.forEach((glow, slot) => {
      if (!glow.visible) return;
      const a = turn + (slots[slot] + 0.5) * Math.PI / 6;
      glow.position.set(MID * Math.cos(a), MID * Math.sin(a) * SQUASH, 0.03);
      glow.scale.setScalar(selected === slot ? 0.78 : 0.5);
    });
    if (camera) {
      tilt.lookAt(camera.position);
      tilt.rotateX(-0.36);
      tilt.rotateZ(-0.27);
      const front = camera.position.clone().sub(base.getWorldPosition(v(0, 0, 0))).setY(0).normalize();
      return {
        center: tilt.getWorldPosition(v(0, 0, 0)),
        base: base.getWorldPosition(v(0, 0, 0)).addScaledVector(front, radius + 0.055),
      };
    }
  };
  const select = (slot: number | null) => {
    selected = slot === null || slot >= slots.length ? null : slot;
    const url = selected === null ? undefined : art?.[system]?.[slots[selected]];
    if (url) figure.material.map = picture(url);
    figure.material.needsUpdate = true;
  };
  return Object.assign(animate, {
    busy: () => loading > 0 || Math.abs(show - (selected === null ? 0 : 1)) > 1e-3 ||
      Math.abs(Math.atan2(Math.sin(targetTurn() - turn), Math.cos(targetTurn() - turn))) > 1e-3,
    select,
    system: (name: string, at: number[]) => {
      system = name;
      slots = at.slice(0, 2);
      place();
      select(selected);
    },
    signs: () => lit.map((glow) => glow.getWorldPosition(v(0, 0, 0))),
    focus: () => tilt.getWorldPosition(v(0, 0, 0)),
  });
}

type Flock = { count: number; center: THREE.Vector3; radius: number; height: number; tint: THREE.ColorRepresentation; seed: number; size?: number; speed?: number };

// A flock of simple two-wing birds: two instanced draw calls, wings flap independently.
export function flock(parent: Parent, { count, center, radius, height, tint, seed, size = 0.32, speed = 0.16 }: Flock) {
  const random = seeded(seed);
  const wing = new THREE.BufferGeometry().setFromPoints([v(0, 0, 0.2), v(0, 0, -0.14), v(1, 0.05, -0.06)]);
  wing.computeVertexNormals();
  const material = flat(tint, { side: THREE.DoubleSide });
  const sides = [1, -1].map(() => {
    const set = new THREE.InstancedMesh(wing, material, count);
    set.frustumCulled = false;
    parent.add(set);
    return set;
  });
  const birds = Array.from({ length: count }, () => ({
    phase: random() * Math.PI * 2, r: radius * (0.55 + random() * 0.45), lift: random() * 2.2,
    flap: 7 + random() * 3, speed: speed * (0.85 + random() * 0.3), size: size * (0.75 + random() * 0.5),
  }));
  const object = new THREE.Object3D();
  return (t: number) => {
    birds.forEach((bird, i) => {
      const angle = bird.phase + t * bird.speed;
      const x = center.x + Math.cos(angle) * bird.r;
      const z = center.z + Math.sin(angle) * bird.r * 0.62;
      const y = center.y + height + bird.lift + Math.sin(t * 0.8 + bird.phase) * 0.45;
      const yaw = Math.atan2(-Math.sin(angle), Math.cos(angle) * 0.62);
      const beat = Math.sin(t * bird.flap + bird.phase) * 0.62;
      sides.forEach((set, s) => {
        const sign = s ? -1 : 1;
        object.position.set(x, y, z);
        object.rotation.set(0, yaw, sign * beat, "YXZ");
        object.scale.set(sign * bird.size, bird.size, bird.size);
        object.updateMatrix();
        set.setMatrixAt(i, object.matrix);
      });
    });
    for (const set of sides) set.instanceMatrix.needsUpdate = true;
  };
}

// Points whose positions are rewritten each frame by `move(base, i, t, out)`; one draw call.
export function drift(
  parent: Parent, count: number, color: THREE.ColorRepresentation, size: number, opacity: number, mask: THREE.Texture,
  place: (i: number) => THREE.Vector3, move: (base: THREE.Vector3, i: number, t: number, out: THREE.Vector3) => void, additive = false,
) {
  const base = Array.from({ length: count }, (_, i) => place(i));
  const geometry = new THREE.BufferGeometry().setFromPoints(base);
  const cloud = new THREE.Points(geometry, new THREE.PointsMaterial({
    color, size, opacity, map: mask, transparent: true, depthWrite: false, alphaTest: 0.02,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  }));
  cloud.frustumCulled = false;
  parent.add(cloud);
  const position = geometry.attributes.position;
  const out = new THREE.Vector3();
  return (t: number) => {
    for (let i = 0; i < count; i++) {
      move(base[i], i, t, out);
      position.setXYZ(i, out.x, out.y, out.z);
    }
    position.needsUpdate = true;
  };
}
