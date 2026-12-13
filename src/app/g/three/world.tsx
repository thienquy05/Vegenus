"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { damp, deepen, flightAt, fly, glowOf, smooth, spin, swipeOf, type Flight } from "./rail";
import { boundsOf, brushes, compose, dispose, palette, posesOf, projectBounds, railFor, WORLDS, zodiac, type ColorOf, type SectionId, type Size } from "./worlds";
import { courier } from "./worlds/courier";
import { group, type Pins } from "./worlds/kit";
import { buildRoom, MAX_ITEMS, type RoomSpec } from "./worlds/rooms";
import { SCENES } from "../motif";
import { IDLE_MS } from "./monitor";
import s from "../guest.module.css";
import { WorldLoading } from "../world-loading";
import { VIETNAMESE_ART, WESTERN_ART } from "../zodiac-art";
import { Health, Rest, useAwake } from "./stage";
import { meter, statsWanted, textureBytes } from "./stats";

// World mode (T5.2, T5.3; design 5 §4.3, §4.3.1): the whole site as one scene of stations on a rail, in the theme's
// world (`./worlds`, ported from the approved round-4 boards: each theme's stops, framing and surroundings). Loaded only once the mode is World. The route is the only state: `at` is the route's station,
// and the camera always flies (≤ 1.2 s) towards it, a newer route retargeting from where it is. The scene takes its own
// gestures (a swipe moves one station, a tap on a station goes there or opens the current one's sheet); DOM above it
// (the sheet, the station bar, the menu) keeps its own. Text is DOM: the two in-scene labels are buttons placed over the
// projected landmarks. `[data-world]` carries `data-at` (the station where the camera last came to rest, written by the
// scene, never by the route) and `data-flying` while it flies, for the tests.
//
// Walk-in rooms (Q185, guest motion §8.1): `inside` is the route's (the address's `#inside`). The dive is the depth 0
// (station) → 1 (doorway, the theme glow over the cut) → 2 (inside), stepped per frame; a room still loading holds in
// the doorway. A route to another station while inside leaves first, then flies. The room is the theme's (T5.3 step 5,
// `./worlds/rooms`, from the round-4 boards) on the station's data, built on entry and kept until another room or theme
// replaces it (so the way out still shows it). Inside, a drag turns the room with inertia; a tap brings an item forward
// (again puts it back), or at Together and Zodiac opens its place or partner as the pins and signs outside do; every
// item has a focusable 44 px DOM target, and focusing or picking one turns the room to it. `data-room` ("in" once
// inside, "diving" on the way) and `data-yaw` are for the tests.
export type Station = { id: string; label: string };
// A room's item: its target's label, and what the room draws of it (a memory's date, a wish's text, a place's pin, a
// photo's thumb URL: "" while unsigned or none).
export type Thing = { id: string; label: string; lang?: string; date?: string | null; body?: string; map?: { x: number; y: number }; photo?: string };
type Props = {
  stations: Station[]; // the enabled sections, in rail order
  at: string;
  sheet: boolean; // the sheet is up: the landmark moves into the free part of the view
  theme: string;
  labels: string; // the in-scene labels' accessible group name
  signs: { system: string; slots: number[]; labels: string[]; names?: string[] }; // the Zodiac wheel's lit signs: the published partners', as Z2 shows them
  post: number; // wishes sent in World: each new one drops the envelope into the post box
  places: { id: string; label: string; lang?: string; x: number; y: number }[]; // Together's places with a pin (basis points)
  place: string | null; // the place open in the sheet: its pin stays lifted
  onPlace: (id: string, from: HTMLElement) => void; // a pin tapped: its place opens (after the lift)
  mapTurn: number; // Together's map, turned by the station bar's buttons (radians)
  photos: string[]; // the Memories frames' thumb URLs, newest first ("": none, the frame keeps its relief)
  home: { names: string; note: string | null }; // Home's room: the names and the note, as Home shows them
  inside: boolean;
  items?: Thing[]; // the current station's room; none: no room (or not loaded yet)
  itemsLabel: string;
  hint: string;
  onGo: (id: string) => void;
  onOpen: (from?: HTMLElement) => void; // a scene target that opens the sheet passes itself, to get focus back
  onEnter: () => void;
  onArrive: (id: string) => void;
  onFail: (why: "slow" | "lost") => void; // a frame-rate decline (World → Page), or a context gone for good (Static)
  onLost: () => void; // every context loss, at once
  loading: string;
};

const TAP_PX = 8;
const ROOM = new THREE.Vector3(0, -300, 0); // the room's centre, far below the rail
const SLOT = new THREE.Vector3(0, 1.62, 0.66); // the post box's slot, in the box's own space (the boards')
const DRAG = Math.PI / 400; // a drag of 400 px turns the room half way round
const turnTo = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)); // the short way

const sizeOf = (width: number): Size => (width >= 1200 ? "laptop" : width >= 768 ? "tablet" : "phone");

// The theme's tokens, read from a hidden element carrying the theme (the page's `data-theme` may not be written yet);
// the night panel's are set on a night element inside it, over the theme's it inherits (as on the boards). Every token
// is read inside `read`: the element goes after it.
function withTokens<T>(theme: string, read: (color: ColorOf, night: ColorOf, style: CSSStyleDeclaration) => T): T {
  const themed = Object.assign(document.createElement("div"), { hidden: true });
  themed.dataset.theme = theme;
  const nightly = themed.appendChild(document.createElement("div"));
  nightly.dataset.surface = "night";
  document.body.append(themed);
  try {
    return read(palette(themed), palette(nightly), getComputedStyle(themed));
  } finally {
    themed.remove();
  }
}

