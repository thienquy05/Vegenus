"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { damp, deepen, flightAt, fly, glowOf, layout, smooth, spin, swipeOf, type Flight } from "./rail";
import s from "../guest.module.css";
import { WorldLoading } from "../world-loading";
import { Health } from "./stage";

// World mode (T5.2; design 5 §4.3, §4.3.1): the whole site as one scene of stations on a rail, on the plain layout (the
// theme worlds are T5.3). Loaded only once the mode is World. The route is the only state: `at` is the route's station,
// and the camera always flies (≤ 1.2 s) towards it, a newer route retargeting from where it is. The scene takes its own
// gestures (a swipe moves one station, a tap on a station goes there or opens the current one's sheet); DOM above it
// (the sheet, the station bar, the menu) keeps its own. Text is DOM: the two in-scene labels are buttons placed over the
// projected landmarks. `[data-world]` carries `data-at` (the station where the camera last came to rest, written by the
// scene, never by the route) and `data-flying` while it flies, for the tests.
//
// Walk-in rooms (Q185, guest motion §8.1): `inside` is the route's (the address's `#inside`). The dive is the depth 0
// (station) → 1 (doorway, the theme glow over the cut) → 2 (inside), stepped per frame; a room still loading holds in
// the doorway. A route to another station while inside leaves first, then flies. Inside, a drag turns the room with
// inertia, a tap brings an item forward (again puts it back); every item has a focusable 44 px DOM target, and focusing
// one turns the room to it. `data-room` ("in" once inside, "diving" on the way) and `data-yaw` are for the tests.
export type Station = { id: string; label: string };
export type Thing = { id: string; label: string; lang?: string };
type Props = {
  stations: Station[]; // the enabled sections, in rail order
  at: string;
  sheet: boolean; // the sheet is up: the landmark moves into the free part of the view
  theme: string;
  labels: string; // the in-scene labels' accessible group name
  inside: boolean;
  items?: Thing[]; // the current station's room; none: no room (or not loaded yet)
  itemsLabel: string;
  hint: string;
  onGo: (id: string) => void;
  onOpen: () => void;
  onEnter: () => void;
  onArrive: (id: string) => void;
  onFail: (why: "slow" | "lost") => void; // a frame-rate decline (World → Page), or a context gone for good (Static)
  onLost: () => void; // every context loss, at once
  loading: string;
};

const UP = new THREE.Vector3(0, 1, 0);
const TAP_PX = 8;
const ROOM = new THREE.Vector3(0, -300, 0); // the room's centre, far below the rail
const RING = 7; // the gallery's radius
const EYE = 1.6; // eye height inside
const MAX_ITEMS = 12; // shortcut: the plain room holds the first 12 (the sheet lists all); T5.3 builds the real rooms
const DRAG = Math.PI / 400; // a drag of 400 px turns the room half way round
const angleOf = (i: number, n: number) => (i * 2 * Math.PI) / n;
const turnTo = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)); // the short way
const css = (name: string, fallback: string) => {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return new THREE.Color().setStyle(value && CSS.supports("color", value) ? value : fallback);
};

// The camera's pose at rail position `pos` (station units): behind and above the station, turned so the next one stands
// aside, swinging back and up once per flight (`arc`). Phone and tablet portrait, laptop wider (design 5 §4.3.1 sizes).
function pose(curve: THREE.CatmullRomCurve3 | null, points: THREE.Vector3[], pos: number, arc: number, wide: boolean) {
  const n = points.length;
  const t = n > 1 ? Math.min(1, Math.max(0, pos / (n - 1))) : 0;
  const anchor = curve ? curve.getPoint(t) : points[0].clone();
  const ahead = (curve ? curve.getTangent(t) : new THREE.Vector3(0, 0, -1)).setY(0).normalize();
  const view = ahead.clone().applyAxisAngle(UP, wide ? 0.42 : 0.2);
  const side = new THREE.Vector3(-view.z, 0, view.x);
  const distance = (wide ? 15 : 13) + arc * 9;
  const eye = anchor.clone().addScaledVector(view, -distance).addScaledVector(UP, 4.5 + arc * 5).addScaledVector(side, arc * 3);
  const look = anchor.clone().addScaledVector(UP, 1.6).addScaledVector(ahead, arc * 10);
  return { eye, look };
}

