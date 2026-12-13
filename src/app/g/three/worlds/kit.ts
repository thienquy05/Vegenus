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
    mask, fade,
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

// World owns its maps. Rooms borrow the brush, so only release their explicit textures.
// Sprite geometry belongs to Three. Instance buffers belong to each individual mesh.
export function dispose(root: THREE.Object3D, textures: Iterable<THREE.Texture>, includeMaps = true) {
  const maps = new Set(textures);
  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse(object => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
    if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
      geometries.add(object.geometry);
      for (const m of Array.isArray(object.material) ? object.material : [object.material]) materials.add(m);
    } else if (object instanceof THREE.Sprite) materials.add(object.material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    if (includeMaps) for (const value of Object.values(material)) if (value instanceof THREE.Texture) maps.add(value);
    material.dispose();
  }
  for (const texture of maps) texture.dispose();
}

export type Station = { id: SectionId; group: THREE.Group };
export const byId = (stations: Station[]): Partial<Record<SectionId, THREE.Group>> =>
  Object.fromEntries(stations.map(({ id, group }) => [id, group]));

function heirloom(color: ColorOf) {
  const gold = lit(color("line-gold").clone().lerp(color("surface"), 0.24), { metalness: 0.72, roughness: 0.22 });
  const garnet = lit(color("accent").clone().offsetHSL(-0.02, 0.13, -0.07), { metalness: 0.22, roughness: 0.24 });
  // Cut the crown in two tiers. Flat normals preserve the facets at phone scale.
  const crown = new THREE.Shape([ [0, -0.52], [0.49, -0.05], [0.64, 0.2], [0.59, 0.44],
    [0.43, 0.59], [0.22, 0.61], [0, 0.46], [-0.22, 0.61], [-0.43, 0.59],
    [-0.59, 0.44], [-0.64, 0.2], [-0.49, -0.05] ].map(([x, y]) => new THREE.Vector2(x, y)));
  const cut = new THREE.ExtrudeGeometry(crown, { depth: 0.05, bevelSize: 0.27, bevelThickness: 0.25, bevelSegments: 2 });
  const crystal = lit(garnet.color, { roughness: 0.13, metalness: 0.38, flatShading: true });
  const inlay = (parent: Parent, size: number, x: number, y: number, z: number) => {
    const setting = group(parent, x, y, z);
    setting.scale.setScalar(size);
    heart(setting, gold, 1);
    const stone = mesh(setting, cut, crystal, 0, 0.045, 0.2);
    stone.name = "heart-inlay";
    return setting;
  };
  return { gold, garnet, inlay };
}

type Finish = { edge: string; paper: string; ink: string; detail: string };

