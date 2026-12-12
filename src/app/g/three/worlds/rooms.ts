import * as THREE from "three";
import { cover, flat, group, instances, lit, mesh, orb, points, rounded, seeded, v, type Brush } from "./kit";
import type { ColorOf } from "./types";

// The walk-in rooms (T5.3 step 5, Q185, design 5 §4.3.1), ported from the approved round-4 boards
// (`.design/world/interior.js`, same numbers and seeds) onto the page's data: what Page mode shows, never more. One builder
// per station, shared by the four themes and coloured from tokens. The engine places `group` far from the rail, swaps in
// `fog`, and drives every room with one turn (`yaw`: a drag, its inertia, or `face(k)` for a focused or picked item) and
// one picked item; `update` poses `camera` in the group's space and says whether anything is still moving. Text drawn
// into the scene is a picture of the DOM targets' and the sheet's text (the canvas is hidden from the accessibility tree).
export const MAX_ITEMS = 12; // shortcut: a room holds the first 12 (the sheet lists all); more needs paging inside
export type RoomSpec =
  | { kind: "home"; names: string; note: string | null; count: number } // count: the Home photos
  | { kind: "memories"; items: { title: string; date: string | null }[] }
  | { kind: "together"; points: { x: number; y: number }[] } // the places' map points (basis points, origin top left)
  | { kind: "guestbook"; items: { name: string; body: string }[] }
  | { kind: "zodiac"; slots: number[]; art: (string | undefined)[] }; // the lit sectors and their sign renders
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

