"use client";
import { View } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { ART, type ArtTheme } from "../together-art";
import { drawing, faceWith, FRAME, HEART, headScale, type Pin, routeOf, STAR } from "../together-map";
import { Drawn } from "./motifs";

// G4's live map in Page mode (T4.5, MAP.md, CHECKS "Carried to build" 2-4 and 7): the theme's v5.2 face on a slab seen
// from above at the boards' tilt (depth squashed by cos 56°), its four edge layers stacked below, and a standing pin at
// each stored anchor. The slab, feet and stems yaw together about the drawing's centre; the heads face the camera. An
// orthographic camera is fitted to the View's own size at every angle, so nothing is cut off at any turn. Five draw
// calls for the slab, one each for feet, stems and heads (an atlas of the heads, drawn in 2D from the card's thumbs, so
// the scene gets numbers and thumb URLs only). It draws only when something moves (frameloop "demand"). Pin taps are
// read from DOM pointer events on the whole document; the canvas takes no input, and touch is never prevented.
const ELEVATION = Math.asin(Math.cos((56 * Math.PI) / 180));
const [COS, SIN] = [Math.cos(ELEVATION), Math.sin(ELEVATION)];
const W = 4.8; // the 480 × 560 drawing in slab units
const D = 5.6;
const LAYER = 0.05; // the edge layers' spacing below the face
const FACE_PX = 2; // face texture pixels per drawing unit: 960 × 1120
const MAX = 40;
const COLS = 8;
const ROWS = MAX / COLS;
const CELL = 2.4; // atlas pixels per head unit; a cell is the head's 40 × 50 units (frame and emblem), 96 × 120 px
const [STEM, LIFTED] = [0.48, 0.74]; // the boards' live stem heights (48 and 74 drawing units), times the head scale
const [TURN_S, LIFT_S] = [0.7, 0.36];
const SLOP = 8; // CSS px a tap may move between down and up

// cubic-bezier(.22, 1, .36, 1), the boards' turn and lift curve: x(u) = t by bisection, then y(u).
function ease(t: number) {
  const curve = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let [lo, hi] = [0, 1];
  for (let n = 0; n < 20; n++) [lo, hi] = curve(0.22, 0.36, (lo + hi) / 2) < t ? [(lo + hi) / 2, hi] : [lo, (lo + hi) / 2];
  return curve(1, 1, (lo + hi) / 2);
}
type Tween = { from: number; to: number; start: number; ms: number };
const progress = (tw: Tween, now: number) => (tw.ms <= 0 ? 1 : Math.min(1, (now - tw.start) / tw.ms));
const valueOf = (tw: Tween, now: number) => tw.from + (tw.to - tw.from) * ease(progress(tw, now));
// Reduced motion is Static (mode rule 2), so the live map never runs with it: no reduced branch here.
const tween = (from: number, to: number, seconds: number): Tween => ({ from, to, start: performance.now(), ms: seconds * 1000 });
const local = (p: Pin) => [(p.x / 10000) * W - W / 2, (p.y / 10000) * D - D / 2] as const;