// The theme's world (T5.3): station i of the enabled sections stands on the theme's slot i (the boards' 26-32 units
// apart), each with its own section's landmark; the Zodiac station holds the glass dome with the galaxy.
function buildWorld(theme: string, ids: SectionId[]) {
  const def = WORLDS[theme as keyof typeof WORLDS] ?? WORLDS.a_dreamy;
  const preset = SCENES[theme] ?? SCENES.a_dreamy;
  return withTokens(theme, (color, night) => {
    const textures: THREE.Texture[] = [];
    const brush = brushes(color, textures);
    const root = new THREE.Group();
    root.name = "world";
    root.userData.theme = theme;
    const stations = ids.map((id, i) => {
      const g = group(root, ...def.stops[i]);
      g.name = `station:${id}`;
      return { id, group: g };
    });
    const rail = railFor(def, ids.length);
    const animate = def.build({ scene: root, stations, rail, color, night, brush, preset });
    const last = stations.at(-1);
    let sky: ReturnType<typeof zodiac> | null = null;
    if (last?.id === "zodiac") {
      const dome = group(last.group);
      dome.name = "dome";
      sky = zodiac(dome, night, brush, { western: WESTERN_ART, vietnamese: VIETNAMESE_ART }, theme, color);
    }
    // The boards' light: the sky over the ground, and one key light (B's from its star).
    const lights = new THREE.Group();
    lights.add(new THREE.HemisphereLight(color("card-bg").clone().lerp(night("text"), 0.4), color("text-muted"), def.star ? 0.52 : preset.ambient + 0.41));
    const key = def.star ? new THREE.DirectionalLight(color("accent").clone().lerp(night("text"), 0.75), 2.25) : new THREE.DirectionalLight(night("text"), 2.15);
    key.position.copy(def.star ?? new THREE.Vector3(-24, 32, 18));
    if (def.star) key.target.position.set(...def.stops[Math.min(2, ids.length - 1)]);
    lights.add(key, key.target);
    // Where the dive closes in: the centre of each station's landmark (the station itself where it has none).
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const doors = stations.map(({ group: g }) => box.setFromObject(g.getObjectByName("landmark") ?? g).getCenter(new THREE.Vector3()));
    const fog = new THREE.FogExp2(color(def.horizon), def.fogDensity ?? 0.016);
    const bounds = stations.map(({ group: g }) => boundsOf(g)); // the labels keep clear of these (the world stands still)
    // A wish posted (the boards' 1.6 s, `t` in seconds): the envelope moves over the slot and slides in, then a new one
    // grows in its place.
    const e = root.getObjectByName("envelope");
    const [rest, roll] = [e?.position.clone(), e?.rotation.z ?? 0];
    const post = (t: number) => {
      if (!e || !rest) return;
      const { smootherstep, smoothstep, lerp } = THREE.MathUtils;
      const [travel, slide] = [smootherstep(t, 0, 0.7), smoothstep(t, 0.7, 0.95)];
      if (t < 1.15) {
        e.position.lerpVectors(rest, SLOT, travel).setY(lerp(e.position.y, 1.5, slide));
        e.rotation.z = roll * (1 - travel);
        e.scale.set(1 - 0.14 * travel, 1 - slide, 1);
        e.visible = slide < 1;
      } else {
        e.visible = true;
        e.position.copy(rest);
        e.rotation.z = roll;
        e.scale.setScalar(smoothstep(t, 1.15, 1.6));
      }
    };
    // Together's map: its centre (the close-up aims there), its turn, and its pins from the places (`kit.ts`).
    const face = root.getObjectByName("map-face");
    const map = face && {
      centre: () => face.getWorldPosition(new THREE.Vector3()),
      turn: (angle: number) => void (face.rotation.z = angle),
      pins: (points: [number, number][]) => (face.userData.pins as (points: [number, number][]) => Pins)(points),
    };
    const memories = stations.find((x) => x.id === "memories")?.group.getObjectByName("landmark");
    const photos = memories?.userData.photos as ((images: (HTMLImageElement | null)[]) => void) | undefined;
    return { travel: courier(root, theme, color), def, root, stations, rail, animate, sky, lights, doors, fog, textures, bounds, post, map, photos };
  });
}

// What a station's room draws (T5.3 step 5), from its items and the page: null where the station has no room.
function specOf(at: string, items: Thing[], home: Props["home"], signs: Props["signs"]): RoomSpec | null {
  const art = signs.system === "vietnamese" ? VIETNAMESE_ART : WESTERN_ART;
  switch (at) {
    case "home": return { kind: "home", names: home.names, note: home.note, count: items.length };
    case "memories": return { kind: "memories", items: items.map((x) => ({ title: x.label, date: x.date ?? null })) };
    case "together": return { kind: "together", points: items.map((x) => x.map ?? { x: 5000, y: 5000 }) };
    case "guestbook": return { kind: "guestbook", items: items.map((x) => ({ name: x.label, body: x.body ?? "" })) };
    case "zodiac": return { kind: "zodiac", slots: signs.slots, art: signs.slots.map((k) => art[k]), names: signs.names };
    default: return null;
  }
}
// The room in the theme's tokens and fonts, far below the rail.
function roomFor(theme: string, spec: RoomSpec, invalidate: () => void) {
  return withTokens(theme, (color, night, style) => {
    const token = (name: string) => style.getPropertyValue(name).trim();
    const fonts = {
      display: (px: number) => `${token("--display-style") === "italic" ? "italic " : ""}${token("--display-weight") || 500} ${px}px ${token("--font-display")}`,
      body: (px: number) => `500 ${px}px ${token("--font-body")}`,
    };
    const textures: THREE.Texture[] = []; // the room's own brush: released with it, not with the world
    const room = buildRoom(spec, { color, night, brush: brushes(color, textures), fonts, invalidate, theme, cozy: theme === "c_cozy" });
    const release = room.dispose;
    room.dispose = () => {
      release();
      textures.forEach((texture) => texture.dispose());
    };
    room.group.position.copy(ROOM);
    room.group.userData.theme = theme;
    return room;
  });
}