type SceneProps = Props & { picked: string | null; setDrawn: () => void; onPick: (id: string) => void; onInside: () => void; onDrag: () => void };
function Scene({ stations, at, sheet, theme, inside, items, onGo, onOpen, onEnter, onArrive, picked, setDrawn, onPick, onInside, onDrag }: SceneProps) {
  // The scene, camera and renderer are three.js objects the frame loop changes: read through `get()`, as map.tsx does.
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  const size = useThree((state) => state.size);
  // The DOM around the canvas: `[data-world]` and its labels (rendered by World, outside the Canvas).
  const host = useCallback(() => get().gl.domElement.closest<HTMLElement>("[data-world]"), [get]);
  const n = stations.length;
  const points = useMemo(() => layout(n).map((p) => new THREE.Vector3(...p)), [n]);
  const curve = useMemo(() => (points.length > 1 ? new THREE.CatmullRomCurve3(points) : null), [points]);
  const rail = useMemo(() => (curve ? new THREE.BufferGeometry().setFromPoints(curve.getPoints(24 * n)) : null), [curve, n]);
  useEffect(() => () => rail?.dispose(), [rail]);
  const colors = useMemo(() => {
    void theme; // the tokens are read again when the theme changes
    return { accent: css("--accent", "#c86b8f"), surface: css("--surface", "#ffffff"), line: css("--line", "#999999") };
  }, [theme]);
  const index = Math.max(0, stations.findIndex((x) => x.id === at));
  const blocks = useRef<THREE.Mesh[]>([]);
  const frames = useRef<THREE.Group[]>([]);
  const outdoors = useRef<THREE.Group>(null);
  const indoors = useRef<THREE.Group>(null);
  const things = (items ?? []).slice(0, MAX_ITEMS);
  const goal = !inside ? 0 : items ? 2 : 1;
  const motion = useRef({
    // The first flight is done at once: the first frame arrives.
    pos: index, target: index, flight: fly(index, index, 0) as Flight | null, eye: new THREE.Vector3(), look: new THREE.Vector3(), lift: 0, first: true, drawn: false,
    probe: new THREE.Vector3(), depth: goal, yaw: 0, v: 0, aim: null as number | null, drag: null as { x: number; yaw: number; lastX: number; lastT: number } | null,
    down: null as { x: number; y: number; t: number; id: number } | null,
    forward: [] as number[], arrived: goal === 2,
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
  useEffect(() => invalidate(), [sheet, size, inside, items, picked, invalidate]);
  // A focused item target turns the room to face it.
  useEffect(() => {
    const el = host();
    const turn = (e: FocusEvent) => {
      const i = Number((e.target as HTMLElement).dataset?.i);
      if (!Number.isInteger(i)) return;
      const m = motion.current;
      m.v = 0;
      m.aim = turnTo(m.yaw, angleOf(i, things.length));
      invalidate();
    };
    el?.addEventListener("focusin", turn);
    return () => el?.removeEventListener("focusin", turn);
  }, [host, things.length, invalidate]);

  // The gestures read the latest props here, so a re-render mid-stroke (new callbacks, a list that loads) keeps the stroke.
  const latest = useRef({ stations, index, items, things, onGo, onOpen, onEnter, onPick, onDrag });
  useLayoutEffect(() => {
    latest.current = { stations, index, items, things, onGo, onOpen, onEnter, onPick, onDrag };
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
      const { stations, index, items, things, onGo, onOpen, onEnter, onPick, onDrag } = latest.current;
      if (m.drag) {
        m.drag = null;
        if (Math.hypot(dx, dy) > TAP_PX) return onDrag();
        m.v = 0;
        const live = frames.current.slice(0, things.length); // a longer room's leftover frames are not in the scene
        const hit = ray(e, live);
        const i = hit ? live.findIndex((f) => f === hit.object.parent) : -1;
        if (i >= 0) onPick(things[i].id);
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
      const hit = ray(e, blocks.current);
      const i = hit ? blocks.current.indexOf(hit.object as THREE.Mesh) : -1;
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
      if (m.depth === 2) el.dataset.room = "in";
      else if (m.depth > 0) el.dataset.room = "diving";
      else delete el.dataset.room;
    }
    if (m.depth === 2 && !m.arrived) onInside();
    m.arrived = m.depth === 2;
    if (m.depth === 0 && !m.flight && m.pos !== m.target) {
      m.flight = fly(m.pos, m.target, performance.now());
      if (el) el.dataset.flying = "";
    }
    let arc = 0;
    if (m.flight) {
      const f = flightAt(m.flight, performance.now());
      m.pos = f.at;
      arc = f.arc;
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
    const wide = size.width >= 1200;
    const target = pose(curve, points, m.pos, arc, wide);
    for (const k of ["x", "y", "z"] as const) {
      m.eye[k] = damp(m.eye[k], target.eye[k], dt);
      m.look[k] = damp(m.look[k], target.look[k], dt);
    }
    m.lift = damp(m.lift, sheet ? 1 : 0, dt);
    m.first = false;
    const portrait = size.width < size.height;
    const tablet = size.width >= 768 && !wide;
    // The tablet is the phone's pose with a 20 % wider lens (design 5 §4.3.1).
    const fov = portrait ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(27)) * (tablet ? 1.2 : 1))) : 40;
    // Inside: the room turns (a drag, its inertia, or towards a focused item) and the picked item comes forward.
    if (!m.drag) {
      if (m.aim !== null) {
        m.yaw = damp(m.yaw, m.aim, dt);
        if (m.yaw === m.aim) m.aim = null;
      } else if (m.v) ({ angle: m.yaw, v: m.v } = spin(m.yaw, m.v, dt));
    }
    if (el && m.depth >= 1) el.dataset.yaw = m.yaw.toFixed(4);
    things.forEach((x, i) => {
      m.forward[i] = damp(m.forward[i] ?? 0, x.id === picked ? 1 : 0, dt);
      const a = angleOf(i, things.length);
      frames.current[i]?.position.set(Math.sin(a) * (RING - 2.5 * m.forward[i]), EYE, -Math.cos(a) * (RING - 2.5 * m.forward[i]));
      frames.current[i]?.lookAt(ROOM.x, ROOM.y + EYE, ROOM.z);
    });
    if (outdoors.current) outdoors.current.visible = m.depth < 1;
    if (indoors.current) indoors.current.visible = m.depth >= 1;
    if (m.depth < 1) {
      // Leg one: the camera closes on the landmark and the lens narrows by 35 %.
      const e = smooth(m.depth);
      const block = points[Math.round(m.pos)].clone().addScaledVector(UP, 1.6);
      const toward = block.clone().sub(m.eye).normalize();
      cam.position.lerpVectors(m.eye, block.clone().addScaledVector(toward, -3.5), e);
      cam.lookAt(probe.lerpVectors(m.look, block, e));
      cam.fov = fov * (1 - 0.35 * e);
    } else {
      // Leg two: inside, the camera keeps moving forward as the room fades in.
      const e = smooth(m.depth - 1);
      const ahead = new THREE.Vector3(Math.sin(m.yaw), 0, -Math.cos(m.yaw));
      cam.position.copy(ROOM).addScaledVector(UP, EYE).addScaledVector(ahead, -4 * (1 - e));
      cam.lookAt(probe.copy(cam.position).add(ahead));
      cam.fov = portrait ? 70 : 60;
    }
    cam.aspect = size.width / size.height;
    cam.updateProjectionMatrix();
    // With the sheet up the landmark moves into the free part: up on phone and tablet, left on the laptop.
    if (m.lift && m.depth === 0) cam.projectionMatrix.elements[wide ? 8 : 9] += m.lift * (wide ? 0.38 : tablet ? -0.5 : -0.75);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
    // The labels of the current and the next station, over their landmarks. A label behind the camera, off screen or
    // over the chrome (menu, station bar, sheet: `[data-chrome]`) finds no free spot and is not shown (§4.3.1).
    // Every read comes first (one layout), then the writes: boxes are computed from the projected point and the size.
    // `.world` is fixed at the viewport's origin, so the scene's coordinates are the viewport's.
    type Box = { left: number; top: number; right: number; bottom: number };
    const chrome: Box[] = [...document.querySelectorAll("[data-chrome]")].flatMap((c) => {
      const r = c.checkVisibility() ? c.getBoundingClientRect() : null;
      return r && r.height && r.width ? [r] : []; // an empty status line covers nothing
    });
    const labels = [...(el?.querySelectorAll<HTMLButtonElement>("[data-labels] button") ?? [])];
    const targets = m.depth >= 1 ? [...(el?.querySelectorAll<HTMLButtonElement>("[data-targets] button") ?? [])] : [];
    const sizes = new Map([...labels, ...targets].map((b) => [b, [b.offsetWidth, b.offsetHeight]]));
    const over = (box: Box) => chrome.some((c) => box.left < c.right && c.left < box.right && box.top < c.bottom && c.top < box.bottom);
    const inView = (box: Box) => box.left >= 0 && box.top >= 0 && box.right <= size.width && box.bottom <= size.height;
    [index, index + 1].forEach((i, k) => {
      const b = labels[k];
      if (!b || !points[i]) return;
      probe.copy(points[i]).addScaledVector(UP, 4.2).project(cam);
      const [x, y] = [((probe.x + 1) / 2) * size.width, ((1 - probe.y) / 2) * size.height];
      const [w, h] = sizes.get(b)!;
      b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      const box = { left: x - w / 2, top: y - h, right: x + w / 2, bottom: y };
      const shown = probe.z < 1 && inView(box) && !over(box);
      b.style.visibility = shown ? "" : "hidden";
      if (shown) chrome.push(box); // the next station's label never covers the current one's
    });
    // The theme glow over the cut, and the room's item targets over their frames (turned away: see-through, still
    // focusable, so the keyboard reaches every item and focus turns the room to it).
    const glow = el?.querySelector<HTMLElement>("[data-glow]");
    if (glow) glow.style.opacity = String(glowOf(m.depth));
    targets.forEach((b, i) => {
      const frame = frames.current[i];
      if (!frame) return;
      frame.getWorldPosition(probe).project(cam);
      const [x, y] = [((probe.x + 1) / 2) * size.width, ((1 - probe.y) / 2) * size.height];
      const [w, h] = sizes.get(b)!;
      b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      const box = { left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 };
      b.toggleAttribute("data-away", probe.z > 1 || !inView(box) || over(box));
    });
    if (!m.drawn) {
      m.drawn = true;
      setDrawn();
    }
    // Until the labels have mounted (after the first frame) the scene asks for frames, so they get placed.
    const still = m.depth === goal && !m.v && m.aim === null && !m.drag && things.every((x, i) => m.forward[i] === (x.id === picked ? 1 : 0));
    const resting = labels.length > 0 && still && !m.flight && m.eye.distanceTo(target.eye) < 1e-3 && m.look.distanceTo(target.look) < 1e-3 && Math.abs(m.lift - (sheet ? 1 : 0)) < 1e-3;
    if (!resting) invalidate();
  });

  return (
    <>
      <hemisphereLight args={[colors.surface, colors.line, 1.2]} />
      <directionalLight position={[8, 14, 6]} intensity={1.4} />
      <group ref={indoors} position={ROOM} visible={false}>
        <mesh position={[0, 5, 0]}>
          <cylinderGeometry args={[12, 12, 12, 48, 1, true]} />
          <meshStandardMaterial color={colors.surface} side={THREE.BackSide} roughness={0.9} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1, 0]}>
          <circleGeometry args={[12, 48]} />
          <meshStandardMaterial color={colors.line} roughness={0.9} />
        </mesh>
        {things.map((x, i) => (
          <group
            key={x.id}
            ref={(g) => {
              if (g) frames.current[i] = g;
            }}
          >
            <mesh>
              <boxGeometry args={[2.6, 3.2, 0.12]} />
              <meshStandardMaterial color={colors.accent} roughness={0.5} />
            </mesh>
            <mesh position={[0, 0, 0.07]}>
              <planeGeometry args={[2.2, 2.8]} />
              <meshStandardMaterial color={colors.surface} roughness={0.8} />
            </mesh>
          </group>
        ))}
      </group>
      <group ref={outdoors}>
      {rail && (
        <line>
          <primitive object={rail} attach="geometry" />
          <lineBasicMaterial color={colors.line} />
        </line>
      )}
      {points.map((p, i) => (
        <group key={stations[i].id} position={p}>
          <mesh position={[0, -0.5, 0]}>
            <cylinderGeometry args={[3.2, 3.6, 1, 32]} />
            <meshStandardMaterial color={colors.surface} roughness={0.7} />
          </mesh>
          <mesh
            ref={(mesh) => {
              if (mesh) blocks.current[i] = mesh;
            }}
            position={[0, 1.6, 0]}
          >
            <boxGeometry args={[3, 3, 3]} />
            <meshStandardMaterial color={colors.accent} roughness={0.45} />
          </mesh>
        </group>
      ))}
      </group>
    </>
  );
}