// The head as the boards draw it (pinFace): the theme's emblem, or with a photo a frame holding it and the emblem above.
function drawHead(c: CanvasRenderingContext2D, k: ArtTheme, cell: number, photo: HTMLImageElement | null) {
  const [fill, ink] = FRAME[k];
  c.save();
  c.translate((cell % COLS) * 40 * CELL + 20 * CELL, Math.floor(cell / COLS) * 50 * CELL + 30 * CELL);
  c.scale(CELL, CELL);
  Object.assign(c, { fillStyle: fill, strokeStyle: ink, lineWidth: 2 });
  if (photo) {
    c.beginPath();
    for (const [x, y, x2, y2] of [[-13, -19, 16, -19], [16, -19, 16, 16], [16, 16, -16, 16], [-16, 16, -16, -19], [-16, -19, 16, -19]]) {
      if (x === -13) c.moveTo(x, y);
      else c.arcTo(x, y, x2, y2, 3); // the boards' rx 3
    }
    c.closePath();
    c.fill();
    c.stroke();
    const r = Math.max(24 / photo.naturalWidth, 23 / photo.naturalHeight); // cover the 24 × 23 window
    c.drawImage(photo, (photo.naturalWidth - 24 / r) / 2, (photo.naturalHeight - 23 / r) / 2, 24 / r, 23 / r, -12, -14, 24, 23);
    c.translate(0, -18);
    c.scale(0.67, 0.67);
  }
  const shape = (path: Path2D, fillStyle = fill, strokeStyle = ink) => {
    Object.assign(c, { fillStyle, strokeStyle });
    c.fill(path);
    c.stroke(path);
  };
  const ellipse = (rx: number, ry: number) => {
    const path = new Path2D();
    path.ellipse(0, 0, rx, ry, 0, 0, 2 * Math.PI);
    return path;
  };
  if (k === "A" || k === "B") {
    c.translate(k === "A" ? -12 : -13.2, k === "A" ? -12 : -12.6);
    c.scale(0.6, 0.6);
    if (k === "A") shape(new Path2D(HEART));
    else shape(new Path2D(STAR), "#141a5c", "#ffe6a8");
  } else if (k === "C") {
    shape(ellipse(11, 11));
    shape(ellipse(7, 7), "#f3d3a4");
  } else {
    shape(ellipse(9.6, 10.8));
    c.lineWidth = 0.6;
    c.stroke(ellipse(7.5, 8.7));
  }
  c.restore();
}

// Every head into its cell; returns how many show a photo.
function paintAtlas(atlas: THREE.CanvasTexture, k: ArtTheme, photos: ({ image: HTMLImageElement; ok: boolean } | undefined)[]) {
  const canvas = atlas.image as HTMLCanvasElement;
  const c = canvas.getContext("2d")!;
  c.clearRect(0, 0, canvas.width, canvas.height);
  photos.forEach((entry, cell) => drawHead(c, k, cell, entry?.ok ? entry.image : null));
  atlas.needsUpdate = true;
  return photos.filter((entry) => entry?.ok).length;
}

// The View's camera: orthographic and looking down at the boards' tilt; its frustum is set each frame (manual).
function useMapCamera() {
  const set = useThree((state) => state.set);
  const get = useThree((state) => state.get);
  const camera = useMemo(() => {
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
    cam.position.set(0, 20 * SIN, 20 * COS);
    cam.rotation.x = -ELEVATION;
    Object.assign(cam, { manual: true });
    return cam;
  }, []);
  useLayoutEffect(() => {
    const old = get().camera;
    set({ camera });
    return () => set({ camera: old });
  }, [camera, get, set]);
  return camera;
}

type Props = { k: ArtTheme; pins: Pin[]; selected: string | null; steps: number; box: RefObject<HTMLDivElement | null>; onPick: (id: string) => void };
export default function LiveMap(props: Props) {
  return (
    <View data-view="" style={{ position: "absolute", inset: 0 }}>
      <Slab {...props} />
    </View>
  );
}