// Each landmark goes on its section's station; a section that is not on the rail gets none.
export function landmarks(stations: Partial<Record<SectionId, THREE.Group>>, color: ColorOf, brush: Brush, theme: string, finish: Finish) {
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
  const dreamy = theme === "a_dreamy", cosmic = theme === "b_cosmic", cozy = theme === "c_cozy";
  const enamel = lit(color("accent"));
  const heir = theme === "d_elegant" ? heirloom(color) : null;
  if (memories) {
    // Raised cover art stays visible before any room content loads.
    const sprig = new THREE.Shape().moveTo(-0.15, -0.49);
    sprig.quadraticCurveTo(-0.01, -0.25, 0.03, -0.02);
    sprig.quadraticCurveTo(-0.36, -0.08, -0.38, 0.28);
    sprig.quadraticCurveTo(-0.06, 0.27, 0.05, 0.09);
    sprig.quadraticCurveTo(0.06, 0.4, 0.34, 0.49);
    sprig.quadraticCurveTo(0.4, 0.17, 0.13, 0.02);
    sprig.quadraticCurveTo(0.09, -0.26, -0.08, -0.49);
    sprig.closePath();
    // Cutouts on the prints: a sparkle, a mountain landscape, a sprig or a Deco fan.
    const outline = dreamy ? [[0, 0.46], [0.09, 0.11], [0.36, 0], [0.09, -0.11], [0, -0.46], [-0.09, -0.11], [-0.36, 0], [-0.09, 0.11]]
      : cosmic ? [[-0.42, -0.28], [-0.09, 0.26], [0.09, 0.03], [0.22, 0.18], [0.42, -0.28]]
      : [[0, -0.4], [-0.39, 0.13], [-0.3, 0.13], [-0.3, 0.27], [-0.13, 0.27], [0, 0.45], [0.13, 0.27], [0.3, 0.27], [0.3, 0.13], [0.39, 0.13]];
    const relief = new THREE.ExtrudeGeometry(cozy ? sprig : new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))), {
      depth: 0.025, bevelSize: 0.009, bevelThickness: 0.008, bevelSegments: 1, curveSegments: 8,
    });
    const covers = [
      [-0.94, 1.18, 0.05, 0.33, 0.09, 0.93], [0.08, 1.53, -0.3, 0.08, -0.035, 1.2], [1.03, 0.98, 0.26, -0.32, -0.12, 0.82],
    ];
    // The memories' thumbs (T5.3 step 4) on the covers, newest first on the large middle one; a cover without one is
    // hidden and shows its relief. Each call releases the textures of the one before.
    const plate = new THREE.PlaneGeometry(0.95, 1.19);
    const frames: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
    const framed = (album: THREE.Group, z: number, ...front: THREE.Object3D[]) => {
      const photo = mesh(album, plate, new THREE.MeshBasicMaterial({ toneMapped: false }), 0, 0, z);
      photo.name = "photo";
      photo.visible = false;
      photo.userData.front = front; // the cover's relief and ornaments in front of it: hidden while a photo shows
      frames.push(photo);
    };
    let shown: THREE.Texture[] = [];
    memories.userData.photos = (images: (HTMLImageElement | null)[]) => {
      shown.forEach((texture) => texture.dispose());
      shown = [];
      [1, 0, 2].forEach((frame, i) => {
        const image = images[i], photo = frames[frame];
        photo.visible = !!image;
        for (const o of photo.userData.front as THREE.Object3D[]) o.visible = !image;
        photo.material.map = image ? cover(image, 0.95, 1.19) : null;
        if (photo.material.map) shown.push(photo.material.map);
        photo.material.needsUpdate = true;
      });
    };
    for (const [x, y, z, yaw, roll, scale] of covers) {
      const album = group(memories, x, y, z);
      album.rotation.set(-0.12, yaw, dreamy ? -x * 0.38 : cosmic ? 0 : roll);
      if (cosmic) album.position.set(x, 1.36, z);
      if (heir) {
        const centre = Math.abs(x) < 0.2;
        album.position.set(x, centre ? 1.45 : 1.22, centre ? 0.38 : -0.12);
        album.rotation.set(-0.2, -x * 0.24, -x * 0.22);
        const cover = centre ? heir.garnet : paper;
        rounded(album, cover, 1.22, 1.58, 0.23, 0.055, 0, 0, 0);
        rounded(album, heir.gold, 1.07, 1.42, 0.035, 0.015, 0.025, 0, 0.11);
        rounded(album, cover, 1.035, 1.385, 0.03, 0.012, 0.025, 0, 0.125);
        rounded(album, heir.gold, 0.055, 1.54, 0.2, 0.02, -0.55, 0, 0.022);
        const crest = mesh(album, relief, heir.gold, 0.025, -0.04, 0.148);
        crest.name = "album-relief";
        framed(album, 0.17, crest, heir.inlay(album, 0.26, 0.025, 0.06, 0.22));
        album.scale.setScalar(centre ? 1.23 : 0.96);
        continue;
      }
      album.scale.setScalar(scale);
      rounded(album, edge, 1.22, 1.58, 0.18, 0.06, 0, 0, 0);
      rounded(album, paper, 1.06, 1.43, 0.12, 0.04, 0.035, 0, 0.045);
      if (dreamy) {
        box(album, paper, 1.08, 0.25, 0.04, 0, -0.6, 0.12);
        heart(album, enamel, 0.1).position.set(0, -0.6, 0.16);
      } else if (cosmic) {
        instances(album, new THREE.BoxGeometry(0.11, 0.13, 0.04), edge,
          Array.from({ length: 10 }, (_, i) => [i % 2 ? 0.43 : -0.43, (Math.floor(i / 2) - 2) * 0.26, 0.12, 1, 1, 1]));
      }
      const bead = cosmic ? orb(album, enamel, 0.1, 0.18, 0.34, 0.12) : null;
      const crest = mesh(album, relief, accent, 0.035, 0, 0.14);
      crest.name = "album-relief";
      framed(album, 0.18, crest, ...(bead ? [bead] : []));
    }
    brush.shadow(memories, 0, 0.02, 0, 3.7, 2);
  }
  if (together) {
    const map = group(together, 0, 0.86, 0);
    map.name = "map";
    map.rotation.set(-1.02, -0.16, -0.12); // face up towards the camera, which always looks down on it
    const face = group(map); // turns about the map's own normal (Together's turn buttons)
    face.name = "map-face";
    if (dreamy) {
      // Scalloped cloud bank under the flight path.
      for (const side of [-1, 1]) for (let i = -2; i <= 2; i++) {
        const puff = orb(face, (i + side) % 2 ? paper : enamel, 0.45, i * 0.51, side * 0.57, -0.14);
        puff.scale.set(1.08, i ? 0.86 : 1.25, 0.63);
      }
      rounded(face, paper, 2.64, 1.65, 0.3, 0.15, 0, 0, 0);
    } else if (cosmic) {
      const hull = mesh(face, new THREE.CylinderGeometry(1, 0.85, 0.24, 8), edge, 0, 0, 0.03);
      hull.rotation.x = Math.PI / 2;
      hull.scale.set(1.63, 1, 1.22);
      for (const r of [0.53, 0.92]) {
        const orbit = mesh(face, new THREE.TorusGeometry(r, 0.01, 5, 48), paper, 0, 0, 0.154);
        orbit.scale.x = 1.38;
      }
    } else {
      rounded(face, heir?.gold ?? edge, 2.85, 1.85, 0.18, 0.09, 0, 0, 0);
      rounded(face, paper, 2.68, 1.67, 0.12, 0.055, 0, 0, 0.09);
      if (heir) {
        // A gilded street plan and a ribbon between two destinations.
        const roads: Item[] = [-0.63, -0.24, 0.24, 0.63].map(y => [0, y, 0.151, 2.57, 0.014, 0.005]);
        for (let i = -3; i <= 3; i++) roads.push([i * 0.36, 0, 0.151, 0.014, 1.54, 0.005]);
        instances(face, new THREE.BoxGeometry(), heir.gold, roads);
        const path = new THREE.CatmullRomCurve3([
          v(-0.95, -0.4, 0.17), v(-0.53, 0.09, 0.17), v(-0.08, 0.02, 0.17),
          v(0.25, -0.26, 0.17), v(0.52, -0.14, 0.17), v(0.85, 0.37, 0.17),
        ]);
        mesh(face, new THREE.TubeGeometry(path, 56, 0.026, 8), heir.garnet);
        for (const end of [0, 1]) {
          const { x, y } = path.getPoint(end);
          heir.inlay(face, 0.21, x, y, 0.225);
        }
      }
    }
    // Keep the pin plane flat. Build the terrain around a winding route.
    const route = [v(-1.16, -0.41, 0.158), v(-0.72, 0.21, 0.158), v(-0.22, 0.06, 0.158), v(0.31, -0.28, 0.158), v(0.68, 0.32, 0.158), v(1.15, 0.49, 0.158)];
    if (!heir) line(face, route, cosmic ? color(finish.paper) : ink, { dash: 0.09 });
    const landmarks = dreamy ? [[-0.88, 0.46], [0.65, -0.47]]
      : cosmic ? [[-0.94, 0.36], [0.14, 0.45], [0.79, -0.39]]
      : cozy ? [[-0.92, 0.44], [-0.66, 0.55], [-0.37, -0.48], [0.89, -0.32], [1.03, -0.56]]
      : [];
    for (const [x, y] of landmarks) {
      if (dreamy) {
        for (const dx of [-0.14, 0, 0.14]) orb(face, dx ? paper : enamel, dx ? 0.13 : 0.19, x+dx, y, 0.15);
      } else if (cosmic) {
        mesh(face, new THREE.IcosahedronGeometry(0.17, 1), paper, x, y, 0.17);
        mesh(face, new THREE.TorusGeometry(0.26, 0.019, 5, 28), enamel, x, y, 0.17).rotation.x = 1.1;
      } else if (cozy) {
        mesh(face, new THREE.ConeGeometry(0.18, 0.39, 7), edge, x, y, 0.32).rotation.x = Math.PI/2;
      }
    }
    if (heir) {
      const blocks: Item[] = [];
      for (const a of [-1.08, -0.72, -0.36, 0, 0.36, 0.72, 1.08]) {
        for (const b of [-0.63, -0.24, 0.24, 0.63]) {
          const h = 0.05 + 0.1 * Math.abs(Math.sin(a * 7 + b * 4));
          if (b * a < 0 && Math.abs(a) > 0.36) blocks.push([a, b, 0.15 + h / 2, 0.23, 0.21, h]);
        }
      }
      instances(face, new THREE.BoxGeometry(), paper, blocks);
    }
    if (cozy) for (const x of [-1.34, 1.34])
      mesh(face, new THREE.CylinderGeometry(0.11, 0.11, 1.93, 16), edge, x, 0, 0.11);
    // Place pins (T5.3: the places with a pin, set by `face.userData.pins`): a foot, a stem and a head that lifts with a
    // halo when its place is open. Instanced, so any number of places costs three draw calls and the halo.
    const halo = color(finish.detail === finish.paper ? finish.edge : finish.detail);
    face.userData.pins = (points: [number, number][]): Pins => {
      const set = group(face);
      set.name = "pins";
      const parts = [
        new THREE.InstancedMesh(new THREE.CircleGeometry(0.09, 18), flat(ink, { transparent: true, opacity: 0.5 }), points.length),
        new THREE.InstancedMesh(new THREE.CylinderGeometry(0.026, 0.04, 0.34, 8), edge.clone(), points.length),
        new THREE.InstancedMesh(new THREE.SphereGeometry(points.length > 12 ? 0.075 : 0.14, 16, 12), flat(color(finish.detail)), points.length),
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
        head.computeBoundingSphere();
      };
      set.add(...parts);
      draw();
      set.userData = {
        lifts,
        heads: () => points.map(([x, y], k) => set.localToWorld(v(x, y, 0.49 + 0.42 * lifts[k]))),
      };
      // The pin k lifted (null: none), the boards' ease constant 0.1 s; true while a pin still moves.
      const lift = (k: number | null, dt: number) => {
        let moving = false, changed = false;
        lifts.forEach((x, i) => {
          const to = i === k ? 1 : 0;
          lifts[i] = Math.abs(to - x) < 1e-3 ? to : x + (to - x) * (1 - Math.exp(-dt / 0.1));
          changed ||= lifts[i] !== x;
          moving ||= lifts[i] !== to;
        });
        if (changed) draw();
        return moving;
      };
      // Frees what the pins made, not the glow mask they share with the landmark.
      const dispose = () => {
        set.removeFromParent();
        for (const part of parts) {
          part.geometry.dispose();
          part.material.dispose();
          part.dispose();
        }
        glow.material.dispose();
      };
      return { group: set, lift, dispose };
    };
    brush.shadow(together, 0, 0.02, 0, 3.8, 2.4);
  }
  if (wishes) {
    const post = group(wishes, 0, 0, -0.12);
    post.rotation.y = -0.27;
    if (cozy) {
      box(post, edge, 0.22, 1.07, 0.22, 0, 0.54, 0);
      rounded(post, edge, 1.72, 0.99, 1.02, 0.24, 0, 1.4, 0);
      box(post, enamel, 0.08, 0.8, 0.07, 0.88, 1.87, 0);
      box(post, enamel, 0.36, 0.24, 0.08, 1.03, 2.18, 0);
    } else if (dreamy) {
      for (const side of [-1, 1]) for (let k=0;k<3;k++) {
        const feather = orb(post, paper, 0.19, side*(0.84+0.1*k), 1.19+0.26*k, 0);
        feather.scale.x = 2.4;
        feather.rotation.z = side*(0.3+0.17*k);
      }
      rounded(post, enamel, 1.65, 0.92, 1, 0.22, 0, 1.4, 0);
    } else if (cosmic) {
      mesh(post, new THREE.CylinderGeometry(0.72, 0.72, 1.04, 8), edge, 0, 1.4, 0).rotation.x = Math.PI/2;
      for (const side of [-1, 1]) {
        box(post, enamel, 0.51, 0.72, 0.12, side*1.1, 1.4, 0);
        for (const y of [1.21, 1.4, 1.59]) box(post, edge, 0.51, 0.04, 0.04, side*1.1, y, 0.07);
      }
    } else if (heir) {
      // A stack of correspondence tied in velvet beneath the posting slot.
      post.rotation.set(-0.19, -0.1, -0.08);
      for (let k = 0; k < 4; k++) {
        const letter = group(post, 0, 1.31, -0.12 + k * 0.18);
        letter.rotation.z = (k - 2) * 0.12;
        rounded(letter, k === 0 ? heir.garnet : paper, 1.94, 1.29, 0.14, 0.045, 0, 0, 0);
      }
      rounded(post, heir.gold, 1.94, 1.28, 0.05, 0.02, 0, 1.31, 0.51);
      rounded(post, paper, 1.89, 1.23, 0.05, 0.02, 0, 1.31, 0.54);
      const flap = new THREE.Shape([new THREE.Vector2(-0.93, 0.6), new THREE.Vector2(0.93, 0.6), new THREE.Vector2(0, -0.12)]);
      mesh(post, new THREE.ExtrudeGeometry(flap, { depth: 0.012, bevelSize: 0.008, bevelThickness: 0.008 }), paper, 0, 1.31, 0.57);
      rounded(post, heir.garnet, 1.98, 0.18, 0.06, 0.02, 0, 1.17, 0.58);
      mesh(post, new THREE.CylinderGeometry(0.26, 0.28, 0.09, 16), heir.garnet, 0, 1.17, 0.64).rotation.x = Math.PI / 2;
      heir.inlay(post, 0.16, 0, 1.17, 0.71);
    }
    if (!heir) rounded(post, paper, 1.48, 0.72, 0.12, 0.06, 0, 1.43, 0.53);
    if (heir) rounded(post, heir.gold, 1.16, 0.095, 0.025, 0.012, 0, 1.56, 0.601);
    box(post, flat(ink), 1.03, heir ? 0.04 : 0.075, 0.025, 0, 1.56, heir ? 0.61 : 0.602);
    const envelope = group(post, 0.35, heir ? 2.2 : 1.96, 0.46);
    envelope.name = "envelope";
    envelope.rotation.z = -0.24;
    box(envelope, paper, 0.99, 0.62, 0.035, 0, 0, 0);
    line(envelope, [v(-0.49, 0.31, 0.025), v(0, -0.07, 0.025), v(0.49, 0.31, 0.025)], ink);
    if (heir) heir.inlay(envelope, 0.095, 0, -0.07, 0.05);
    else mesh(envelope, new THREE.CircleGeometry(0.075, 14), accent, 0, -0.07, 0.027);
    brush.shadow(wishes, 0, 0.02, 0, 2.8, 2);
  }
}