// Photos loaded CORS-clean so WebGL may draw them (T4.5's path); one that fails (storage without CORS, an expired
// address) keeps the motif. `show` gets them as they decode; a new set (or a rebuilt world or room) loads again, from the
// browser's cache, and the old set is released.
// Together's place chooser (WCAG 3.2.2, On Input): in desktop Chrome an arrow key on the closed select changes it at
// once, so a change caused by a key only moves the choice and Enter opens it. A choice committed in the open list (its
// keys and clicks never reach the page) opens at once. Leaving the room unmounts it, so no choice outlives the room.
function PlaceChooser({ things, label, onPick }: { things: Thing[]; label: string; onPick: (i: number, from: HTMLElement) => void }) {
  const [choice, setChoice] = useState("");
  const keyed = useRef(false);
  const open = (id: string, from: HTMLElement) => {
    setChoice("");
    const i = things.findIndex((x) => x.id === id);
    if (i >= 0) onPick(i, from);
  };
  return (
    <select
      className={s.pinList}
      data-chrome=""
      aria-label={label}
      value={choice}
      onKeyDown={(e) => {
        if (e.key === "Enter" && choice) {
          e.preventDefault();
          return open(choice, e.currentTarget);
        }
        keyed.current = true; // until this key's own change has run (the next task)
        setTimeout(() => void (keyed.current = false));
      }}
      onChange={(e) => (keyed.current ? setChoice(e.currentTarget.value) : open(e.currentTarget.value, e.currentTarget))}
    >
      <option value="" disabled>{label} · {things.length}</option>
      {things.map((x, i) => <option key={x.id} value={x.id} lang={x.lang}>{i + 1} · {x.label}</option>)}
    </select>
  );
}

function useImages(urls: string[], show: ((images: (HTMLImageElement | null)[]) => void) | undefined, invalidate: () => void) {
  const key = urls.join("\n");
  useEffect(() => {
    if (!show || !key.replace(/\n/g, "")) return;
    const images = key.split("\n").map((url) => (url ? Object.assign(new Image(), { crossOrigin: "anonymous", src: url }) : null));
    const ready: (HTMLImageElement | null)[] = images.map(() => null);
    let live = true;
    images.forEach((image, i) =>
      image?.decode().then(
        () => {
          if (!live) return;
          ready[i] = image;
          show(ready);
          invalidate();
        },
        () => {}, // the motif stays
      ),
    );
    return () => {
      live = false;
      show([]);
      images.forEach((image) => image && (image.src = "")); // stops a download in flight
      invalidate();
    };
  }, [show, key, invalidate]);
}