export function buildRoom(spec: RoomSpec, { color, night, brush, fonts }: { color: ColorOf; night: ColorOf; brush: Brush; fonts: Fonts }): Room {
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
    mesh(parent, new THREE.CircleGeometry(radius, 64), lit(tint, { roughness: 0.24, metalness: 0.25 })).rotation.x = -Math.PI / 2;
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
  const faces: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial | THREE.MeshBasicMaterial>; w: number; h: number; plain: THREE.Texture | null }[] = [];
  function framed(parent: THREE.Object3D, w: number, h: number, lines?: Line[]) {
    const frame = group(parent);
    rounded(frame, (frameMaterial ??= lit(pale.clone().lerp(deep, 0.22), { roughness: 0.32, metalness: 0.3 })), w + 0.16, h + 0.16, 0.1, 0.035, 0, 0, 0);
    const photo = mesh(frame, new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: standIn(faces.length), roughness: 0.45 }), 0, 0, 0.056);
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
      brush.glow(s.root, color("accent"), 0.5, 0, 2.3, -0.4, 7, 4.5);
      const carousel = group(s.root);
      const n = Math.min(count, MAX_ITEMS);
      const items = Array.from({ length: n }, (_, k) => {
        const a = around(k, n);
        const holder = group(carousel, Math.sin(a) * 3.6, 1.25 + Math.sin(k * 1.7) * 0.22, Math.cos(a) * 3.6);
        return framed(holder, 1, 1.25);
      });
      floorOf(s.root, color("bg").clone().lerp(deep, 0.12), 9);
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
        brush.glow(holder, pale, 0.3, 0, 0.2, -0.2, 3.2, 3.6, true);
        return frame;
      });
      floorOf(s.root, color("bg").clone().lerp(deep, 0.2));
      mesh(s.root, new THREE.RingGeometry(1.2, 1.32, 64), flat(color("accent"), { transparent: true, opacity: 0.55 }), 0, 0.01, 0).rotation.x = -Math.PI / 2;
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

    // Together: the map as a table-top diorama with the route through the pins; drag to turn it, a pin brings the camera
    // to it (its place opens in the sheet).
    together() {
      const spots = (spec as Extract<RoomSpec, { kind: "together" }>).points.slice(0, MAX_ITEMS);
      const s = shell({ top: color("bg").clone().lerp(pale, 0.4), bottom: color("bg"), fog: 0.02 });
      const random = seeded(311);
      const map = group(s.root);
      map.name = "map";
      const W = 7.2, D = 5.2;
      rounded(map, lit(pale.clone().lerp(deep, 0.3)), W + 0.3, 0.5, D + 0.3, 0.14, 0, -0.27, 0);
      mesh(map, new THREE.PlaneGeometry(W, D), lit(slots[3].clone().lerp(pale, 0.55), { roughness: 0.9 }), 0, 0.005, 0).rotation.x = -Math.PI / 2;
      const water = mesh(map, new THREE.CircleGeometry(1, 48), lit(color("line").clone().lerp(pale, 0.25), { roughness: 0.12, metalness: 0.35 }), 2.1, 0.02, 1.3);
      water.rotation.x = -Math.PI / 2;
      water.scale.set(1.3, 0.75, 1);
      const white = new THREE.Color(1, 1, 1);
      instances(map, new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), lit(white, { roughness: 0.85 }),
        Array.from({ length: 14 }, () => {
          const r = 0.35 + random() * 0.55;
          return [(random() - 0.5) * (W - 1.4), 0, (random() - 0.5) * (D - 1.4) - 0.3, r, r * (0.35 + random() * 0.4), r, slots[Math.floor(random() * 5)].clone().lerp(pale, 0.45), random() * 6];
        }));
      const trunks: Parameters<typeof instances>[3] = [], crowns: Parameters<typeof instances>[3] = [];
      for (let i = 0; i < 48; i++) {
        const x = (random() - 0.5) * (W - 0.6), z = (random() - 0.5) * (D - 0.6), r = 0.5 + random() * 0.5;
        if (Math.hypot(x - 2.1, (z - 1.3) * 1.6) < 1.5) continue;
        trunks.push([x, 0.12 * r, z, 0.05 * r, 0.24 * r, 0.05 * r, deep]);
        crowns.push([x, 0.42 * r, z, 0.2 * r, 0.42 * r, 0.2 * r, slots[Math.floor(random() * 5)]]);
      }
      instances(map, new THREE.CylinderGeometry(1, 1, 1, 8), lit(white), trunks);
      instances(map, new THREE.ConeGeometry(1, 1, 12), lit(white, { roughness: 0.7 }), crowns);
      const at = spots.map(({ x, y }) => [(x / 10000 - 0.5) * W, (y / 10000 - 0.5) * D] as const);
      const route = at.length > 1 ? new THREE.CatmullRomCurve3(at.map(([x, z]) => v(x, 0.04, z))) : null;
      let traveller: THREE.Mesh | null = null;
      if (route) {
        mesh(map, new THREE.TubeGeometry(route, 120, 0.045, 8), lit(color("accent").clone().lerp(deep, 0.25), { roughness: 0.4 }));
        traveller = orb(map, flat(color("accent")), 0.09, 0, 0.1, 0);
        brush.glow(traveller, color("accent"), 0.9, 0, 0, 0, 0.6);
      }
      const accent = flat(color("accent"));
      const stem = lit(deep);
      const rim = lit(color("accent"), { roughness: 0.3, metalness: 0.4 });
      const back = lit(pale);
      const heads = at.map(([x, z]) => {
        const pin = group(map, x, 0, z);
        mesh(pin, new THREE.RingGeometry(0.16, 0.24, 32), accent, 0, 0.03, 0).rotation.x = -Math.PI / 2;
        mesh(pin, new THREE.CylinderGeometry(0.03, 0.03, 1.1, 10), stem, 0, 0.55, 0);
        const head = group(pin, 0, 1.3, 0);
        const photo = mesh(head, new THREE.CircleGeometry(0.36, 40), new THREE.MeshBasicMaterial({ map: brush.thumbnail, toneMapped: false }), 0, 0, 0.012);
        photo.name = "photo";
        faces.push({ mesh: photo, w: 1, h: 1, plain: brush.thumbnail }); // a pin keeps the motif it opened with
        mesh(head, new THREE.TorusGeometry(0.37, 0.045, 12, 48), rim);
        mesh(head, new THREE.CircleGeometry(0.4, 40), back, 0, 0, -0.01).rotation.y = Math.PI;
        return { head, pin, halo: brush.glow(head, color("accent"), 0, 0, 0, -0.05, 1.6) };
      });
      const lift = lifts(heads.length);
      let zoom = 0;
      const target = v(0, 0, 0), look = v(0, 0, 0), centre = v(0, 0.5, 0), inverse = new THREE.Quaternion();
      return {
        shell: s, items: heads.map((x) => x.head), rest: 0.35, drift: 0, face: () => null,
        update(dt, t, intro, aspect, yaw, picked) {
          map.rotation.y = -yaw;
          map.updateMatrixWorld();
          traveller?.position.copy(route!.getPoint((t * 0.06) % 1)).setY(0.12);
          const chosen = picked !== null && heads[picked] ? picked : null;
          zoom = toward(zoom, chosen === null ? 0 : 1, dt, 0.28);
          if (chosen !== null) {
            heads[chosen].pin.getWorldPosition(target);
            s.root.worldToLocal(target);
          }
          look.lerpVectors(centre, target.clone().setY(1.2), zoom);
          const distance = (8.2 - 2.6 * zoom) * fit(aspect) + 4 * (1 - ease(intro));
          const tilt = 0.84 - 0.2 * zoom;
          s.camera.position.set(look.x, look.y + Math.sin(tilt) * distance, look.z + Math.cos(tilt) * distance);
          s.camera.lookAt(look);
          inverse.copy(map.quaternion).invert();
          heads.forEach((item, k) => {
            lift[k] = toward(lift[k], chosen === k ? 1 : 0, dt, 0.16);
            item.head.position.y = 1.3 + lift[k] * 0.45 + Math.sin(t * 1.4 + k) * 0.03;
            item.head.scale.setScalar(1 + lift[k] * 0.4);
            item.halo.material.opacity = 0.85 * lift[k];
            item.head.quaternion.copy(inverse).multiply(s.camera.quaternion); // the photo always faces you
          });
          return zoom !== (chosen === null ? 0 : 1) || lift.some((x, k) => x !== (chosen === k ? 1 : 0));
        },
      };
    },

    // Wishes: inside the post box, envelopes drift; tap one and it opens to its letter.
    guestbook() {
      const data = (spec as Extract<RoomSpec, { kind: "guestbook" }>).items.slice(0, MAX_ITEMS);
      const s = shell({ top: color("bg").clone().lerp(deep, 0.3), bottom: color("bg").clone().lerp(color("accent"), 0.12), fog: 0.03 });
      brush.glow(s.root, pale, 0.55, 0, 4.3, -1.4, 5, 1.1); // light falls in through the post slot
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
        orb(object, seal, 0.06, 0, -0.02, 0.03).scale.z = 0.35;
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

    // Zodiac: inside the dome. The galaxy turns below, the partners' signs stand on the ring of twelve, joined by the line.
    zodiac() {
      const { slots: lit12, art } = spec as Extract<RoomSpec, { kind: "zodiac" }>;
      const s = shell({ top: night("bg"), bottom: night("bg").clone().lerp(night("line"), 0.15), fog: 0.006, glow: night("accent-text"), light: night("text") });
      const random = seeded(4242);
      points(s.root, Array.from({ length: 1800 }, () => {
        const u = random() * 2 - 1, a = random() * Math.PI * 2, r = 40 + random() * 20;
        return v(Math.sqrt(1 - u * u) * Math.cos(a) * r, Math.abs(u) * r * 0.9 - 4, Math.sqrt(1 - u * u) * Math.sin(a) * r);
      }), night("text"), 0.35, 0.9, brush.mask).material.fog = false;
      const galaxy = group(s.root, 0, -2.4, -3);
      galaxy.rotation.x = -1.2;
      points(galaxy, Array.from({ length: 2600 }, (_, i) => {
        const r = Math.pow(random(), 0.8) * 7.5;
        const a = (i % 2) * Math.PI + r * 0.75 + (random() - 0.5) * 0.9;
        return v(Math.cos(a) * r, Math.sin(a) * r, (random() - 0.5) * 0.3);
      }), night("text"), 0.16, 0.9, brush.mask).material.blending = THREE.AdditiveBlending;
      brush.glow(galaxy, night("accent-text"), 0.9, 0, 0, 0.2, 5, 5);
      const wheel = group(s.root, 0, 1.6, 0);
      const R = 5.4;
      const on = (k: number, r = R) => v(Math.sin((k * Math.PI) / 6) * r, 0, -Math.cos((k * Math.PI) / 6) * r);
      wheel.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 144 }, (_, i) => on(i / 12))),
        new THREE.LineBasicMaterial({ color: night("line"), transparent: true, opacity: 0.7 })));
      points(wheel, Array.from({ length: 12 }, (_, k) => on(k + 0.5)), night("text"), 0.3, 0.9, brush.mask).material.blending = THREE.AdditiveBlending;
      const loader = new THREE.TextureLoader();
      const signs = lit12.slice(0, 2).map((sector, k) => {
        const holder = group(wheel);
        holder.name = `sign:${sector}`;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }));
        sprite.visible = false; // until its render has loaded: never a blank card
        const url = art[k];
        if (url) {
          const texture = loader.load(url, () => void (sprite.visible = true));
          texture.colorSpace = THREE.SRGBColorSpace;
          own.push(texture);
          sprite.material.map = texture;
        }
        holder.add(sprite);
        return { holder, sprite, angle: ((sector + 0.5) * Math.PI) / 6, halo: brush.glow(holder, night("accent-text"), 0.5, 0, 0, -0.1, 3.4) };
      });
      const bond = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 49 }, () => v(0, 0, 0))),
        new THREE.LineDashedMaterial({ color: night("accent-text"), dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.85 }));
      bond.name = "bond";
      bond.frustumCulled = false;
      bond.visible = signs.length === 2 && lit12[0] !== lit12[1]; // one sign, or both on one: no line
      wheel.add(bond);
      const lift = lifts(signs.length);
      let zoom = 0;
      return {
        shell: s, items: signs.map((x) => x.holder), drift: 0,
        rest: signs.length ? signs.reduce((sum, x) => sum + x.angle, 0) / signs.length : 0, // the pair faces you
        face: (k) => signs[k]?.angle ?? null,
        update(dt, t, intro, aspect, yaw, picked) {
          // Portrait: a smaller wheel seen from further back, so both signs and their line stay in view.
          const scale = aspect < 1 ? 0.6 : 1;
          wheel.scale.setScalar(scale);
          wheel.rotation.y = yaw;
          galaxy.rotation.z = t * 0.02;
          signs.forEach((item, k) => {
            lift[k] = toward(lift[k], picked === k ? 1 : 0, dt, 0.22);
            item.holder.position.set(Math.sin(item.angle) * R, 0.25 + lift[k] * 0.3 + Math.sin(t * 0.8 + k) * 0.08, -Math.cos(item.angle) * R);
            item.sprite.scale.setScalar((2.6 + lift[k] * 0.5) / scale);
            item.halo.scale.setScalar(1 / scale);
            item.halo.material.opacity = 0.4 + 0.45 * lift[k];
          });
          if (bond.visible) {
            const [a, b] = signs.map((x) => x.holder.position);
            const curve = new THREE.QuadraticBezierCurve3(a.clone().setY(a.y + 1.4 / scale), a.clone().add(b).multiplyScalar(0.5).setY(3.4 / scale), b.clone().setY(b.y + 1.4 / scale));
            bond.geometry.setFromPoints(curve.getPoints(48));
            bond.computeLineDistances();
          }
          zoom = toward(zoom, picked === null || !signs[picked] ? 0 : 1, dt, 0.3);
          const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2)) * aspect);
          const pairZ = -R * scale * Math.cos(Math.PI / 3);
          const depth = (R * scale * Math.sin(Math.PI / 3) + 1.5) / Math.tan(half);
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
  s.root.name = `room:${spec.kind}`;
  room.items.forEach((item) => (item.name ||= "item"));
  let shown: THREE.Texture[] = [];
  return {
    ...room,
    update(dt, t, intro, aspect, yaw, picked, fov) {
      if (fov) s.camera.fov = fov;
      s.camera.aspect = aspect;
      return update(dt, t, intro, aspect, yaw, picked);
    },
    group: s.root,
    camera: s.camera,
    fog: s.fog,
    photos(images) {
      shown.forEach((texture) => texture.dispose());
      shown = [];
      faces.forEach((face, k) => {
        const image = images[k];
        face.mesh.material.map = image ? cover(image, face.w, face.h) : face.plain;
        if (image) shown.push(face.mesh.material.map!);
        face.mesh.material.needsUpdate = true;
      });
    },
    dispose() {
      const mine = new Set([...own, ...shown]);
      s.root.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose(); // its instance buffers are freed only by its own event
        if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points) o.geometry.dispose();
        const material = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const m of material ? [material].flat() : []) m.dispose();
      });
      mine.forEach((texture) => texture.dispose());
    },
  };
}