export type Pins = { group: THREE.Group; lift(k: number | null, dt: number): boolean; dispose(): void };

export type Zodiac = {
  (time: number, camera?: THREE.Camera, delta?: number): { center: THREE.Vector3; base: THREE.Vector3 } | undefined;
  busy(): boolean;
  onLoad(draw: () => void): void; // the scene's frame request, called when a sign render arrives
  select(slot: number | null): void;
  system(name: string, slots: number[]): void;
  signs(): THREE.Vector3[];
  focus(): THREE.Vector3;
};

// The rotating sign rail is shared. The object suspended inside it belongs to the world.
function instrument(tilt: THREE.Group, theme: string, night: ColorOf, color: ColorOf, brush: Brush) {
  const body = group(tilt);
  body.name = `celestial:${theme}`;
  const moving = group(body);
  moving.name = "movement";
  const gold = lit(night("accent-text"), { roughness: 0.24, metalness: 0.52 });
  const ivory = lit(night("text"), { roughness: 0.23, metalness: 0.18 });
  const ruby = lit(color("accent"), { roughness: 0.18, metalness: 0.36 });
  const hoop = (parent: Parent, r: number, width: number, material: THREE.Material) =>
    mesh(parent, new THREE.TorusGeometry(r, width, 10, 80), material);
  if (theme !== "d_elegant") {
    hoop(tilt, 1.55, 0.037, gold);
    // Jewel settings at each of the twelve hour marks.
    instances(tilt, new THREE.OctahedronGeometry(1), ivory, Array.from({ length: 12 }, (_, i) => {
      const a = Math.PI * i / 6;
      return [1.55 * Math.cos(a), 1.55 * Math.sin(a), 0.05, 0.065, 0.085, 0.065];
    }));
  }
  let animate: (t: number) => void;
  if (theme === "a_dreamy") {
    const moon = new THREE.Shape();
    moon.moveTo(0.55, 1.09);
    moon.bezierCurveTo(-1.66, 1.22, -1.66, -1.22, 0.55, -1.09);
    moon.bezierCurveTo(-0.55, -0.63, -0.55, 0.63, 0.55, 1.09);
    mesh(body, new THREE.ExtrudeGeometry(moon, { depth: 0.18, bevelSize: 0.055, bevelThickness: 0.07, bevelSegments: 5 }), gold).rotation.z = 0.34;
    moving.position.set(0.52, 0.98, 0.18);
    mesh(moving, new THREE.CylinderGeometry(0.012, 0.012, 0.7, 6), ivory, 0, -0.35);
    const star = mesh(moving, new THREE.OctahedronGeometry(0.31), ivory, 0, -0.93);
    star.scale.y = 1.47;
    brush.glow(moving, night("text"), 0.82, 0, -0.93, 0.15, 1.2);
    animate = (t) => { moving.rotation.z = 0.18 * Math.sin(1.58 * t); star.rotation.y = t * 0.55; };
  } else if (theme === "b_cosmic") {
    orb(body, lit(night("bg"), { roughness: 0.38, metalness: 0.28 }), 0.77, 0, 0, 0);
    hoop(body, 0.8, 0.045, flat(night("accent-text")));
    const orbit = group(body);
    orbit.rotation.set(1.19, -0.43, 0);
    hoop(orbit, 1.22, 0.045, gold);
    hoop(orbit, 1.33, 0.012, ivory);
    orbit.add(moving);
    orb(moving, ivory, 0.16, 1.22, 0, 0);
    orb(moving, ruby, 0.085, -1.22, 0, 0);
    animate = (t) => { moving.rotation.z = t * 0.43; };
  } else if (theme === "c_cozy") {
    const wood = lit(color("art-board-edge"), { roughness: 0.55 });
    hoop(body, 1.23, 0.16, wood);
    mesh(body, new THREE.CircleGeometry(1.16, 64), ivory, 0, 0, 0.03);
    instances(body, new THREE.SphereGeometry(1, 10, 6), wood, Array.from({ length: 12 }, (_, i) =>
      [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6), 0.09, 0.055, 0.055, 0.045]));
    for (const angle of [0.94, -1.08]) {
      const hand = group(body, 0, 0, 0.12);
      hand.rotation.z = angle;
      const length = angle < 0 ? 0.84 : 0.64;
      rounded(hand, wood, 0.085, length, 0.06, 0.03, 0, length / 2, 0);
    }
    moving.position.z = 0.21;
    mesh(moving, new THREE.CylinderGeometry(0.028, 0.028, 0.69, 8), gold, 0, -0.35);
    heart(moving, ruby, 0.21).position.y = -0.72;
    orb(body, ruby, 0.12, 0, 0, 0.23);
    animate = (t) => { moving.rotation.z = 0.38 * Math.sin(t * Math.PI); };
  } else {
    const heir = heirloom(color);
    heir.inlay(moving, 0.8, 0, -0.11, 0.23);
    // Tapered feathers fan out behind the ruby. The two stars share its setting.
    const feather = new THREE.Shape().moveTo(0.36, -0.23);
    feather.bezierCurveTo(0.88, 0.36, 1.43, 0.19, 1.94, 0.86);
    feather.bezierCurveTo(1.82, 0.16, 1.49, 0.07, 0.36, -0.23);
    const plume = new THREE.ExtrudeGeometry(feather, { depth: 0.075, bevelThickness: 0.028, bevelSize: 0.024, bevelSegments: 3 });
    const star = new THREE.Shape(Array.from({ length: 16 }, (_, k) => {
      const a = k * Math.PI / 8, r = k % 2 ? 0.11 : k % 4 ? 0.24 : 0.46;
      return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
    }));
    const cut = new THREE.ExtrudeGeometry(star, { depth: 0.04, bevelSize: 0.01, bevelThickness: 0.02 });
    for (const side of [-1, 1]) {
      const wing = group(moving);
      wing.scale.x = side;
      for (let k = 0; k < 4; k++) {
        const quill = mesh(wing, plume, k % 2 ? heir.gold : ivory, 0, 0, -k * 0.06);
        quill.rotation.z = -k * 0.2;
        quill.scale.setScalar(1 - k * 0.09);
      }
      mesh(wing, cut, heir.gold, 0.66, 0.96, 0.16);
      mesh(wing, new THREE.OctahedronGeometry(0.11), heir.garnet, 0.66, 0.96, 0.24);
    }
    animate = (t) => { moving.rotation.z = 0.09 * Math.sin(t * 0.64); };
  }
  return (t: number, show: number) => {
    body.scale.setScalar((theme === "d_elegant" ? 1.22 : 1) * (1 - 0.96 * show));
    body.visible = show < 0.95;
    animate(t);
  };
}