export default function World(props: Props) {
  const { stations, at, labels, inside, items, itemsLabel, hint, loading, onGo, onOpen, onFail, onLost } = props;
  const [drawn, setDrawn] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [hinting, setHinting] = useState(false);
  const pick = useCallback((id: string) => {
    setHinting(false);
    setPicked((x) => (x === id ? null : id));
  }, []);
  const onInside = useCallback(() => {
    setPicked(null);
    setHinting(true);
  }, []);
  const onDrag = useCallback(() => setHinting(false), []);
  const [cap, setCap] = useState(() => Math.min(2, devicePixelRatio)); // design 5 §4.3.1: the screen's density up to 2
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
    <div className={s.world} data-world="">
      <Canvas
        aria-hidden="true"
        frameloop="demand"
        dpr={[1, cap]}
        camera={{ near: 0.5, far: 400 }}
        gl={{ powerPreference: "default", alpha: true, antialias: devicePixelRatio < 2, toneMapping: THREE.NeutralToneMapping }}
      >
        <Health setCap={setCap} fail={fail} onLost={lost} />
        <Scene {...props} picked={picked} setDrawn={() => setDrawn(true)} onPick={pick} onInside={onInside} onDrag={onDrag} />
      </Canvas>
      <div className={s.worldGlow} data-glow="" aria-hidden="true" />
      {(!drawn || (inside && !items)) && <WorldLoading text={loading} />}
      {drawn && inside && items && (
        <nav aria-label={itemsLabel} className={s.worldTargets} data-targets="">
          {items.slice(0, MAX_ITEMS).map((x, i) => (
            <button key={x.id} type="button" data-i={i} lang={x.lang} aria-pressed={x.id === picked} onClick={() => pick(x.id)}>
              {x.label}
            </button>
          ))}
        </nav>
      )}
      {hinting && inside && (
        <p className={s.worldHint} data-hint="" onAnimationEnd={() => setHinting(false)}>
          {hint}
        </p>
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
