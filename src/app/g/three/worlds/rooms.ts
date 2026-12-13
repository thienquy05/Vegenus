import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { cover, dispose, flat, group, heart, instances, lit, mesh, orb, points, rounded, seeded, v, type Brush, type Item } from "./kit";
import type { ColorOf } from "./types";

// The walk-in rooms (T5.3 step 5, Q185, design 5 §4.3.1), ported from the approved round-4 boards
// (`.design/world/interior.js`, same numbers and seeds) onto the page's data: what Page mode shows, never more. One builder
// per station, shared by the four themes and coloured from tokens. The engine places `group` far from the rail, swaps in
// `fog`, and drives every room with one turn (`yaw`: a drag, its inertia, or `face(k)` for a focused or picked item) and
// one picked item; `update` poses `camera` in the group's space and says whether anything is still moving. Text drawn
// into the scene is a picture of the DOM targets' and the sheet's text (the canvas is hidden from the accessibility tree).
export const MAX_ITEMS = 12; // gallery and thumbnail budget. Map coordinates are independent.
export type RoomSpec =
  | { kind: "home"; names: string; note: string | null; count: number } // count: the Home photos
  | { kind: "memories"; items: { title: string; date: string | null }[] }
  | { kind: "together"; points: { x: number; y: number }[] } // the places' map points (basis points, origin top left)
  | { kind: "guestbook"; items: { name: string; body: string }[] }
  | { kind: "zodiac"; slots: number[]; art: (string | undefined)[]; names?: string[] }; // the lit sectors, their renders and names
export type Room = {
  group: THREE.Group;
  camera: THREE.PerspectiveCamera; // in the group's space; `update` sets its lens (the aspect, and the fov when given)
  fog: THREE.FogExp2;
  items: THREE.Object3D[]; // one per item, in data order: the raycast and the DOM targets follow these
  rest: number; // the turn the room opens at
  drift: number; // the room's own idle turn (rad/s) while nothing is picked
  face(k: number): number | null; // the turn that brings item k to the front (null: the camera goes to it instead)
  photos(images: (HTMLImageElement | null)[]): void; // item k's photo; null keeps the motif
  update(dt: number, t: number, intro: number, aspect: number, yaw: number, picked: number | null, fov?: number): boolean;
  dispose(): void;
};
type Fonts = { display: (px: number) => string; body: (px: number) => string };
type Line = [text: string, px: number, kind?: "display" | "body" | "muted", lines?: number];

const ease = (x: number) => x * x * (3 - 2 * x);
// Exponential ease that lands exactly on its target (so a room comes to rest and rendering stops); dt Infinity snaps.
const toward = (value: number, target: number, dt: number, seconds: number) => {
  const next = dt === Infinity ? target : value + (target - value) * (1 - Math.exp(-Math.min(dt, 0.1) / seconds));
  return Math.abs(next - target) < 1e-3 ? target : next;
};
// Portrait screens see a narrow slice: step back so the subject still fits.
const fit = (aspect: number) => (aspect < 1 ? 1 + (1 - aspect) * 0.55 : 1);
const around = (k: number, n: number) => (k * Math.PI * 2) / Math.max(n, 1);