function Slab({ k, pins: all, selected, steps, box, onPick }: Props) {
  const pins = all.slice(0, MAX);
  const ink = FRAME[k][1];
  const camera = useMapCamera();
  const invalidate = useThree((state) => state.invalidate);
  const slab = useRef<THREE.Group>(null);
  const stems = useRef<THREE.InstancedMesh>(null);
  const feet = useRef<THREE.InstancedMesh>(null);
  const headMesh = useRef<THREE.Mesh>(null);
  const painted = useRef<string[]>([]); // pin ids in the heads' paint order of the last frame
  const cells = useRef<number[]>([]); // and their atlas cells
  const version = useRef(0); // any change to the rendered map: a pending tap no longer counts
  const pick = useRef(onPick);
  useLayoutEffect(() => {
    pick.current = onPick;
  });
  const layout = pins.map((p) => `${p.id}:${p.x}:${p.y}`).join();
  const route = routeOf(pins.map(drawing), selected);

  // Textures (face, heads atlas) and geometries this scene owns, released on unmount and theme change (a new key).
  const face = useMemo(() => {
    const texture = new THREE.CanvasTexture(Object.assign(document.createElement("canvas"), { width: 480 * FACE_PX, height: 560 * FACE_PX }));
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }, []);
  const atlas = useMemo(() => {
    const texture = new THREE.CanvasTexture(Object.assign(document.createElement("canvas"), { width: COLS * 40 * CELL, height: ROWS * 50 * CELL }));
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }, []);
  const heads = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX * 12), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(MAX * 8), 2));
    geometry.setIndex(Array.from({ length: MAX }, (_, n) => [0, 1, 2, 0, 2, 3].map((v) => n * 4 + v)).flat());
    return geometry;
  }, []);
  const edges = useMemo(
    () =>
      ART[k].edges.map((markup) => {
        const { paths } = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`);
        return { geometry: new THREE.ShapeGeometry(paths.flatMap((p) => p.toShapes())), color: paths[0].color };
      }),
    [k],
  );
  useEffect(
    () => () => {
      for (const x of [face, atlas, heads, ...edges.map((e) => e.geometry)]) x.dispose();
    },
    [face, atlas, heads, edges],
  );

  // The face with the open place's route, drawn from the approved markup. A later route replaces an earlier one.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    const image = new Image();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 560" width="${480 * FACE_PX}" height="${560 * FACE_PX}">${faceWith(k, route)}</svg>`;
    image.onload = () => {
        if (!current) return;
        const canvas = face.image as HTMLCanvasElement;
        const c = canvas.getContext("2d")!;
        c.clearRect(0, 0, canvas.width, canvas.height);
        c.drawImage(image, 0, 0, canvas.width, canvas.height);
        face.needsUpdate = true;
        setReady(true);
        invalidate();
      }; // an image that fails to load leaves the 2D still (no data-drawn)
    // A blob URL (the CSP allows blob: images), released once the image has loaded or the route has changed.
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    image.addEventListener("load", () => URL.revokeObjectURL(url));
    image.addEventListener("error", () => URL.revokeObjectURL(url));
    image.src = url;
    return () => {
      current = false;
      URL.revokeObjectURL(url);
    };
  }, [k, route, face, invalidate]);

  // The card's thumbs, loaded CORS-clean so they can be drawn into the atlas; a missing or failed one keeps the emblem.
  // shortcut: a separate CORS request beside the card's <img> (both use the same signed thumb URL); share one decode once
  // storage CORS is confirmed and the card can request with crossorigin too.
  const images = useRef(new Map<string, { image: HTMLImageElement; ok: boolean }>());
  const [loads, setLoads] = useState(0);
  const thumbs = pins.flatMap((p) => p.thumb ?? []).join("\n");
  useEffect(() => {
    const wanted = new Set(thumbs ? thumbs.split("\n") : []);
    for (const [url, entry] of images.current) {
      if (wanted.has(url)) continue;
      entry.image.src = ""; // stops a download in flight; a late load is ignored (identity check)
      images.current.delete(url);
    }
    for (const url of wanted) {
      if (images.current.has(url)) continue;
      const image = new Image();
      image.crossOrigin = "anonymous";
      const entry = { image, ok: false };
      images.current.set(url, entry);
      image.onload = () => {
        if (images.current.get(url) !== entry) return;
        entry.ok = true;
        setLoads((n) => n + 1);
      };
      image.src = url;
    }
  }, [thumbs]);
  useEffect(() => {
    const all = images.current;
    return () => {
      for (const entry of all.values()) entry.image.src = ""; // stops downloads in flight
      all.clear();
    };
  }, []);
  const framed = useRef<boolean[]>([]); // per atlas cell: the head has a photo frame
  useLayoutEffect(() => {
    const entries = pins.map((p) => (p.thumb ? images.current.get(p.thumb) : undefined));
    framed.current = entries.map((entry) => !!entry?.ok);
    const photos = paintAtlas(atlas, k, entries);
    if (headMesh.current) headMesh.current.userData.photos = photos;
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pins` is read through `layout` and `thumbs`
  }, [layout, thumbs, loads, k, atlas, invalidate, ready]);

  // Turns: the latest wins, eased from wherever the slab is.
  const yaw = useRef<Tween>({ from: 0, to: -steps * (Math.PI / 4), start: 0, ms: 0 });
  useEffect(() => {
    yaw.current = tween(valueOf(yaw.current, performance.now()), -steps * (Math.PI / 4), TURN_S);
    version.current++;
    invalidate();
  }, [steps, invalidate]);
  useEffect(() => {
    version.current++;
  }, [layout]);

  // A clean tap lifts its pin, then opens the sheet; the open place stays lifted. A withdrawn pin
  // cancels its lift; an unmount mid-lift (a downgrade, a theme switch) opens the sheet without it.
  const [lifting, setLifting] = useState<string | null>(null);
  const timer = useRef<{ id: string; handle: ReturnType<typeof setTimeout> } | null>(null);
  const lifts = useRef(new Map<string, Tween>());
  useEffect(() => {
    const now = performance.now();
    for (const id of lifts.current.keys()) if (!pins.some((p) => p.id === id)) lifts.current.delete(id);
    for (const p of pins) {
      const target = p.id === selected || p.id === lifting ? 1 : 0;
      const tw = lifts.current.get(p.id);
      if (!tw) lifts.current.set(p.id, { from: target, to: target, start: 0, ms: 0 });
      else if (tw.to !== target) lifts.current.set(p.id, tween(valueOf(tw, now), target, LIFT_S));
    }
    if (timer.current && !pins.some((p) => p.id === timer.current!.id)) {
      clearTimeout(timer.current.handle);
      timer.current = null;
      setLifting(null); // a withdrawn place cancels its lift
    }
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pins` is read through `layout`
  }, [layout, selected, lifting, invalidate]);
  useEffect(
    () => () => {
      if (!timer.current) return;
      clearTimeout(timer.current.handle);
      pick.current(timer.current.id);
    },
    [],
  );

  // The pin under a point: its head's rectangle on screen, topmost first; only while the live map is what shows.
  const hit = useRef((x: number, y: number): string | null => {
    const el = box.current;
    if (!el || !("drawn" in el.dataset) || document.documentElement.dataset.scene !== "live") return null;
    const r = el.getBoundingClientRect();
    const position = heads.getAttribute("position");
    const v = new THREE.Vector3();
    const screen = (n: number) => {
      v.fromBufferAttribute(position, n).project(camera);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    };
    for (let j = painted.current.length - 1; j >= 0; j--) {
      // The quad spans head units x -20..20 and y 20 (corner 0) to -30 (corner 2); the head is the drawn part of it.
      const [[x0, y0], [x2, y2]] = [screen(j * 4), screen(j * 4 + 2)];
      const [left, right, top, bottom] = framed.current[cells.current[j]] ? [-16, 16, -27, 16] : [-12, 12, -12, 12];
      const sx = (u: number) => x0 + ((u + 20) / 40) * (x2 - x0);
      const sy = (u: number) => y0 + ((20 - u) / 50) * (y2 - y0);
      if (x >= sx(left) && x <= sx(right) && y >= sy(top) && y <= sy(bottom)) return painted.current[j];
    }
    return null;
  });
  useEffect(() => {
    let tap: { pointer: number; x: number; y: number; pin: string; version: number } | null = null;
    const moved = (e: PointerEvent) => Math.hypot(e.clientX - tap!.x, e.clientY - tap!.y) > SLOP;
    // The box and canvas take no pointer events, so a tap on the map lands on one of the box's ancestors; one on a
    // dialog, its backdrop or the menu drawn above the map does not.
    const under = (e: PointerEvent) => e.target instanceof Node && !!box.current && e.target.contains(box.current);
    const down = (e: PointerEvent) => {
      if (tap && !e.isPrimary) return void (tap = null); // a second contact anywhere
      tap = null; // a new primary contact: the last one's release was missed (outside the window, or lost)
      const pin = e.isPrimary && e.button === 0 && under(e) ? hit.current(e.clientX, e.clientY) : null;
      if (pin) tap = { pointer: e.pointerId, x: e.clientX, y: e.clientY, pin, version: version.current };
    };
    const move = (e: PointerEvent) => {
      if (tap && e.pointerId === tap.pointer && moved(e)) tap = null;
    };
    const up = (e: PointerEvent) => {
      if (!tap || e.pointerId !== tap.pointer) return;
      const done = !moved(e) && under(e) && tap.version === version.current && hit.current(e.clientX, e.clientY) === tap.pin ? tap.pin : null;
      tap = null;
      if (!done) return;
      if (timer.current) clearTimeout(timer.current.handle);
      timer.current = null;
      setLifting(done);
      const handle = setTimeout(() => {
        timer.current = null;
        setLifting(null);
        pick.current(done);
      }, LIFT_S * 1000);
      timer.current = { id: done, handle };
    };
    const cancel = () => (tap = null);
    const options = { capture: true, passive: true };
    const on: [string, (e: PointerEvent) => void][] = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", cancel]];
    for (const [name, fn] of on) document.addEventListener(name, fn as EventListener, options);
    return () => {
      for (const [name, fn] of on) document.removeEventListener(name, fn as EventListener, options);
    };
  }, [box]);

  const flat = useMemo(() => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), []);
  const scratch = useMemo(() => ({ m: new THREE.Matrix4(), at: new THREE.Vector3(), size: new THREE.Vector3(), upright: new THREE.Quaternion() }), []);
  useFrame((state) => {
    if (!slab.current || !stems.current || !feet.current) return;
    const now = performance.now();
    const turn = valueOf(yaw.current, now);
    slab.current.rotation.y = turn;
    const scale = headScale(pins.length);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    let moving = progress(yaw.current, now) < 1;
    const { m, at, size, upright } = scratch;
    const markers = new Map(slab.current.children.filter((g) => g.userData.pin).map((g) => [g.userData.pin as string, g.children[0]]));
    // Feet, stems and the head markers in slab space; the heads' corners in world space, painted back to front.
    const order: { id: string; cell: number; depth: number; x: number; y: number; z: number; top: boolean }[] = [];
    pins.forEach((p, n) => {
      const tw = lifts.current.get(p.id) ?? { from: 0, to: 0, start: 0, ms: 0 };
      moving ||= progress(tw, now) < 1;
      const lift = valueOf(tw, now);
      const [x, z] = local(p);
      const height = (STEM + (LIFTED - STEM) * lift) * scale;
      const width = (0.025 + 0.015 * lift) * scale;
      stems.current!.setMatrixAt(n, m.compose(at.set(x, height / 2, z), upright, size.set(width, height, width)));
      const foot = 0.07 + 0.03 * lift;
      feet.current!.setMatrixAt(n, m.compose(at.set(x, 0.004, z), flat, size.set(foot, foot, 1)));
      const center = height + 0.05 * scale;
      const marker = markers.get(p.id);
      if (marker) marker.position.y = center;
      const [wx, wz] = [x * c + z * s, -x * s + z * c];
      order.push({ id: p.id, cell: n, depth: wz * COS + center * SIN, x: wx, y: center, z: wz, top: p.id === selected || p.id === lifting });
    });
    stems.current.count = feet.current.count = pins.length;
    stems.current.instanceMatrix.needsUpdate = feet.current.instanceMatrix.needsUpdate = true;
    order.sort((a, b) => Number(a.top) - Number(b.top) || a.depth - b.depth);
    painted.current = order.map((o) => o.id);
    cells.current = order.map((o) => o.cell);
    const position = heads.getAttribute("position") as THREE.BufferAttribute;
    const uv = heads.getAttribute("uv") as THREE.BufferAttribute;
    const [hw, hh] = [0.2 * scale, 0.25 * scale];
    order.forEach((o, j) => {
      const [col, row] = [o.cell % COLS, Math.floor(o.cell / COLS)];
      // Facing the camera: right is x, up is the camera's up (0, cos, -sin).
      for (const [v, dx, dy] of [[0, -1, -1], [1, 1, -1], [2, 1, 1], [3, -1, 1]]) {
        position.setXYZ(j * 4 + v, o.x + dx * hw, o.y + dy * hh * COS, o.z - dy * hh * SIN);
        uv.setXY(j * 4 + v, (col + (dx + 1) / 2) / COLS, 1 - (row + (1 - dy) / 2) / ROWS);
      }
    });
    position.needsUpdate = uv.needsUpdate = true;
    heads.setDrawRange(0, order.length * 6);
    // Fit: the whole slab (its corners at this turn) and every head at full lift, centred, in the View's own size.
    let [half, low, high] = [0, Infinity, -Infinity];
    const add = (x: number, y: number, z: number, w = 0, h = 0) => {
      const [sx, sy] = [x * c + z * s, y * COS - (-x * s + z * c) * SIN];
      half = Math.max(half, Math.abs(sx) + w);
      [low, high] = [Math.min(low, sy - h), Math.max(high, sy + h)];
    };
    for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]]) for (const y of [0, -4 * LAYER]) add(x, y, z);
    for (const p of pins) add(local(p)[0], (LIFTED + 0.05) * scale, local(p)[1], hw, hh);
    const { width, height } = state.size;
    const fit = Math.min(width / (2 * half), height / (high - low)) / 1.03;
    const middle = (low + high) / 2;
    Object.assign(camera, { left: -width / 2 / fit, right: width / 2 / fit, top: middle + height / 2 / fit, bottom: middle - height / 2 / fit });
    camera.updateProjectionMatrix();
    if (moving) state.invalidate();
  });

  if (!ready) return null;
  return (
    <>
      <Drawn box={box} />
      <group ref={slab} name="slab">
        {edges.map((e, i) => (
          <mesh key={i} geometry={e.geometry} position={[-W / 2, -(4 - i) * LAYER, -D / 2]} rotation={[Math.PI / 2, 0, 0]} scale={0.01}>
            <meshBasicMaterial color={e.color} side={THREE.DoubleSide} />
          </mesh>
        ))}
        <mesh name="face" rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[W, D]} />
          <meshBasicMaterial map={face} transparent />
        </mesh>
        <instancedMesh ref={feet} args={[undefined, undefined, MAX]} frustumCulled={false} renderOrder={1}>
          <circleGeometry args={[1, 24]} />
          <meshBasicMaterial color={ink} transparent opacity={0.5} depthWrite={false} />
        </instancedMesh>
        <instancedMesh ref={stems} args={[undefined, undefined, MAX]} frustumCulled={false}>
          <boxGeometry />
          <meshBasicMaterial color={ink} />
        </instancedMesh>
        {pins.map((p) => (
          <group key={p.id} userData={{ pin: p.id }} position={[local(p)[0], 0, local(p)[1]]}>
            <object3D name={`head-${p.id}`} />
          </group>
        ))}
      </group>
      <mesh ref={headMesh} name="heads" geometry={heads} frustumCulled={false} renderOrder={2}>
        <meshBasicMaterial map={atlas} transparent depthTest={false} depthWrite={false} />
      </mesh>
    </>
  );
}