type SceneProps = Props & { chosen: number | null; sign: number | null; pin: string | null; setDrawn: () => void; onPick: (i: number) => void; onInside: () => void; onDrag: () => void };
function Scene({ stations, at, sheet, theme, signs, post, places, place, mapTurn, photos, home, inside, items, onGo, onOpen, onEnter, onArrive, chosen, sign, pin, setDrawn, onPick, onInside, onDrag }: SceneProps) {
  // The scene, camera and renderer are three.js objects the frame loop changes: read through `get()`, as map.tsx does.
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  const size = useThree((state) => state.size);
  // The DOM around the canvas: `[data-world]` and its labels (rendered by World, outside the Canvas).
  const host = useCallback(() => get().gl.domElement.closest<HTMLElement>("[data-world]"), [get]);
  const n = stations.length;
  const ids = stations.map((x) => x.id).join(" ");
  // Built again for a new theme or a new set of stations; the old one is released (design 5 §6.3).
  const built = useMemo(() => buildWorld(theme, ids.split(" ") as SectionId[]), [theme, ids]);
  useEffect(() => () => dispose(built.root, built.textures), [built]);
  const kind = sizeOf(size.width);
  const poses = useMemo(() => posesOf(built.def.framing, kind).slice(0, n), [built, kind, n]);
  const slots = signs.slots.join(" ");
  useLayoutEffect(() => {
    built.sky?.onLoad(invalidate); // a sign render that arrives is drawn
    built.sky?.system(signs.system, slots ? slots.split(" ").map(Number) : []);
    invalidate();
  }, [built, signs.system, slots, invalidate]);
  useLayoutEffect(() => {
    built.sky?.select(inside ? null : sign); // inside, the room's own sign comes forward
    invalidate();
  }, [built, sign, inside, invalidate]);
  useEffect(() => {
    const { scene } = get();
    scene.fog = built.fog;
    invalidate();
    return () => {
      scene.fog = null;
    };
  }, [built, get, invalidate]);
  const awake = useAwake();
  const index = Math.max(0, stations.findIndex((x) => x.id === at));
  const outdoors = useRef<THREE.Group>(null);
  const indoors = useRef<THREE.Group>(null);
  const things = at === "together" ? items ?? [] : (items ?? []).slice(0, MAX_ITEMS);
  const goal = !inside ? 0 : items ? 2 : 1;
  // The room, built when walked into and kept (the way out still shows it) until another room or theme replaces it.
  const want = inside && items ? JSON.stringify(specOf(at, things, home, signs)) : null;
  const [kept, setKept] = useState(want);
  if (want && want !== kept) setKept(want);
  const room = useMemo(() => {
    const spec = kept ? (JSON.parse(kept) as RoomSpec | null) : null;
    return spec ? roomFor(theme, spec, invalidate) : null;
  }, [theme, kept, invalidate]);
  useEffect(() => () => room?.dispose(), [room]);
  useImages(things.map((x) => x.photo ?? ""), room?.photos, invalidate);
  // The Memories frames' thumbs (step 4).
  // shortcut: a separate request beside G2's <img> for the same thumb (as map.tsx); share one once storage CORS is confirmed.
  useImages(photos, built.photos, invalidate);
  const motion = useRef({
    // The first flight is done at once: the first frame arrives.
    pos: index, target: index, flight: fly(index, index, 0) as Flight | null, eye: new THREE.Vector3(), look: new THREE.Vector3(), lift: 0, first: true, drawn: false,
    probe: new THREE.Vector3(), depth: goal, yaw: 0, v: 0, aim: null as number | null, drag: null as { x: number; yaw: number; lastX: number; lastT: number } | null,
    down: null as { x: number; y: number; t: number; id: number } | null,
    arrived: goal === 2, close: 0, posting: -1, turn: mapTurn, roomMoving: false,
    desired: new THREE.PerspectiveCamera(), ahead: new THREE.Vector3(), fov: 40, speed: 0, phase: 0,
  });

  // The studio light of design 5 §4.3.1 (no download), released with the scene.
  // A render target is not uploaded again after a restored context, so the light is built again then.
  useEffect(() => {
    const { gl, scene } = get();
    let map: THREE.WebGLRenderTarget | null = null;
    const build = () => {
      map?.dispose();
      const pmrem = new THREE.PMREMGenerator(gl);
      const room = new RoomEnvironment();
      map = pmrem.fromScene(room, 0.04);
      scene.environment = map.texture;
      scene.environmentIntensity = 0.55; // the boards' studio light
      room.dispose();
      pmrem.dispose();
      invalidate();
    };
    build();
    gl.domElement.addEventListener("webglcontextrestored", build);
    return () => {
      gl.domElement.removeEventListener("webglcontextrestored", build);
      scene.environment = null;
      map?.dispose();
    };
  }, [get, invalidate]);

  // A new route retargets the flight from where the camera is now: the latest navigation wins.
  useEffect(() => {
    const m = motion.current;
    m.target = index;
    if (m.flight) m.flight = fly(flightAt(m.flight, performance.now()).at, index, performance.now()); // else the frame starts it once outside
    invalidate();
  }, [index, invalidate]);
  useEffect(() => invalidate(), [sheet, size, inside, items, chosen, signs.labels.length, pin, place, mapTurn, invalidate]);
  // Together's pins, made again when the places change (map points: basis points of the drawing, origin top left).
  const pinsAt = places.map((x) => `${x.x},${x.y}`).join(" ");
  const pins = useRef<Pins | null>(null);
  // Detach dynamic pins before the world cleanup traverses the rest of the tree.
  useLayoutEffect(() => {
    const points = pinsAt ? pinsAt.split(" ").map((xy) => xy.split(",").map(Number)).map(([x, y]): [number, number] => [(x / 10000 - 0.5) * 2.44, (0.5 - y / 10000) * 1.5]) : [];
    const made = points.length && built.map ? built.map.pins(points) : null;
    pins.current = made;
    invalidate();
    return () => {
      pins.current = null;
      made?.dispose();
    };
  }, [built, pinsAt, invalidate]);
  const posts = useRef(post);
  useEffect(() => {
    if (post === posts.current) return;
    posts.current = post;
    motion.current.posting = 0;
    invalidate();
  }, [post, invalidate]);
  // A new room opens at its own turn.
  useEffect(() => {
    const m = motion.current;
    m.yaw = room?.rest ?? 0;
    m.v = 0;
    m.aim = null;
    invalidate();
  }, [room, invalidate]);
  // A focused item target, or a picked item, turns the room to face it (where the room turns to its items).
  const face = useCallback(
    (i: number) => {
      const to = room?.face(i);
      if (to === null || to === undefined) return;
      const m = motion.current;
      m.v = 0;
      m.aim = turnTo(m.yaw, to);
      invalidate();
    },
    [room, invalidate],
  );
  useEffect(() => {
    const el = host();
    const turn = (e: FocusEvent) => {
      const i = Number((e.target as HTMLElement).dataset?.i);
      if (Number.isInteger(i)) face(i);
    };
    el?.addEventListener("focusin", turn);
    return () => el?.removeEventListener("focusin", turn);
  }, [host, face]);
  useEffect(() => {
    if (chosen !== null) face(chosen);
  }, [chosen, face]);

  // The gestures read the latest props here, so a re-render mid-stroke (new callbacks, a list that loads) keeps the stroke.
  const latest = useRef({ stations, index, items, room, onGo, onOpen, onEnter, onPick, onDrag, built });
  useLayoutEffect(() => {
    latest.current = { stations, index, items, room, onGo, onOpen, onEnter, onPick, onDrag, built };
  });
  // The scene's own gestures, on the canvas only: a quick horizontal stroke moves one station; a tap within 8 px picks
  // a station (another one: go there; the current one: open its sheet). The pointer is captured, so a stroke that ends
  // over other DOM or outside the window still ends here.
  useEffect(() => {
    const { gl, camera, raycaster } = get();
    const el = gl.domElement;
    const ray = (e: PointerEvent, targets: THREE.Object3D[]) => {
      const r = el.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      return raycaster.intersectObjects(targets, true)[0];
    };
    const start = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      const m = motion.current;
      m.down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // a pointer the browser no longer knows (a synthetic one): nothing to capture
      }
      if (m.depth === 2) {
        m.drag = { x: e.clientX, yaw: m.yaw, lastX: e.clientX, lastT: performance.now() };
        m.v = 0;
        m.aim = null;
      }
    };
    const move = (e: PointerEvent) => {
      const m = motion.current;
      if (!m.drag || e.pointerId !== m.down?.id) return;
      const now = performance.now();
      const turn = -(e.clientX - m.drag.lastX) * DRAG;
      m.v = Math.max(-6, Math.min(6, turn / Math.max((now - m.drag.lastT) / 1000, 0.016))); // rad/s, for the inertia
      m.drag.lastX = e.clientX;
      m.drag.lastT = now;
      m.yaw = m.drag.yaw - (e.clientX - m.drag.x) * DRAG; // follows the finger
      invalidate();
    };
    const end = (e: PointerEvent) => {
      const m = motion.current;
      const down = m.down;
      if (!down || e.pointerId !== down.id) return;
      const [dx, dy, ms] = [e.clientX - down.x, e.clientY - down.y, performance.now() - down.t];
      m.down = null;
      const { stations, index, items, room, onGo, onOpen, onEnter, onPick, onDrag } = latest.current;
      if (m.drag) {
        m.drag = null;
        if (Math.hypot(dx, dy) > TAP_PX) return onDrag();
        m.v = 0;
        const parts = room?.items ?? [];
        const markers = parts.length > MAX_ITEMS ? room?.group.getObjectByName("place-markers") : null;
        if (markers) {
          const index = ray(e, [markers])?.instanceId;
          if (index !== undefined) onPick(index);
          return;
        }
        let i = -1; // the item whose object holds what the tap met
        for (let o: THREE.Object3D | null = ray(e, parts)?.object ?? null; o && i < 0; o = o.parent) i = parts.indexOf(o);
        if (i >= 0) onPick(i);
        return;
      }
      if (m.depth > 0) return;
      const step = swipeOf(dx, dy, ms);
      if (step) {
        const next = stations[index + step];
        if (next) onGo(next.id);
        return;
      }
      if (Math.hypot(dx, dy) > TAP_PX) return;
      const groups = latest.current.built.stations.map((x) => x.group);
      let i = -1; // the station whose group holds what the tap met
      for (let o: THREE.Object3D | null = ray(e, groups)?.object ?? null; o && i < 0; o = o.parent) i = groups.indexOf(o as THREE.Group);
      if (i === index && items?.length && !m.flight) onEnter(); // the current block: its room, else its sheet
      else if (i === index) onOpen();
      else if (i >= 0) onGo(stations[i].id);
    };
    const cancel = () => {
      motion.current.down = null;
      motion.current.drag = null;
      invalidate(); // the inertia, if any, comes to rest
    };
    el.addEventListener("pointerdown", start);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", cancel);
    return () => {
      el.removeEventListener("pointerdown", start);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", cancel);
    };
  }, [get, invalidate]);

  useFrame((state, delta) => {
    const m = motion.current;
    const cam = state.camera as THREE.PerspectiveCamera;
    const probe = m.probe;
    const el = host();
    const dt = m.first ? 1 : Math.min(delta, 0.1); // the first frame snaps
    // The dive first (a flight waits until the camera is outside), then the flight.
    m.depth = m.first ? m.depth : deepen(m.depth, m.flight || m.pos !== m.target ? 0 : goal, dt);
    if (el) {
      const state = m.depth === 2 ? "in" : m.depth > 0 ? "diving" : undefined;
      if (state !== el.dataset.room) {
        if (state) el.dataset.room = state;
        else delete el.dataset.room;
      }
    }
    if (m.depth === 2 && !m.arrived) onInside();
    m.arrived = m.depth === 2;
    if (m.depth === 0 && !m.flight && m.pos !== m.target) {
      m.flight = fly(m.pos, m.target, performance.now());
      if (el) el.dataset.flying = "";
    }
    let flight: { arc: number; from: number; to: number } | undefined;
    const legs = Math.max(1, n - 1);
    if (m.flight) {
      const f = flightAt(m.flight, performance.now());
      m.pos = f.at;
      // The board's one sweep per flight: its progress, in rail time.
      if (!f.done) flight = { arc: (f.at - m.flight.from) / (m.flight.to - m.flight.from), from: m.flight.from / legs, to: m.flight.to / legs };
      if (f.done) {
        m.flight = null;
        const here = stations[Math.round(m.pos)];
        if (el && here) {
          el.dataset.at = here.id;
          delete el.dataset.flying;
        }
        if (here) onArrive(here.id);
      }
    }
    // The theme's framing of each station (phone, tablet: the phone's with a 20 % wider lens, laptop), eased into.
    const [wide, tablet] = [kind === "laptop", kind === "tablet"];
    const target = m.desired;
    compose(target, built.rail, n > 1 ? m.pos / legs : 0, kind, 0, size.width / size.height, poses, flight);
    // Arrived at Zodiac or Together the camera moves part way in, so the signs and pins are large enough to tap, and all
    // the way to a chosen sign or pin (the boards' close-up, ease constant 0.2 s; the laptop less at Zodiac, with the dome
    // lifted clear of the station card).
    const here = m.flight || m.pos !== m.target ? null : stations[m.target]?.id;
    const zodiacHere = here === "zodiac" && built.sky;
    const togetherHere = here === "together" && built.map;
    const lifted = places.findIndex((x) => x.id === (place ?? pin));
    const closeTo = zodiacHere ? (sign !== null ? 1 : wide ? 0.3 : 0.62) : togetherHere ? (lifted >= 0 ? 1 : 0.62) : 0;
    m.close += (closeTo - m.close) * (1 - Math.exp(-dt / 0.2));
    if (Math.abs(m.close - closeTo) < 1e-4) m.close = closeTo;
    const focus = zodiacHere ? built.sky!.focus() : togetherHere ? built.map!.centre() : null;
    if (m.close > 0 && focus) {
      target.getWorldDirection(m.ahead);
      const ahead = m.ahead.multiplyScalar(target.position.distanceTo(focus)).add(target.position);
      if (zodiacHere && wide) focus.y -= 1.35 * (1 - m.lift);
      target.position.lerp(focus, (zodiacHere ? 0.3 : 0.42) * (1 - (wide ? 0.2 : 0.5) * m.lift) * m.close);
      target.lookAt(ahead.lerp(focus, m.close));
      target.updateMatrixWorld();
    }
    target.getWorldDirection(m.ahead);
    for (const k of ["x", "y", "z"] as const) {
      m.eye[k] = damp(m.eye[k], target.position[k], dt);
      m.look[k] = damp(m.look[k], target.position[k] + 10 * m.ahead[k], dt);
    }
    m.fov = damp(m.fov, target.fov, dt);
    const fov = m.fov;
    m.lift = damp(m.lift, sheet ? 1 : 0, dt);
    m.first = false;
    // The world's own motion (birds, drift, the Home motif) while the guest is active; it eases to rest after the idle
    // time (design 5 §4.4) and rendering stops.
    m.speed = damp(m.speed, awake.current ? 1 : 0, dt);
    m.phase += dt * m.speed;
    if (m.depth < 1) built.animate(m.phase);
    built.sky?.(m.phase, cam, dt); // the wheel's turn is a guest's move, not the world's idle motion: it finishes at rest
    // Together: the map turns (ease constant 0.18 s) and the open place's pin lifts (0.1 s).
    m.turn += (mapTurn - m.turn) * (1 - Math.exp(-dt / 0.18));
    if (Math.abs(m.turn - mapTurn) < 1e-4) m.turn = mapTurn;
    built.map?.turn(m.turn);
    const pinsMoving = pins.current?.lift(lifted >= 0 ? lifted : null, dt) ?? false;
    if (m.posting >= 0) {
      m.posting = Math.min(1.6, m.posting + dt);
      built.post(m.posting);
      if (m.posting === 1.6) m.posting = -1;
    }
    // Inside: the room turns (a drag, its inertia, towards a focused or picked item, or its own slow drift while the
    // guest is active and nothing is picked).
    if (!m.drag) {
      if (m.aim !== null) {
        m.yaw = damp(m.yaw, m.aim, dt);
        if (m.yaw === m.aim) m.aim = null;
      } else if (m.v) ({ angle: m.yaw, v: m.v } = spin(m.yaw, m.v, dt));
      else if (room && m.depth === 2 && chosen === null) m.yaw += room.drift * dt * m.speed;
    }
    if (el && m.depth >= 1 && el.dataset.yaw !== m.yaw.toFixed(4)) el.dataset.yaw = m.yaw.toFixed(4);
    if (outdoors.current) outdoors.current.visible = m.depth < 1;
    if (indoors.current) indoors.current.visible = m.depth >= 1;
    state.scene.fog = m.depth >= 1 && room ? room.fog : built.fog;
    if (state.scene.environment) state.scene.environmentIntensity = m.depth >= 1 && room ? 0.6 : 0.55; // the boards' rooms, studio
    if (m.depth < 1) {
      // Leg one: the camera closes on the landmark and the lens narrows by 35 %.
      const e = smooth(m.depth);
      const block = built.doors[Math.round(m.pos)].clone();
      const toward = block.clone().sub(m.eye).normalize();
      cam.position.lerpVectors(m.eye, block.clone().addScaledVector(toward, -3.5), e);
      cam.lookAt(probe.lerpVectors(m.look, block, e));
      cam.fov = fov * (1 - 0.35 * e);
    } else if (room) {
      // Leg two: inside, the room's camera keeps moving forward as the room fades in (the boards' lens per size).
      m.roomMoving = room.update(dt, m.phase, m.depth - 1, size.width / size.height, m.yaw, chosen, wide ? 50 : tablet ? 54 : 60);
      indoors.current?.updateMatrixWorld(true);
      cam.position.copy(room.camera.position).add(ROOM);
      cam.quaternion.copy(room.camera.quaternion);
      cam.fov = room.camera.fov;
    }
    cam.aspect = size.width / size.height;
    cam.updateProjectionMatrix();
    // With the sheet up the landmark moves into the free part: up on phone and tablet, left on the laptop; a room keeps
    // its subject central, so it moves less (the boards').
    if (m.lift && m.depth === 0) cam.projectionMatrix.elements[wide ? 8 : 9] += m.lift * (wide ? 0.38 : tablet ? -0.5 : -0.75);
    else if (m.lift && m.depth >= 1) cam.projectionMatrix.elements[wide ? 8 : 9] += m.lift * (wide ? 0.38 : -0.42);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
    built.travel(cam, built.doors[m.target], flight?.arc);
    // The labels of the current and the next station, over their landmarks. A label behind the camera, off screen or
    // over the chrome (menu, station bar, sheet: `[data-chrome]`) finds no free spot and is not shown (§4.3.1).
    // Every read comes first (one layout), then the writes: boxes are computed from the projected point and the size.
    // `.world` is fixed at the viewport's origin, so the scene's coordinates are the viewport's.
    type Box = { left: number; top: number; right: number; bottom: number };
    const chrome: Box[] = [...document.querySelectorAll("[data-chrome]")].flatMap((c) => {
      const r = c.checkVisibility({ visibilityProperty: true }) ? c.getBoundingClientRect() : null; // the names step aside by visibility
      return r && r.height && r.width ? [r] : []; // an empty status line covers nothing
    });
    const labels = [...(el?.querySelectorAll<HTMLButtonElement>("[data-labels] button") ?? [])];
    const targets = m.depth >= 1 && !sheet ? [...(el?.querySelectorAll<HTMLButtonElement>("[data-targets] button") ?? [])] : [];
    const picks = sheet || m.depth > 0 || m.flight ? [] : [...(el?.querySelectorAll<HTMLButtonElement>("[data-picks] button") ?? [])]; // under the sheet: kept as they were
    const sizes = new Map([...labels, ...targets, ...picks].map((b) => [b, [b.offsetWidth, b.offsetHeight]]));
    const over = (box: Box) => chrome.some((c) => box.left < c.right && c.left < box.right && box.top < c.bottom && c.top < box.bottom);
    // The boards' placement: beside the station's projected landmark (below, above, left, right), kept 10 px inside the
    // view and 6 px clear of the chrome, of every landmark in front and of the other label.
    const boxes = m.depth > 0 || m.flight ? [] : built.bounds.map((b) => projectBounds(b, cam, size.width, size.height));
    const blocked: Box[] = [...chrome];
    const fits = (r: Box) =>
      r.left >= 10 && r.right <= size.width - 10 && r.top >= 10 && r.bottom <= size.height - 10 &&
      !blocked.some((c) => r.left < c.right + 6 && r.right > c.left - 6 && r.top < c.bottom + 6 && r.bottom > c.top - 6);
    // The sign targets come first, beside their lit sign (above, below, right, left; 14 px off, so the sign shows), clear
    // of the chrome and of each other; the landmarks do not block them (they sit on the dome). Hidden while flying.
    const lit = m.depth > 0 ? [] : zodiacHere ? built.sky!.signs() : togetherHere ? ((pins.current?.group.userData.heads() as THREE.Vector3[] | undefined) ?? []) : [];
    picks.forEach((b, k) => {
      const p = lit[k]?.clone().project(cam);
      const [w, h] = sizes.get(b)!;
      const [x, y] = p ? [((p.x + 1) / 2) * size.width, ((1 - p.y) / 2) * size.height] : [0, 0];
      const clampedX = Math.max(w / 2 + 12, Math.min(x, size.width - w / 2 - 12));
      const candidates = [[x, y - h / 2 - 14], [x, y + h / 2 + 14], [x + w / 2 + 14, y], [x - w / 2 - 14, y]];
      if (zodiacHere) {
        // Keep the face clear. Measure the dial in screen pixels even as the camera closes in.
        const center = zodiacHere.focus();
        const radius = (theme === "b_cosmic" ? 0.78 : 1) * 1.64 * size.height /
          (2 * center.distanceTo(cam.position) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
        const cy = (1 - center.project(cam).y) * size.height / 2;
        const offset = radius + h / 2 + 6;
        const side = y > cy ? 1 : -1;
        const lane = Math.min(w / 2 + 6, size.width / 2 - w / 2 - 12);
        const pairedX = size.width / 2 + (k ? lane : -lane);
        candidates.unshift([clampedX, cy + side * offset], [pairedX, cy + side * offset],
          [size.width - pairedX, cy + side * offset]);
        candidates.push([clampedX, cy - side * offset]);
      }
      const spot = !p || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1 ? undefined :
        candidates.find(([cx, cy]) => fits({ left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 }));
      b.style.visibility = spot ? "" : "hidden";
      if (!spot) return;
      b.style.transform = `translate(${spot[0]}px, ${spot[1]}px) translate(-50%, -50%)`;
      blocked.push({ left: spot[0] - w / 2, right: spot[0] + w / 2, top: spot[1] - h / 2, bottom: spot[1] + h / 2 });
    });
    blocked.push(...boxes.flatMap((b) => (b.front ? [b] : [])));
    [index, index + 1].forEach((i, k) => {
      const b = labels[k];
      const box = boxes[i];
      if (!b || !box) return;
      const [w, h] = sizes.get(b)!;
      const onScreen = box.front && box.right >= 0 && box.left <= size.width && box.bottom >= 0 && box.top <= size.height;
      const middle = box.front ? (box.top + box.bottom) / 2 : 0;
      const centre = box.front ? Math.max(w / 2 + 10, Math.min(size.width - w / 2 - 10, (box.left + box.right) / 2)) : 0;
      const spot = !onScreen || !box.front
        ? undefined
        : [[centre, box.bottom + h / 2 + 10], [centre, box.top - h / 2 - 10], [box.left - w / 2 - 10, middle], [box.right + w / 2 + 10, middle]].find(([x, y]) =>
            fits({ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 }),
          );
      b.style.visibility = spot ? "" : "hidden";
      if (!spot) return;
      const [x, y] = spot;
      b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      blocked.push({ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 });
    });
    // The theme glow over the cut, and the room's item targets over their frames (turned away: see-through, still
    // focusable, so the keyboard reaches every item and focus turns the room to it).
    const glow = el?.querySelector<HTMLElement>("[data-glow]");
    if (glow) glow.style.opacity = String(glowOf(m.depth));
    targets.forEach((b, i) => {
      const item = room?.items[i];
      if (!item) return;
      item.getWorldPosition(probe).project(cam);
      // Over its item, kept 10 px inside the view (an item near the edge keeps its label whole); away while the item is
      // behind, off screen or under the chrome.
      const [w, h] = sizes.get(b)!;
      const clamp = (v: number, half: number, end: number) => Math.max(half + 10, Math.min(end - half - 10, v));
      const x = clamp(((probe.x + 1) / 2) * size.width, w / 2, size.width);
      const y = clamp(((1 - probe.y) / 2) * size.height, h / 2, size.height);
      b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      const box = { left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 };
      b.toggleAttribute("data-away", probe.z > 1 || Math.abs(probe.x) > 1 || Math.abs(probe.y) > 1 || over(box));
    });
    if (!m.drawn) {
      m.drawn = true;
      setDrawn();
    }
    // Until the labels have mounted (after the first frame) the scene asks for frames, so they get placed.
    const still = m.speed === 0 && !built.sky?.busy() && m.depth === goal && !m.v && m.aim === null && !m.drag && !(m.depth >= 1 && m.roomMoving);
    const resting = labels.length > 0 && still && !m.flight && m.eye.distanceTo(target.position) < 1e-3 && m.look.distanceTo(probe.copy(target.position).addScaledVector(m.ahead, 10)) < 1e-3 && Math.abs(m.fov - target.fov) < 1e-3 && Math.abs(m.lift - (sheet ? 1 : 0)) < 1e-3 && m.close === closeTo && m.posting < 0 && m.turn === mapTurn && !pinsMoving;
    if (!resting) invalidate();
  });

  return (
    <>
      <group ref={indoors} visible={false}>
        {room && <primitive object={room.group} />}
      </group>
      {/* The world's lights stay with the world: a room has its own (the boards' interior.js). */}
      <group ref={outdoors}>
        <primitive object={built.lights} />
        <primitive object={built.root} />
      </group>
    </>
  );
}