export function buildRoom(spec: RoomSpec, { color, night, brush, fonts, invalidate, theme = "a_dreamy", cozy = false }: { color: ColorOf; night: ColorOf; brush: Brush; fonts: Fonts; invalidate?: () => void; theme?: string; cozy?: boolean }): Room {
  let disposed = false;
  const own: THREE.Texture[] = []; // released with the room; the brush's stay with the world
  const css = (c: THREE.Color) => c.getStyle(THREE.SRGBColorSpace);
  const slots = [0, 1, 2, 3, 4].map((k) => color(`slot-${k}`));
  const [deep, pale] = [color("text"), color("card-bg")].sort((a, b) => a.r + a.g + a.b - b.r - b.g - b.b);

  // A text card in the theme's own fonts. Long text (Vietnamese, real names, a wish) wraps to its line count and shrinks
  // to fit (down to 12 px) instead of being cut; what still does not fit ends with an ellipsis.
  function card(lines: Line[], w = 512, h = 192, ink = color("card-text"), paper: THREE.Color | null = color("card-bg")) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    if (paper) {
      ctx.fillStyle = css(paper);
      ctx.fillRect(0, 0, w, h);
    }
    ctx.fillStyle = css(ink);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const laid = lines.map(([text, size, kind = "display", most = 1]) => {
      const font = (px: number) => (kind === "display" ? fonts.display(px) : fonts.body(px));
      const wrap = (px: number) => {
        ctx.font = font(px);
        const out: string[] = [];
        for (const word of text.split(/\s+/).filter(Boolean)) {
          const last = out.at(-1);
          if (last !== undefined && ctx.measureText(`${last} ${word}`).width <= w * 0.9) out[out.length - 1] = `${last} ${word}`;
          else out.push(word);
        }
        return out;
      };
      let px = size;
      let rows = wrap(px);
      while ((rows.length > most || rows.some((r) => ctx.measureText(r).width > w * 0.9)) && px > 12) rows = wrap(--px);
      if (rows.length > most) {
        rows = rows.slice(0, most);
        let tail = rows[most - 1];
        while (tail.includes(" ") && ctx.measureText(`${tail}…`).width > w * 0.9) tail = tail.slice(0, tail.lastIndexOf(" "));
        rows[most - 1] = `${tail}…`;
      }
      return { rows, px, font, muted: kind === "muted" };
    });
    const height = laid.reduce((sum, l) => sum + l.rows.length * l.px * 1.3, 0);
    let y = (h - height) / 2;
    for (const l of laid) {
      ctx.font = l.font(l.px);
      ctx.globalAlpha = l.muted ? 0.72 : 1;
      for (const row of l.rows) {
        ctx.fillText(row, w / 2, y + (l.px * 1.3) / 2);
        y += l.px * 1.3;
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    own.push(texture);
    return texture;
  }

  // The room's shell: a gradient sky with the theme glow, its fog and two lights (the key light's target in the room, so
  // it shines the same wherever the engine puts the group).
  const elegant = theme === "d_elegant", space = theme === "b_cosmic";
  function shell({ top, bottom, fog = 0.03, glow = color("accent"), light = pale }: { top: THREE.Color; bottom: THREE.Color; fog?: number; glow?: THREE.Color; light?: THREE.Color }) {
    const root = new THREE.Group();
    const sky = mesh(root, new THREE.SphereGeometry(80, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: top }, bottom: { value: bottom }, glow: { value: glow } },
      vertexShader: "varying vec3 p; void main() { p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      fragmentShader: `uniform vec3 top, bottom, glow; varying vec3 p;
        void main() { vec3 c = mix(bottom, top, smoothstep(-.25, .7, p.y));
          c += glow * .2 * pow(max(0., 1. - length(p.xy - vec2(0., .12)) * 1.3), 3.);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    }));
    sky.renderOrder = -1;
    root.add(new THREE.HemisphereLight(light, bottom, 1.15));
    const key = new THREE.DirectionalLight(light, 2.1);
    key.position.set(-4, 9, 6);
    root.add(key, key.target);
    return { root, fog: new THREE.FogExp2(bottom.getHex(), fog), camera: new THREE.PerspectiveCamera(50, 1, 0.1, 160) };
  }
  const dust = (parent: THREE.Object3D, count: number, radius: number, height: number, tint: THREE.Color, size = 0.07) => {
    const random = seeded(77);
    const cloud = points(parent, Array.from({ length: count }, () => v((random() - 0.5) * radius * 2, random() * height, (random() - 0.5) * radius * 2)), tint, size, 0.8, brush.mask);
    cloud.material.blending = THREE.AdditiveBlending;
  };
  const floorOf = (parent: THREE.Object3D, tint: THREE.Color, radius = 12) => {
    if (elegant) {
      rounded(parent, lit(tint), radius * 2, 0.24, radius * 2, 0.06, 0, -0.12, 0);
      return;
    }
    mesh(parent, new THREE.CircleGeometry(radius, 64), lit(tint, { roughness: 0.24, metalness: 0.25 })).rotation.x = -Math.PI / 2;
  };
  // The celestial instrument's bezel, laid on a floor or a table (the orrery round): a fine ring in the theme's line and a
  // jewel at each of the twelve hour marks, in place of the glows the rooms had.
  const dial = (parent: THREE.Object3D, r: number, y = 0.01) => {
    if (!space) return;
    const bezel = group(parent, 0, y, 0);
    bezel.name = "dial";
    mesh(bezel, new THREE.RingGeometry(r, r + 0.03, 96), flat(color("line"), { transparent: true, opacity: 0.75 })).rotation.x = -Math.PI / 2;
    instances(bezel, new THREE.OctahedronGeometry(1), lit(pale, { roughness: 0.25, metalness: 0.4 }), Array.from({ length: 12 }, (_, i) =>
      [Math.sin((i * Math.PI) / 6) * (r + 0.015), 0.05, Math.cos((i * Math.PI) / 6) * (r + 0.015), 0.05, 0.07, 0.05]));
  };
  // The boards' stand-in photo (interior.js): the theme's slot gradient with the image glyph, five in turn.
  let stand: THREE.Texture[] | undefined;
  const standIn = (k: number) =>
    (stand ??= slots.map((slot, i) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 128, height: 160 });
      const ctx = canvas.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, 51, 160);
      g.addColorStop(0, css(slot));
      g.addColorStop(1, css(slots[(i + 2) % 5].clone().lerp(deep, 0.55)));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 160);
      ctx.scale(0.4, 0.4); // the board's 320 × 400 drawing
      ctx.strokeStyle = css(pale);
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 6;
      ctx.lineJoin = "round";
      ctx.strokeRect(110, 160, 100, 80);
      ctx.beginPath();
      ctx.arc(180, 183, 8, 0, Math.PI * 2);
      ctx.moveTo(112, 232);
      ctx.lineTo(142, 200);
      ctx.lineTo(165, 224);
      ctx.lineTo(182, 210);
      ctx.lineTo(208, 234);
      ctx.stroke();
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      own.push(texture);
      return texture;
    }))[k % 5];
  // A photo frame: item k's photo (its stand-in until one loads) and, below it, its card.
  let frameMaterial: THREE.Material | undefined;
  const faces: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; w: number; h: number; plain: THREE.Texture | null }[] = [];
  function framed(parent: THREE.Object3D, w: number, h: number, lines?: Line[]) {
    const frame = group(parent);
    rounded(frame, (frameMaterial ??= lit(pale.clone().lerp(deep, elegant ? 0.92 : cozy ? 0.52 : 0.22), { roughness: 0.32, metalness: 0.3 })), w + 0.16, h + 0.16, 0.1, 0.035, 0, 0, 0);
    if (lines && elegant) {
      rounded(frame, lit(color("accent")), w * 0.32, 0.14, 0.06, 0.01, 0, h / 2 + 0.09, 0.02);
    } else if (lines && space) {
      instances(frame, new THREE.BoxGeometry(0.05, 0.08, 0.02), flat(pale), Array.from({ length: 12 }, (_, i) =>
        [(i % 2 ? 1 : -1) * (w / 2 + 0.04), (Math.floor(i / 2) - 2.5) * h / 6, 0.05, 1, 1, 1]));
    }
    // Keep printed image colors under the room lights, as with the caption card below.
    const photo = mesh(frame, new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: standIn(faces.length), toneMapped: false }), 0, 0, 0.056);
    photo.name = "photo";
    faces.push({ mesh: photo, w, h, plain: photo.material.map });
    if (lines) mesh(frame, new THREE.PlaneGeometry(w + 0.16, (w + 0.16) * 0.375), new THREE.MeshBasicMaterial({ map: card(lines), toneMapped: false }), 0, -h / 2 - 0.36, 0.01);
    return frame;
  }
  const lifts = (n: number) => Array.from({ length: n }, () => 0);

  type Built = Omit<Room, "group" | "fog" | "camera" | "photos" | "dispose"> & { shell: ReturnType<typeof shell> };
  const builders: Record<RoomSpec["kind"], () => Built> = {
    // Home: the names float in the middle, a ring of the Home photos turns around them.
    home() {
      const { names, note, count } = spec as Extract<RoomSpec, { kind: "home" }>;
      const s = shell({ top: color("bg").clone().lerp(pale, 0.25), bottom: color("bg") });
      const title = mesh(s.root, new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshBasicMaterial({
        map: card([[names, 84]], 1024, 256, color("text"), null), transparent: true, toneMapped: false,
      }), 0, 3.55, -0.6);
      if (note) mesh(s.root, new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshBasicMaterial({ map: card([[note, 44, "body", 3]], 640, 240), toneMapped: false }), 0, 2.75, -0.6);
      const carousel = group(s.root);
      const n = Math.min(count, MAX_ITEMS);
      const items = Array.from({ length: n }, (_, k) => {
        const a = around(k, n);
        const holder = group(carousel, Math.sin(a) * 3.6, 1.25 + Math.sin(k * 1.7) * 0.22, Math.cos(a) * 3.6);
        return framed(holder, 1, 1.25);
      });
      floorOf(s.root, color("bg").clone().lerp(deep, 0.12), 9);
      dial(s.root, 4.4);
      dust(s.root, 140, 7, 5, color("accent"));
      const lift = lifts(n);
      return {
        shell: s, items, rest: 0, drift: 0.08, face: (k) => around(k, n),
        update(dt, t, intro, aspect, yaw, picked) {
          carousel.rotation.y = -yaw;
          items.forEach((item, k) => {
            lift[k] = toward(lift[k], picked === k ? 1 : 0, dt, 0.2);
            const a = around(k, n);
            const out = lift[k] * 1.8; // comes forward along its own spoke
            item.position.set(Math.sin(a) * out, Math.sin(t * 0.8 + k) * 0.06 * (1 - lift[k]) + lift[k] * 0.5, Math.cos(a) * out);
            item.rotation.y = yaw; // every photo faces you as the ring turns
            item.scale.setScalar(1 + lift[k] * 0.4);
          });
          title.position.y = 3.55 + Math.sin(t * 0.6) * 0.05;
          s.camera.position.set(0, 2.6, (8.4 + 3 * (1 - ease(intro))) * fit(aspect));
          s.camera.lookAt(0, 2.2, 0);
          return lift.some((x, k) => x !== (picked === k ? 1 : 0));
        },
      };
    },

    // Memories: a round gallery around you; drag to turn it, tap a frame to bring it forward.
    memories() {
      const data = (spec as Extract<RoomSpec, { kind: "memories" }>).items.slice(0, MAX_ITEMS);
      const s = shell({ top: color("bg").clone().lerp(pale, 0.35), bottom: color("bg").clone().lerp(deep, 0.1), fog: 0.035 });
      const wall = group(s.root);
      const R = 4.6;
      const n = data.length;
      // Up to four memories stand in an arc in front of you, all in view on arrival (Codex review 8); more go round.
      const small = n <= 4;
      const angle = (k: number) => (small ? (k - (n - 1) / 2) * 0.36 : around(k, n));
      const half = Math.sin(((n - 1) / 2) * 0.36) * R + 1.05; // the arc's half width, frame and margin included
      const items = data.map(({ title, date }, k) => {
        const a = angle(k);
        const holder = group(wall, Math.sin(a) * R, 1.8, -Math.cos(a) * R);
        holder.rotation.y = -a;
        const frame = framed(holder, 1.3, 1.62, date ? [[title, 54], [date, 30, "muted"]] : [[title, 54]]);
        return frame;
      });
      floorOf(s.root, color("bg").clone().lerp(deep, 0.2));
      dial(s.root, 1.3);
      dust(s.root, 90, 6, 4, pale, 0.05);
      const lift = lifts(n);
      return {
        shell: s, items, rest: 0, drift: small ? 0 : 0.05, face: angle,
        update(dt, t, intro, aspect, yaw, picked, fov = s.camera.fov) {
          wall.rotation.y = yaw;
          items.forEach((item, k) => {
            lift[k] = toward(lift[k], picked === k ? 1 : 0, dt, 0.2);
            item.position.set(0, Math.sin(t * 0.7 + k * 1.3) * 0.04, lift[k] * 2.1);
            item.scale.setScalar(1 + lift[k] * 0.2);
          });
          // a small arc: far enough back that the whole group fits the lens's width
          const fits = small ? half / (Math.tan(((fov / 2) * Math.PI) / 180) * aspect) - R : 0;
          s.camera.position.set(0, 1.85, Math.max(2.2 + (fit(aspect) - 1) * 2.2, fits) + 3 * (1 - ease(intro)));
          s.camera.lookAt(0, 1.6, -R);
          return lift.some((x, k) => x !== (picked === k ? 1 : 0));
        },
      };
    },

    // Together: the map as a round chart table in the celestial instrument's language (the orrery round, 2026-12-12: a
    // turned rim, a fine bezel with twelve jewels, no aura), the places' drawing inscribed in it, the route drawing in on
    // arrival and the pins dropping in one after another. Drag to turn it; a pin brings the camera to it (its place opens
    // in the sheet).
    together() {
      const spots = (spec as Extract<RoomSpec, { kind: "together" }>).points;
      const s = shell({ top: color("bg").clone().lerp(pale, 0.4), bottom: color("bg"), fog: 0.02 });
      const random = seeded(311);
      const map = group(s.root);
      map.name = "map";
      const cosmic = theme === "b_cosmic";
      const dense = spots.length > MAX_ITEMS;
      const W = 7.2, D = 5.2, R = 4.75; // the drawing (W × D, half diagonal 4.44) inside the round face
      const edge = cosmic ? color("line") : elegant ? deep : pale.clone().lerp(deep, 0.3);
      const land = cosmic ? color("bg") : elegant ? pale.clone().lerp(deep, 0.14) : slots[3].clone().lerp(pale, 0.55);
      if (elegant) {
        rounded(map, lit(edge), 8.1, 0.45, 6.1, 0.06, 0, -0.29, 0);
        rounded(map, lit(land), 7.92, 0.09, 5.92, 0.04, 0, -0.04, 0);
        const blocks: Item[] = [];
        for (let x = -3; x <= 3; x++) for (let z = -2; z <= 2; z++) {
          if (x === 0 || z === 0 || random() < 0.22) continue;
          const h = 0.08 + random() * 0.31;
          blocks.push([x, h / 2, z, 0.78, h, 0.72, pale.clone().lerp(deep, random() * 0.35)]);
        }
        instances(map, new THREE.BoxGeometry(), lit(new THREE.Color(1, 1, 1)), blocks);
      } else {
        mesh(map, new THREE.CylinderGeometry(R + 0.22, R + 0.06, 0.5, 96), lit(edge, { roughness: 0.45, metalness: 0.12 }), 0, -0.27, 0);
        mesh(map, new THREE.CircleGeometry(R, 96), lit(land, { roughness: 0.9 }), 0, 0.005, 0).rotation.x = -Math.PI / 2;
        dial(map, R - 0.16, 0.02);
        const water = mesh(map, new THREE.CircleGeometry(1, 48), lit(color("line").clone().lerp(land, 0.55), { roughness: 0.12, metalness: 0.35 }), 2.1, 0.02, 1.3); // a quiet lake, not a bright patch
        water.rotation.x = -Math.PI / 2;
        water.scale.set(1.3, 0.75, 1);
        const white = new THREE.Color(1, 1, 1);
        // Low relief leaves room for the pins. Each atlas has its own terrain; the engraved contours are the theme's line.
        if (cosmic) {
          const loops = [0.65, 1.2, 1.85, 2.35].map((r): Item => [0, 0.025, 0, 1.32 * r, 1, r]);
          instances(map, new THREE.TorusGeometry(1, 0.007, 4, 80).rotateX(Math.PI / 2), flat(color("line"), { transparent: true, opacity: 0.7 }), loops);
        }
        const hill = cosmic ? new THREE.IcosahedronGeometry(0.65, 1) :
          new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
        instances(map, hill, lit(white, { roughness: 0.85 }),
          Array.from({ length: cosmic ? 7 : 14 }, () => {
            const r = 0.35 + random() * 0.55;
            return [(random() - 0.5) * (W - 1.4), 0, (random() - 0.5) * (D - 1.4) - 0.3, r, r * (0.35 + random() * 0.4), r, slots[Math.floor(random() * 5)].clone().lerp(pale, 0.45), random() * 6];
          }));
        const trunks: Parameters<typeof instances>[3] = [], crowns: Parameters<typeof instances>[3] = [];
        for (let i = 0; i < (cozy ? 48 : 24); i++) {
          const x = (random() - 0.5) * (W - 0.6), z = (random() - 0.5) * (D - 0.6), r = 0.5 + random() * 0.5;
          if (Math.hypot(x - 2.1, (z - 1.3) * 1.6) < 1.5) continue;
          trunks.push([x, 0.12 * r, z, 0.05 * r, 0.24 * r, 0.05 * r, deep]);
          crowns.push([x, 0.42 * r, z, 0.2 * r, 0.42 * r, 0.2 * r, slots[Math.floor(random() * 5)]]);
        }
        if (cozy) instances(map, new THREE.CylinderGeometry(1, 1, 1, 8), lit(white), trunks);
        // Contact patches keep the little trees and crystals grounded on the map.
        instances(map, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
          flat(color("map-shadow"), { map: brush.mask, transparent: true, opacity: 0.48, depthWrite: false }),
          crowns.map(([x, , z, r]) => [x + r * 0.5, 0.015, z, r * 4, 1, r * 3]));
        const canopy = cozy ? new THREE.ConeGeometry(1, 1, 12) : cosmic ? new THREE.OctahedronGeometry(1) :
          new THREE.SphereGeometry(1, 12, 8);
        instances(map, canopy, lit(white, { roughness: 0.7 }), crowns);
      }
      const at = spots.map(({ x, y }) => [(x / 10000 - 0.5) * W, (y / 10000 - 0.5) * D] as const);
      const route = !dense && at.length > 1 ? new THREE.CatmullRomCurve3(at.map(([x, z]) => v(x, elegant ? 0.44 : 0.04, z))) : null;
      let path: THREE.Mesh | null = null, traveller: THREE.Mesh | null = null;
      if (route) {
        path = mesh(map, new THREE.TubeGeometry(route, 120, 0.035, 8), lit(color("accent").clone().lerp(deep, 0.25), { roughness: 0.4 }));
        path.name = "route";
        traveller = orb(map, lit(pale, { roughness: 0.2, metalness: 0.3 }), 0.08, 0, 0.1, 0);
      }
      const accent = flat(color("accent"));
      const stem = lit(deep);
      const rim = lit(pale.clone().lerp(deep, 0.2), { roughness: 0.25, metalness: 0.55 }); // a fine metal bezel, not a gold ring
      const back = lit(pale);
      if (dense) {
        instances(map, new THREE.CylinderGeometry(0.018, 0.025, 1.3, 6), stem, at.map(([x,z]) => [x, 0.65, z, 1, 1, 1]));
      }
      const matrix = new THREE.Matrix4();
      const markers = dense ? instances(map, new THREE.SphereGeometry(0.12, 12, 8), accent,
        at.map(([x,z]) => [x, 1.3, z, 1, 1, 1])) : null;
      if (markers) markers.name = "place-markers";
      const emblem = cosmic ? "✦" : elegant ? "◆" : cozy ? "♥" : "☁";
      const motif = dense ? null : card([[emblem, 68, "body"]], 128, 128, color("accent-text"), color("bg"));
      const heads = at.map(([x, z]) => {
        const pin = group(map, x, 0, z);
        if (dense) return { head: group(pin, 0, 1.3, 0), pin, mark: null };
        mesh(pin, new THREE.CircleGeometry(0.1, 24), flat(deep), 0, 0.03, 0).rotation.x = -Math.PI / 2;
        // The open place's mark widens on the map under its pin.
        const mark = mesh(pin, new THREE.RingGeometry(0.2, 0.235, elegant ? 4 : 48), flat(deep, { transparent: true, opacity: 0, depthWrite: false }), 0, elegant ? 0.41 : 0.035, 0);
        mark.rotation.x = -Math.PI / 2;
        mesh(pin, new THREE.CylinderGeometry(0.022, 0.022, 1.1, 10), stem, 0, 0.55, 0);
        const head = group(pin, 0, 1.3, 0);
        const photo = mesh(head, elegant ? new THREE.PlaneGeometry(0.64, 0.64) : new THREE.CircleGeometry(0.36, 40), new THREE.MeshBasicMaterial({ map: motif, toneMapped: false }), 0, 0, 0.012);
        photo.name = "photo";
        faces.push({ mesh: photo, w: 1, h: 1, plain: motif }); // a pin keeps the motif it opened with
        if (elegant) rounded(head, rim, 0.71, 0.71, 0.05, 0.02, 0, 0, -0.02);
        else {
          mesh(head, new THREE.TorusGeometry(0.37, 0.022, 10, 48), rim);
          mesh(head, new THREE.CircleGeometry(0.39, 40), back, 0, 0, -0.01).rotation.y = Math.PI;
        }
        return { head, pin, mark: mark as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> };
      });
      const lift = lifts(heads.length);
      let zoom = 0;
      const target = v(0, 0, 0), look = v(0, 0, 0), centre = v(0, 0.5, 0), inverse = new THREE.Quaternion();
      return {
        shell: s, items: heads.map((x) => x.head), rest: 0.35, drift: 0, face: () => null,
        update(dt, t, intro, aspect, yaw, picked) {
          map.rotation.y = -yaw;
          map.updateMatrixWorld();
          const drawn = ease(intro);
          if (path) path.geometry.setDrawRange(0, Math.floor((path.geometry.index!.count * drawn) / 3) * 3);
          if (traveller) {
            traveller.visible = intro >= 1;
            traveller.position.copy(route!.getPoint((t * 0.06) % 1)).setY(elegant ? 0.52 : 0.12);
          }
          const chosen = picked !== null && heads[picked] ? picked : null;
          zoom = toward(zoom, chosen === null ? 0 : 1, dt, 0.28);
          if (chosen !== null) {
            heads[chosen].pin.getWorldPosition(target);
            s.root.worldToLocal(target);
          }
          look.lerpVectors(centre, target.clone().setY(1.2), zoom);
          const halfWidth = Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2)) * aspect;
          const overview = Math.max(8.2 * fit(aspect), 4.95 / halfWidth + 1.6);
          const distance = THREE.MathUtils.lerp(overview, 5.6 * fit(aspect), zoom) + 4 * (1 - ease(intro));
          const tilt = 0.84 - 0.2 * zoom;
          s.camera.position.set(look.x, look.y + Math.sin(tilt) * distance, look.z + Math.cos(tilt) * distance);
          s.camera.lookAt(look);
          inverse.copy(map.quaternion).invert();
          let dirty = false;
          heads.forEach((item, k) => {
            lift[k] = toward(lift[k], chosen === k ? 1 : 0, dt, 0.16);
            // One after another as you arrive: each pin falls the last 1.2 units onto its place.
            const fall = 1.2 * (1 - ease(Math.min(1, Math.max(0, (intro - (0.4 * k) / Math.max(heads.length, 1)) / 0.6))));
            if (markers) {
              const y = 1.3 + lift[k] * 0.45 + fall;
              if (item.head.position.y === y && item.head.scale.x === 1 + lift[k]) return;
              dirty = true;
              item.head.position.y = y;
              item.head.scale.setScalar(1 + lift[k]);
              item.head.updateMatrix();
              markers.setMatrixAt(k, matrix.multiplyMatrices(item.pin.matrix, item.head.matrix));
              return;
            }
            item.head.position.y = 1.3 + lift[k] * 0.45 + Math.sin(t * 1.4 + k) * 0.03 + fall;
            item.head.scale.setScalar(1 + lift[k] * 0.4);
            item.mark!.material.opacity = 0.65 * lift[k];
            item.mark!.scale.setScalar(1 + lift[k] * 0.8);
            item.head.quaternion.copy(inverse).multiply(s.camera.quaternion); // the photo always faces you
          });
          if (markers && dirty) {
            markers.instanceMatrix.needsUpdate = true;
            markers.computeBoundingSphere();
          }
          return zoom !== (chosen === null ? 0 : 1) || lift.some((x, k) => x !== (chosen === k ? 1 : 0));
        },
      };
    },

    // Wishes: inside the post box, envelopes drift; tap one and it opens to its letter.
    guestbook() {
      const data = (spec as Extract<RoomSpec, { kind: "guestbook" }>).items.slice(0, MAX_ITEMS);
      const s = shell({ top: color("bg").clone().lerp(deep, 0.3), bottom: color("bg").clone().lerp(color("accent"), 0.12), fog: 0.03 });
      if (cozy) brush.glow(s.root, pale, 0.55, 0, 4.3, -1.4, 5, 1.1); // light falls in through the post slot
      const paper = lit(pale.clone().lerp(new THREE.Color(1, 1, 1), 0.4), { roughness: 0.8 });
      const seal = lit(color("accent"), { roughness: 0.3 });
      const flapShape = new THREE.Shape([new THREE.Vector2(-0.47, 0), new THREE.Vector2(0.47, 0), new THREE.Vector2(0, -0.34)]);
      const n = data.length;
      const envelopes = data.map(({ name, body }, k) => {
        const holder = group(s.root);
        const object = group(holder);
        const letter = new THREE.MeshBasicMaterial({ map: card([[body, 40, "body", 4], [`— ${name}`, 30, "muted"]], 512, 320), toneMapped: false });
        const sheet = mesh(object, new THREE.PlaneGeometry(0.84, 0.52), letter, 0, 0, -0.005);
        rounded(object, paper, 0.96, 0.6, 0.03, 0.012, 0, 0, 0);
        const flap = group(object, 0, 0.3, 0.017);
        mesh(flap, new THREE.ShapeGeometry(flapShape), lit(slots[k % 5].clone().lerp(pale, 0.3), { side: THREE.DoubleSide }));
        if (elegant) {
          mesh(object, new THREE.BoxGeometry(0.11, 0.11, 0.025), seal, 0, -0.02, 0.034).rotation.z = Math.PI / 4;
        } else if (space) {
          mesh(object, new THREE.OctahedronGeometry(0.09), seal, 0, -0.02, 0.035);
        } else if (cozy) {
          orb(object, seal, 0.06, 0, -0.02, 0.03).scale.z = 0.35;
        } else {
          heart(object, seal, 0.075).position.set(0, -0.02, 0.04);
        }
        return { holder, object, sheet, flap, open: 0 };
      });
      const rest = v(0, 0, 0), reading = v(0, 0, 0);
      return {
        shell: s, items: envelopes.map((x) => x.object), rest: 0, drift: 0.06,
        face: (k) => Math.PI - around(k, n), // the ring's front is towards the camera
        update(dt, t, intro, aspect, yaw, picked) {
          const back = fit(aspect);
          s.camera.position.set(0, 2.2, (6.6 + 3 * (1 - ease(intro))) * back);
          s.camera.lookAt(0, 2.1, 0);
          reading.set(0, 1.85, s.camera.position.z - 4.3 * back);
          envelopes.forEach((item, k) => {
            const a = yaw + around(k, n);
            rest.set(Math.sin(a) * 2.5, 1.2 + (k % 3) * 0.7 + Math.sin(t * 0.9 + k) * 0.12, -Math.cos(a) * 2.6 - 0.4);
            item.open = toward(item.open, picked === k ? 1 : 0, dt, 0.22);
            item.holder.position.copy(rest).lerp(reading, ease(item.open));
            // Turned to the camera in the room's own space (lookAt would aim at world coordinates, and the room is moved).
            item.holder.rotation.y = Math.atan2(s.camera.position.x - item.holder.position.x, s.camera.position.z - item.holder.position.z);
            item.object.rotation.z = (1 - item.open) * Math.sin(t * 0.7 + k) * 0.18;
            item.flap.rotation.x = Math.PI * 0.92 * ease(Math.min(1, item.open * 1.6));
            item.sheet.position.y = 0.5 * ease(Math.max(0, item.open * 1.6 - 0.6));
            item.sheet.position.z = item.sheet.position.y > 0.05 ? 0.03 : -0.005;
            item.holder.scale.setScalar(1.3 + 0.35 * item.open);
          });
          return envelopes.some((x, k) => x.open !== (picked === k ? 1 : 0));
        },
      };
    },

    // Zodiac: inside the dome, only the galaxy, the partners' two signs (frameless, as on the approved atlas) and each
    // sign's name below it (owner, 2026-12-12: "just focus the Zodiac design"). The pair turns with the guest's facing.
    zodiac() {
      const { slots: lit12, art, names = [] } = spec as Extract<RoomSpec, { kind: "zodiac" }>;
      const s = shell({ top: night("bg"), bottom: night("bg").clone().lerp(night("line"), 0.045), fog: 0.006,
        glow: night("line").clone().multiplyScalar(0.26), light: night("text") });
      const random = seeded(4242);
      points(s.root, Array.from({ length: 1800 }, () => {
        const u = random() * 2 - 1, a = random() * Math.PI * 2, r = 40 + random() * 20;
        return v(Math.sqrt(1 - u * u) * Math.cos(a) * r, Math.abs(u) * r * 0.9 - 4, Math.sqrt(1 - u * u) * Math.sin(a) * r);
      }), night("text"), 0.35, 0.9, brush.mask).material.fog = false;
      const galaxy = group(s.root, 0, -2.4, -3);
      galaxy.name = "galaxy";
      if (space) galaxy.rotation.x = -1.2;
      else galaxy.position.set(0, 0, -14);
      points(galaxy, Array.from({ length: cozy ? 420 : 2600 }, (_, i) => {
        if (cozy) {
          // A low field of warm stars.
          return v((random() - 0.5) * 36, -8 + random() ** 2 * 8, -random() * 8);
        }
        if (!space && !elegant) {
          // Two rolling banks of stardust.
          const x = (random() - 0.5) * 42;
          const wave = Math.sin(x * 0.38 + (i % 2) * Math.PI);
          return v(x, -5 + wave * 1.6 + (random() - 0.5) * 2.5, -random() * 4);
        }
        if (elegant) {
          const x = (random() - 0.5) * 42;
          return v(x, x * 0.43 - 4 + (random() + random() - 1) * 6, -random() * 6);
        }
        const r = Math.pow(random(), 0.8) * 7.5;
        const a = (i % 2) * Math.PI + r * 0.75 + (random() - 0.5) * 0.9;
        return v(Math.cos(a) * r, Math.sin(a) * r, (random() - 0.5) * 0.3);
      }), cozy ? slots[2] : night("text"), cozy ? 0.46 : 0.16, 0.9, brush.mask).material.blending = THREE.AdditiveBlending;
      if (space) brush.glow(galaxy, night("line"), 0.55, 0, 0, 0.2, 4, 4); // the galaxy's cool core
      const wheel = group(s.root, 0, 1.6, 0);
      wheel.name = "pair";
      const R = 5.4;
      const loader = new THREE.TextureLoader();
      const signs = lit12.slice(0, 2).map((sector, k) => {
        const holder = group(wheel);
        holder.name = `sign:${sector}`;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false, opacity: 0 }));
        sprite.visible = false; // until its render has loaded: never a blank card
        const url = art[k];
        if (url) {
          const texture = loader.load(url, () => {
            if (disposed) return;
            sprite.visible = true;
            invalidate?.();
          });
          texture.colorSpace = THREE.SRGBColorSpace;
          own.push(texture);
          sprite.material.map = texture;
        }
        holder.add(sprite);
        // The sign's name engraved below it, spaced like the approved atlas's captions.
        const name = (names[k] ?? "").toLocaleUpperCase();
        const caption = mesh(holder, new THREE.PlaneGeometry(2.4, 0.3), new THREE.MeshBasicMaterial({
          map: card([[[...name].join("\u2009"), 56, "display"]], 640, 80, night("text"), null), transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false,
        }));
        caption.name = "caption";
        caption.visible = !!name;
        // Separate portraits for shared or adjacent sectors while keeping the dial at their midpoint.
        const gap = lit12.length < 2 ? 0 : ((lit12[1] - lit12[0] + 18) % 12) - 6;
        const offset = lit12.length === 2 && Math.abs(gap) < 2 ? (k ? 1 : -1) * (Math.sign(gap) || 1) * (1 - Math.abs(gap) / 2) : 0;
        return { holder, sprite, caption, angle: ((lit12[0] + (k ? gap : 0) + 0.5 + offset) * Math.PI) / 6 };
      });
      const lift = lifts(signs.length);
      let zoom = 0;
      const rest = signs.length ? signs.reduce((sum, x) => sum + x.angle, 0) / signs.length : 0; // the pair faces you
      // How far either sign stands to the side of the facing line (sectors apart: 1 is 15 degrees each side, 6 is 90).
      const reach = Math.max(0.5, ...signs.map((x) => Math.abs(Math.sin(x.angle - rest))));
      return {
        shell: s, items: signs.map((x) => x.holder), drift: 0, rest,
        face: (k) => signs[k]?.angle ?? null,
        update(dt, t, intro, aspect, yaw, picked) {
          // Portrait: a smaller pair seen from further back, so both signs and their names stay in view.
          const scale = aspect < 1 ? 0.6 : 1;
          const signSize = cozy && aspect < 1 ? 2.6 : aspect < 1 ? 3.6 : 3.1;
          const captionScale = aspect < 1 ? 1.5 : 1.15;
          wheel.scale.setScalar(scale);
          wheel.rotation.y = yaw;
          galaxy.rotation.z = space ? t * 0.02 : Math.sin(t * 0.08) * 0.04;
          signs.forEach((item, k) => {
            lift[k] = toward(lift[k], picked === k ? 1 : 0, dt, 0.22);
            // Each sign rises into place and comes into view as you arrive, the second a beat after the first.
            const seen = ease(Math.min(1, Math.max(0, intro * 1.4 - 0.2 - k * 0.15)));
            item.holder.position.set(Math.sin(item.angle) * R, 0.25 + lift[k] * 0.3 + Math.sin(t * 0.8 + k) * 0.08 - 0.5 * (1 - seen), -Math.cos(item.angle) * R);
            const diameter = (signSize + lift[k] * 0.5) / scale;
            item.sprite.scale.setScalar(diameter);
            item.sprite.material.opacity = seen;
            item.caption.position.y = -diameter * 0.42;
            item.caption.scale.setScalar(captionScale / scale); // one size in the world, whatever the pair's scale
            item.caption.rotation.y = -yaw;
            item.caption.material.opacity = seen;
          });
          zoom = toward(zoom, picked === null || !signs[picked] ? 0 : 1, dt, 0.3);
          const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2)) * aspect);
          const pairZ = -R * scale * Math.sqrt(1 - reach * reach);
          // Room for the whole sign art and its name at the ends of the pair, with a clear margin.
          const margin = aspect < 1 ? Math.max(signSize * 0.5, 1.2 * captionScale) + 0.35 : signSize * 0.8 + 0.3;
          const depth = (R * scale * reach + margin) / Math.tan(half);
          const z = THREE.MathUtils.lerp(pairZ, -R * scale, zoom);
          const distance = depth * (1 - 0.3 * zoom) + 3 * (1 - ease(intro));
          s.camera.position.set(0, 2.1 + distance * 0.1, z + distance);
          s.camera.lookAt(0, 1.9, z);
          return zoom !== (picked === null || !signs[picked] ? 0 : 1) || lift.some((x, k) => x !== (picked === k ? 1 : 0));
        },
      };
    },
  };

  const { shell: s, update, ...room } = builders[spec.kind]();
  if (cozy && (spec.kind === "home" || spec.kind === "together")) {
    const furnishings: Item[] = spec.kind === "home" ? [
      [-2.25, 0.27, -1.8, 1.6, 0.52, 0.7, slots[0]],
      [-2.25, 0.6, -1.8, 1.76, 0.18, 0.82, slots[2]],
      [2.35, 0.42, -2.2, 0.82, 0.82, 0.82, slots[3]],
      [2.35, 0.88, -2.2, 0.95, 0.14, 0.95, slots[4]],
    ] : [
      [0, -0.65, 0, 6.6, 0.23, 6.6, slots[2]],
      [-2.52, -1.23, 0, 0.55, 0.95, 3.66, slots[0]],
      [2.52, -1.23, 0, 0.55, 0.95, 3.66, slots[0]],
    ];
    const parent = spec.kind === "together" ? s.root.getObjectByName("map")! : s.root;
    instances(parent, new RoundedBoxGeometry(1, 1, 1, 1, 0.12),
      lit(color("card-bg"), { roughness: 0.74 }), furnishings).name = "cozy-furnishings";
  }
  // The set continues beyond the interactive objects. Its motion follows the same
  // idle clock, independent of the guest turning the carousel or moving the map.
  const chart = spec.kind === "together";
  const twinkle = spec.kind === "zodiac" ? null : group(s.root);
  const rng = seeded(467);
  const glow = color("accent");
  const white = new THREE.Color(1, 1, 1);
  if (twinkle) {
    twinkle.name = "drift";
    const lights: Item[] = [], threads: THREE.Vector3[] = [];
    if (space) {
      // Faint linked stars and a second, more distant plane of lights.
      for (let i = 0; i < 11; i++) {
        let p = v((rng() - 0.5) * 32, 6 + rng() * 8, -12 - rng() * 9);
        for (let j = 0; j < 6; j++) {
          const q = p.clone().add(v(rng() * 2, rng() * 3 - 1.5, rng() - 0.5));
          threads.push(p, q);
          lights.push([q.x, q.y, q.z, 0.065, 0.065, 0.065, j % 2 ? glow : night("text")]);
          p = q;
        }
      }
      points(twinkle, Array.from({ length: 680 }, () => v(rng() * 36 - 18, rng() * 29 - 12, -7 - rng() * 18)),
        night("text"), 0.125, 0.8, brush.mask);
    }
    if (cozy) {
      // Two strands of warm bulbs with a gravity sag between posts.
      for (let layer = 0; layer < 2; layer++) {
        const strand = Array.from({ length: 19 }, (_, k) => v((k - 9) * 1.28,
          5.6 + 0.052 * (k - 9) ** 2 + layer * 2.8, -8 - layer * 5));
        strand.forEach((p, k) => {
          if (k) threads.push(strand[k - 1], p);
          lights.push([p.x, p.y - 0.12, p.z, 0.11, 0.17, 0.11, k % 2 ? slots[2] : pale]);
        });
      }
    } else if (!space && !elegant) {
      for (let i = 0; i < 12; i++) {
        const x = (i % 2 ? 1 : -1) * (4 + rng() * 9);
        brush.glow(twinkle, pale.clone().lerp(slots[i % 5], 0.32), 0.61,
          x, rng() * 10 - 1, -10 - rng() * 8, 9, 4, false, true);
      }
    }
    if (lights.length) {
      instances(s.root, new THREE.SphereGeometry(1, 10, 6), flat(white), lights);
      s.root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(threads),
        new THREE.LineBasicMaterial({ color: glow, transparent: true, opacity: 0.38 })));
    }
    points(twinkle, Array.from({ length: 140 }, () => v(rng() * 24 - 12, rng() * 13 - 4, -3 - rng() * 10)), glow, 0.13, 0.68, brush.mask);
  }
  if (chart && !elegant) {
    // A tiered pedestal anchors the atlas and separates the markers from the ground.
    const floor = group(s.root, 0, -1.56, 0);
    mesh(floor, new THREE.CylinderGeometry(5.1, 5.5, 0.42, 96), lit(deep.clone().lerp(pale, 0.36)), 0, -0.22);
    mesh(floor, new THREE.CylinderGeometry(3, 3.35, 1.05, 64), lit(deep), 0, 0.51);
    mesh(floor, new THREE.TorusGeometry(5.28, 0.018, 6, 96), flat(color("line"))).rotation.x = Math.PI / 2;
    const ticks = Array.from({ length: 72 }, (_, i): Item => {
      const a = Math.PI * i / 36;
      return [Math.sin(a) * 5.12, 0.02, Math.cos(a) * 5.12, 0.02, 0.03, i % 6 ? 0.12 : 0.3, color("line"), a];
    });
    instances(floor, new THREE.BoxGeometry(1, 1, 1), flat(white), ticks);
    brush.shadow(floor, 0, 0.015, 0, 10, 8, 0.42);
  }
  s.root.name = `room:${spec.kind}`;
  room.items.forEach((item) => (item.name ||= "item"));
  const shown = new Map<number, THREE.Texture>();
  return {
    ...room,
    update(dt, t, intro, aspect, yaw, picked, fov) {
      twinkle?.position.set(0.68 * Math.sin(t * 0.14), 0.21 * Math.sin(t * 0.27), 0);
      if (fov) s.camera.fov = fov;
      s.camera.aspect = aspect;
      return update(dt, t, intro, aspect, yaw, picked);
    },
    group: s.root,
    camera: s.camera,
    fog: s.fog,
    photos(images) {
      faces.forEach((face, k) => {
        const image = images[k];
        const previous = shown.get(k);
        if (image ? previous?.image === image : !previous) return;
        previous?.dispose();
        const next = image ? cover(image, face.w, face.h) : null;
        if (next) shown.set(k, next);
        else shown.delete(k);
        face.mesh.material.map = next ?? face.plain;
        face.mesh.material.needsUpdate = true;
      });
    },
    dispose() {
      disposed = true;
      dispose(s.root, [...own, ...shown.values()], false);
      shown.clear();
    },
  };
}