export function zodiac(parent: Parent, night: ColorOf, brush: Brush, art: ZodiacArt | null = null, theme = "a_dreamy", color = night): Zodiac {
  const radius = 2.12;
  const elegant = theme === "d_elegant";
  if (!elegant) {
    const base = mesh(parent, new THREE.RingGeometry(2.11, 2.23, 80).rotateX(-Math.PI / 2), flat(night("bg"), { transparent: true, opacity: 0.35 }), 0, 0.07, 0);
    ring(base, 2.08, night("text"), 0.42).position.y = 0.065;
    ring(base, 1.7, night("line"), 0.8).position.y = 0.068;
  }
  const tilt = group(parent, 0, theme === "b_cosmic" ? 1.54 : 1.95, 0);
  if (theme === "b_cosmic") tilt.scale.setScalar(0.78);
  if (!elegant) mesh(tilt, new THREE.CylinderGeometry(1.54, 1.54, 0.13, 80).rotateX(Math.PI / 2), flat(night("bg")), 0, 0, -0.22);
  const mechanism = instrument(tilt, theme, night, color, brush);
  const spin = group(tilt);
  if (!elegant) {
    const random = seeded(821);
    const dust = Array.from({ length: 1600 }, (_, i): Item => {
      const halo = i % 4 === 0;
      const radius = Math.sqrt(random()) * 1.66;
      const angle = halo ? random() * Math.PI * 2
        : (i % 2) * Math.PI + radius * 3.85 + (random() - 0.5) * (0.64 - radius * 0.23);
      const width = halo ? 0.024 + random() * 0.022 : 0.029 + random() * 0.032;
      const tint = i % 7 === 0 ? night("accent-text") : i % 3 ? night("text") : night("line");
      return [Math.cos(angle) * radius, Math.sin(angle) * radius, (random() - 0.5) * 0.15,
        width, width, width, tint];
    });
    const cloud = instances(spin, new THREE.PlaneGeometry(1, 1), flat(undefined, {
      map: brush.mask, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.94,
    }), dust);
    cloud.renderOrder = 3;
  }
  // The sign wheel (Q179 proposal): 12 sectors in the galaxy's plane, both partners' signs lit and
  // joined by a constellation line. Tapping a sign turns it to the front and raises its artwork.
  const SQUASH = 0.94, R = 1.74, R2 = 1.9, MID = (R + R2) / 2;
  const flatten = group(tilt, 0, 0, 0.02);
  flatten.scale.y = SQUASH;
  const wheel = group(flatten);
  if (!elegant) {
    const circle = (r: number) => Array.from({ length: 129 }, (_, i) => v(r * Math.cos(i * Math.PI / 64), r * Math.sin(i * Math.PI / 64), 0));
    line(wheel, circle(R), night("line"), { opacity: 0.6 }).renderOrder = 4;
    line(wheel, circle(R2), night("line"), { opacity: 0.32 }).renderOrder = 4;
    const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 12 }, (_, k) => {
      const a = k * Math.PI / 6;
      return [v(R * Math.cos(a), R * Math.sin(a), 0), v(R2 * Math.cos(a), R2 * Math.sin(a), 0)];
    }).flat()), new THREE.LineBasicMaterial({ color: night("line"), transparent: true, opacity: 0.55 }));
    ticks.renderOrder = 4;
    wheel.add(ticks);
  }
  const nodeAt = (k: number) => v(MID * Math.cos((k + 0.5) * Math.PI / 6), MID * Math.sin((k + 0.5) * Math.PI / 6), 0);
  if (!elegant) {
    const nodes = points(wheel, Array.from({ length: 12 }, (_, k) => nodeAt(k)), night("text"), 0.13, 0.75, brush.mask);
    nodes.renderOrder = 4;
  }
  // Sprites go in the unsquashed plane (a scaled parent would stretch them); placed every frame.
  const lit = [0, 1].map(() => {
    const glow = brush.glow(tilt, night("text"), 0.8, 0, 0, 0.03, 0.5); // a cool star (owner, 2026-12-12: no warm aura)
    glow.renderOrder = 5;
    glow.visible = false;
    return glow;
  });
  const bond = line(wheel, Array.from({ length: 33 }, () => v(0, 0, 0)), night("text"), { opacity: 0.55 });
  bond.name = "bond";
  bond.renderOrder = 5;
  // The connector is an engraving across the face, below the selected sign artwork.
  bond.material.depthTest = false;
  bond.material.depthWrite = false;
  // The partners' signs (T5.3 step 2): sector k is Western sign k or Vietnamese animal k; set by `system`.
  let slots: number[] = [];
  let system = "western";
  function place() {
    lit.forEach((glow, i) => {
      glow.visible = i < slots.length;
      glow.name = glow.visible ? `sign:${slots[i]}` : "";
    });
    bond.visible = !elegant && slots.length === 2 && slots[0] !== slots[1]; // one sign, or both on one: no line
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
    bond.geometry.computeBoundingSphere();
  }
  place();
  // The chosen partner's sign artwork rises above the dome. `art` lists each system's 12 renders; one loads only when its
  // sign is chosen (T5.3: a page shows two of the 24, and each would add 4 MB of texture).
  const loader = new THREE.TextureLoader();
  const pictures = new Map<string, THREE.Texture>();
  // A render still loading does not keep the scene drawing (it may never answer); its arrival asks for one frame.
  let loaded: (() => void) | undefined;
  const picture = (url: string) => {
    if (!pictures.has(url)) {
      const texture = loader.load(url, () => loaded?.());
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
    mechanism(time, figure.material.map?.image ? show : 0);
    figure.visible = show > 0 && !!figure.material.map?.image; // a render still loading is not drawn as a blank card
    figure.material.opacity = Math.min(1, show * 1.1);
    // The sign takes shape in front of the dial.
    figure.position.set(0, -0.25 + 0.3 * show, 0.55);
    figure.scale.setScalar(0.8 + 1.0 * show);
    lit.forEach((glow, slot) => {
      if (!glow.visible) return;
      const a = turn + (slots[slot] + 0.5) * Math.PI / 6;
      glow.position.set(MID * Math.cos(a), MID * Math.sin(a) * SQUASH, 0.03);
      glow.scale.setScalar(selected === slot ? 0.42 : 0.3);
    });
    if (camera) {
      tilt.lookAt(camera.position);
      tilt.rotateX(-0.21);
      tilt.rotateZ(-0.08);
      const front = camera.position.clone().sub(parent.localToWorld(v(0, 0.07, 0))).setY(0).normalize();
      return {
        center: tilt.getWorldPosition(v(0, 0, 0)),
        base: parent.localToWorld(v(0, 0.07, 0)).addScaledVector(front, radius + 0.055),
      };
    }
  };
  const select = (slot: number | null) => {
    selected = slot === null || slot >= slots.length ? null : slot;
    const url = selected === null ? undefined : art?.[system]?.[slots[selected]];
    if (selected !== null) figure.material.map = url ? picture(url) : null;
    figure.material.needsUpdate = true;
  };
  return Object.assign(animate, {
    onLoad: (draw: () => void) => void (loaded = draw),
    busy:() => Math.abs(show - (selected === null ? 0 : 1)) > 1e-3 ||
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