// T5.4: the phone readout (design 5 test 11 on the test phones), once a second: the frame rate over drawing time and the
// worst frame (three/stats.ts meter; an idle world reads 0 fps), the last frame's draw calls and triangles, the loaded
// texture memory and the pixel density.
function Stats({ out }: { out: RefObject<HTMLOutputElement | null> }) {
  const { gl, scene } = useThree();
  const [m] = useState(meter);
  const [kept] = useState(() => new Set<THREE.Texture>());
  useFrame((_, delta) => m.frame(delta));
  useEffect(() => {
    const id = window.setInterval(() => {
      const { fps, worst } = m.read();
      const { calls, triangles } = gl.info.render;
      if (out.current)
        out.current.textContent = `${fps} fps · worst ${worst} ms · ${calls} calls · ${(triangles / 1000).toFixed(1)}k tris · ${(textureBytes(scene, kept) / 1048576).toFixed(1)} MB tex · dpr ${+gl.getPixelRatio().toFixed(2)}`;
    }, 1000);
    return () => window.clearInterval(id);
  }, [gl, scene, out, m, kept]);
  return null;
}

export default function World(props: Props) {
  const { stations, at, sheet, signs, places, place, labels, inside, items, itemsLabel, hint, loading, onGo, onOpen, onPlace, onFail, onLost } = props;
  const [drawn, setDrawn] = useState(false);
  // A tapped sign turns to the front and its render forms (0.42 s), then the sheet opens; it goes back when the sheet
  // closes or the guest moves on (guest motion §8.1).
  // A tapped pin lifts (0.36 s), then its place opens; the open place keeps it lifted (`place`).
  const [sign, setSign] = useState<number | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [was, setWas] = useState({ sheet, at, place });
  if (was.sheet !== sheet || was.at !== at || was.place !== place) {
    setWas({ sheet, at, place });
    if (!sheet || was.at !== at) setSign(null);
    if (!sheet || was.at !== at || (was.place && !place)) setPin(null);
  }
  const turning = useRef(0);
  useEffect(() => () => clearTimeout(turning.current), [at]);
  const choose = (k: number, from: HTMLElement) => {
    setSign(k);
    clearTimeout(turning.current);
    turning.current = window.setTimeout(() => onOpen(from), 420);
  };
  const lift = (id: string, from: HTMLElement) => {
    setPin(id);
    clearTimeout(turning.current);
    turning.current = window.setTimeout(() => onPlace(id, from), 360);
  };
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [hinting, setHinting] = useState(false);
  // The room's picked item: at Zodiac the chosen sign, at Together the lifted pin or open place (as outside), else the
  // item brought forward.
  const things = at === "together" ? items ?? [] : items?.slice(0, MAX_ITEMS) ?? [];
  const indexOf = (id: string | null) => (id === null ? -1 : things.findIndex((x) => x.id === id));
  const chosen = at === "zodiac" ? sign : [indexOf(at === "together" ? (place ?? pin) : picked)].map((k) => (k >= 0 ? k : null))[0];
  // A tap on an item, or its target: Zodiac's sign and Together's pin open their sheet (focus comes back to the target),
  // any other item comes forward, and again goes back.
  const pick = (i: number, from?: HTMLElement) => {
    setHinting(false);
    const x = things[i];
    const el = from ?? box.current?.querySelector<HTMLElement>(`[data-targets] [data-i="${i}"]`);
    if (!x) return;
    if (at === "zodiac" && el) return choose(i, el);
    if (at === "together" && el) return lift(x.id, el);
    setPicked((p) => (p === x.id ? null : x.id));
  };
  const onInside = useCallback(() => {
    setPicked(null);
    setHinting(true);
  }, []);
  const onDrag = useCallback(() => setHinting(false), []);
  const [cap, setCap] = useState(() => Math.min(2, devicePixelRatio)); // design 5 §4.3.1: the screen's density up to 2
  const [stats] = useState(() => statsWanted(process.env.VEGENUS_PREVIEW, location.search));
  const statsOut = useRef<HTMLOutputElement>(null);
  // Health re-arms on a new callback (it would drop the live flag), so it gets a stable one.
  const failRef = useRef({ onFail, onLost });
  useEffect(() => {
    failRef.current = { onFail, onLost };
  }, [onFail, onLost]);
  const fail = useCallback((why: "slow" | "lost") => failRef.current.onFail(why), []);
  const lost = useCallback(() => failRef.current.onLost(), []);
  const index = Math.max(0, stations.findIndex((x) => x.id === at));
  const shown = [stations[index], stations[index + 1]].filter(Boolean);
  return (
    <div ref={box} className={s.world} data-world="">
      <Canvas
        aria-hidden="true"
        frameloop="demand"
        dpr={[1, cap]}
        camera={{ near: 0.5, far: 400 }}
        gl={{ powerPreference: "default", alpha: true, antialias: devicePixelRatio < 2, toneMapping: THREE.NeutralToneMapping }}
      >
        <Health setCap={setCap} fail={fail} onLost={lost} />
        {stats && <Stats out={statsOut} />}
        <Rest idle={IDLE_MS} root={box}>
          <Scene {...props} chosen={chosen} sign={sign} pin={pin} setDrawn={() => setDrawn(true)} onPick={pick} onInside={onInside} onDrag={onDrag} />
        </Rest>
      </Canvas>
      <div className={s.worldGlow} data-glow="" aria-hidden="true" />
      {stats && <output ref={statsOut} className={s.worldStats} data-stats="" aria-hidden="true" />}
      {(!drawn || (inside && !items)) && <WorldLoading text={loading} />}
      {drawn && inside && items && (
        <nav aria-label={itemsLabel} className={s.worldTargets} data-targets="">
          {things.slice(0, MAX_ITEMS).map((x, i) => (
            <button key={x.id} type="button" data-i={i} lang={x.lang} aria-pressed={chosen === i} onClick={(e) => pick(i, e.currentTarget)}>
              {x.label}
            </button>
          ))}
        </nav>
      )}
      {drawn && inside && at === "together" && things.length > 1 && (
        <PlaceChooser things={things} label={itemsLabel} onPick={(i, from) => pick(i, from)} />
      )}
      {hinting && inside && (
        <p className={s.worldHint} data-hint="" onAnimationEnd={() => setHinting(false)}>
          {hint}
        </p>
      )}
      {drawn && at === "zodiac" && signs.labels.length > 0 && (
        <nav aria-label={itemsLabel} className={s.worldPicks} data-picks="">
          {signs.labels.map((x, k) => (
            <button key={k} type="button" aria-pressed={sign === k} onClick={(e) => choose(k, e.currentTarget)}>
              {x}
            </button>
          ))}
        </nav>
      )}
      {drawn && at === "together" && places.length > 0 && (
        <nav aria-label={itemsLabel} className={s.worldPicks} data-picks="">
          {places.map((x, k) => (
            <button key={x.id} type="button" aria-label={x.label} lang={x.lang} aria-pressed={(place ?? pin) === x.id} onClick={(e) => lift(x.id, e.currentTarget)}>
              {k + 1}
            </button>
          ))}
        </nav>
      )}
      {drawn && (
        <nav aria-label={labels} className={s.worldLabels} data-labels="">
          {shown.map((x, k) => (
            <button
              key={x.id}
              type="button"
              aria-current={k === 0 ? "location" : undefined}
              onClick={() => (k === 0 ? onOpen() : onGo(x.id))}
            >
              {x.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
