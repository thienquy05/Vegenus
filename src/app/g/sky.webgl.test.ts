/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import type { BirthSky } from "@/lib/zodiac/sky";
import { GuestApp } from "./guest-app";
import type LiveSky from "./three/sky";

// T4.4: the sky at birth drawn by the real 3D layer (design 5 §5.2; tests 8, 9, 12 and 13 on the Zodiac View). Software
// WebGL, so the probe's performance-caveat check is relaxed, as in guest-scenes. Sample skies, not personal data.
const lons: [BirthSky["bodies"][number]["body"], number][] = [
  ["sun", 10], ["moon", 70], ["mercury", 352], ["venus", 40], ["mars", 100], ["jupiter", 200], ["saturn", 250.5], ["uranus", 45], ["neptune", 330],
];
const SKY_A: BirthSky = {
  approximate: false,
  moon: { phase: 1, illumination: 25, waxing: true, supermoon: false },
  bodies: lons.map(([body, lon]) => ({ body, lon, sign: Math.floor(lon / 30), above: body !== "mars" })),
  events: [{ kind: "solar_eclipse", type: "partial", days: -5 }], // named in the line, never drawn
};
const SKY_B: BirthSky = {
  approximate: true,
  moon: { phase: 5, illumination: 75, waxing: false, supermoon: false }, // gibbous: the ellipse adds to the half disc
  bodies: lons.map(([body, lon]) => ({ body, lon: (lon + 90) % 360, sign: Math.floor(((lon + 90) % 360) / 30), above: false })), // never dimmed without a time
  events: [],
};
const partner = (slot: number, birth_sky?: BirthSky) => ({
  slot, label: `[PARTNER_${slot === 1 ? "A" : "B"}]`, calc_version: 1, western_sign: 0, vn_year: 0,
  details: { moon_sign: 2, rising_sign: null, vn_month: null, vn_day: null, vn_hour: null, ...(birth_sky && { birth_sky }) },
});
const summary = (partners: ReturnType<typeof partner>[], theme = "a_dreamy"): GuestSummary => ({
  theme, default_lang: "en", sections: ["home", "zodiac"], names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC",
  languages_ready: ["en", "vi"], copy: {}, home: null, zodiac: { default_system: "western", partners },
});

let root: Root | null = null;
let host: HTMLElement;
function mount(partners: ReturnType<typeof partner>[], theme = "a_dreamy") {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ urls: {} }), { status: 200 })));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, motion: "full", mode: "page" }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: summary(partners, theme), section: "zodiac" }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
});
const live = () => document.documentElement.dataset.scene === "live";
const box = () => host.querySelector<HTMLElement>("#z2-sky [data-sky-box]");
// The scenes the shared renderer drew (three.js calls a scene's onAfterRender at the end of each render).
let scenes: THREE.Object3D[] = [];
function watchRenders() {
  scenes = [];
  vi.spyOn(THREE.Object3D.prototype, "onAfterRender").mockImplementation(function (this: THREE.Object3D) {
    if ((this as THREE.Scene).isScene && !scenes.includes(this)) scenes.push(this);
  });
}
const bodiesIn = (scene: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  scene.traverse((o) => o.userData.body && found.push(o as THREE.Mesh));
  return found;
};
const drawnBodies = () => scenes.map(bodiesIn).find((x) => x.length > 0) ?? [];
const skyScene = () => scenes.find((x) => bodiesIn(x).length > 0)!;
// Design 5 test 9 for the 3D Moon, as the camera sees it: the lit share of the Moon's projected disc, and whether the
// lit part sits on the Sun's side of the screen.
function moonSeen() {
  const scene = skyScene();
  let camera: THREE.PerspectiveCamera | undefined;
  scene.traverse((o) => (o as THREE.PerspectiveCamera).isPerspectiveCamera && (camera = o as THREE.PerspectiveCamera));
  scene.updateMatrixWorld(true);
  const screen = (o: THREE.Object3D, local = new THREE.Vector3()) => o.localToWorld(local.clone()).project(camera!);
  const meshes: THREE.Mesh[] = [];
  bodiesIn(scene).find((m) => m.userData.body === "moon")!.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  const area = (m: THREE.Mesh) => {
    const pos = m.geometry.getAttribute("position");
    const index = m.geometry.index;
    const corner = (i: number) => screen(m, new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(i) : i));
    let sum = 0;
    const centre = new THREE.Vector3();
    for (let i = 0; i < (index ? index.count : pos.count); i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
      const t = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      sum += t;
      centre.addScaledVector(a.add(b).add(c).divideScalar(3), t);
    }
    return { sum, centre: sum ? centre.divideScalar(sum) : centre };
  };
  const disc = meshes.find((m) => !m.userData.lit)!;
  const lit = meshes.filter((m) => m.userData.lit).map(area);
  const litSum = lit.reduce((n, x) => n + x.sum, 0);
  const moon = screen(disc);
  const sun = screen(bodiesIn(scene).find((m) => m.userData.body === "sun")!);
  const toSun = new THREE.Vector2(sun.x - moon.x, sun.y - moon.y).normalize();
  const toLit = lit.length ? new THREE.Vector2(lit[0].centre.x - moon.x, lit[0].centre.y - moon.y).normalize() : new THREE.Vector2();
  // Round on screen (it faces the camera, not the tilted ring), and the lit part in front of the dark disc.
  const box = new THREE.Box2();
  const pos = disc.geometry.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const v = screen(disc, new THREE.Vector3().fromBufferAttribute(pos, i));
    box.expandByPoint(new THREE.Vector2(v.x * camera!.aspect, v.y));
  }
  const size = box.getSize(new THREE.Vector2());
  const depth = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).distanceTo(camera!.getWorldPosition(new THREE.Vector3()));
  const inFront = meshes.filter((m) => m.userData.lit).every((m) => depth(m) < depth(disc));
  return { percent: (litSum / area(disc).sum) * 100, towardSun: toLit.dot(toSun), round: size.x / size.y, inFront };
}

test("test 8: the scene takes the stored sky only, which holds no date, time or place; no published sky draws no planets", async () => {
  expectTypeOf<keyof Parameters<typeof LiveSky>[0]["sky"]>().toEqualTypeOf<"approximate" | "moon" | "bodies" | "events">();
  watchRenders();
  mount([partner(1), partner(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await new Promise((r) => setTimeout(r, 400));
  expect(box()).toBeNull();
  expect(scenes.flatMap(bodiesIn)).toEqual([]);
});

test("test 9: each body sits at its stored longitude on the ring, the one below the horizon is dimmed, no horizon line, no Sun-Moon overlap", async () => {
  watchRenders();
  mount([partner(1, SKY_A), partner(2, SKY_B)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => drawnBodies().length, { timeout: 5000 }).toBe(9);
  const at = (name: string) => drawnBodies().find((m) => m.userData.body === name)!;
  for (const [body, lon] of lons) {
    const { x, y } = at(body).position; // in the ring's own plane
    expect(Math.abs((((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) - lon), body).toBeLessThanOrEqual(0.5);
    const { opacity } = at(body).material as THREE.Material;
    expect(opacity < 1, body).toBe(body === "mars");
  }
  const sun = at("sun"), moon = at("moon");
  const radius = (m: THREE.Mesh) => ((m.geometry as THREE.SphereGeometry).parameters.radius ?? 0) * m.scale.x;
  expect(sun.position.distanceTo(moon.position)).toBeGreaterThan(radius(sun) + radius(moon));
  // Nothing but the ring, its ticks, the light, the camera and the bodies (no horizon line or other marking).
  const kinds: string[] = [];
  skyScene().traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.body && !o.parent?.userData.body) kinds.push((o as THREE.Mesh).geometry.type);
    if ((o as THREE.LineSegments).isLineSegments || (o as THREE.Line).isLine) kinds.push("line");
  });
  expect(kinds.sort()).toEqual(["TorusGeometry", "line"]);
  // The Moon shows the stored phase from the camera, lit on the Sun's side (25 % here).
  expect(Math.abs(moonSeen().percent - 25)).toBeLessThanOrEqual(5);
  expect(moonSeen().towardSun).toBeGreaterThan(0.98);
  expect(Math.abs(moonSeen().round - 1)).toBeLessThanOrEqual(0.04);
  expect(moonSeen().inFront).toBe(true);
  // The stand-in hides once the View has drawn; switching partner draws the other sky, nothing dimmed without a time.
  await expect.poll(() => box()?.hasAttribute("data-drawn")).toBe(true);
  expect(getComputedStyle(box()!.querySelector("svg")!).visibility).toBe("hidden");
  scenes = [];
  await userEvent.click(host.querySelector<HTMLButtonElement>("#z2-sky-2")!);
  const sunAngle = () => {
    const p = drawnBodies().find((m) => m.userData.body === "sun")?.position;
    return p && Math.round(((Math.atan2(p.y, p.x) * 180) / Math.PI + 360) % 360);
  };
  await expect.poll(sunAngle, { timeout: 5000 }).toBe(100);
  expect(drawnBodies().every((m) => (m.material as THREE.Material).opacity === 1)).toBe(true);
  expect(Math.abs(moonSeen().percent - 75)).toBeLessThanOrEqual(5); // the gibbous Moon of the second sky
  expect(moonSeen().towardSun).toBeGreaterThan(0.98);
});

test("tests 12 and 13: the Zodiac View takes no touch or taps, and nothing opaque sits between it and the canvas; a full Moon is a full disc", async () => {
  watchRenders();
  mount([partner(1, { ...SKY_A, moon: { phase: 4, illumination: 100, waxing: false, supermoon: true } })]);
  await expect.poll(() => drawnBodies().length, { timeout: 5000 }).toBe(9);
  expect(Math.abs(moonSeen().percent - 100)).toBeLessThanOrEqual(5);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => box()?.querySelector("[data-view]")).toBeTruthy();
  box()!.scrollIntoView({ block: "center" }); // the sky closes the page: sample it on screen
  await new Promise((r) => requestAnimationFrame(r));
  const r = box()!.getBoundingClientRect();
  const canvas = host.querySelector("canvas")!;
  expect(getComputedStyle(canvas).pointerEvents).toBe("none");
  expect(getComputedStyle(box()!).touchAction).toBe("pan-y pinch-zoom");
  expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.tagName).not.toBe("CANVAS");
  const layer = canvas.closest<HTMLElement>("[aria-hidden='true']")!;
  layer.style.pointerEvents = canvas.style.pointerEvents = "auto"; // hit testing skips pointer-events: none
  try {
    for (const [fx, fy] of [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]]) {
      const stack = document.elementsFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      const i = stack.indexOf(canvas);
      expect(i, `canvas at (${fx}, ${fy})`).toBeGreaterThanOrEqual(0);
      for (const el of stack.slice(0, i)) {
        const style = getComputedStyle(el);
        expect(style.backgroundImage, el.className).toBe("none");
        expect(style.backgroundColor, el.className).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      }
    }
  } finally {
    layer.style.pointerEvents = canvas.style.pointerEvents = "";
  }
});

// Phase 4 budget run (3D approach §6.1, design 5 test 11): the Zodiac View with details, both partners' skies, in every
// theme. Every frame the renderer draws stays within the draw-call and triangle budgets, and the textures within 16 MB.
test.each(["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"])("test 11, %s: the Zodiac View with details stays within the draw-call and triangle budgets and uses no textures", async (theme) => {
  const frames: { calls: number; triangles: number }[] = [];
  watchRenders();
  const spy = vi.mocked(THREE.Object3D.prototype.onAfterRender);
  const counted = spy.getMockImplementation()!;
  spy.mockImplementation(function (this: THREE.Object3D, renderer: THREE.WebGLRenderer, ...rest: unknown[]) {
    if ((this as THREE.Scene).isScene) frames.push({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles });
    return (counted as (...a: unknown[]) => void).call(this, renderer, ...rest);
  } as never);
  mount([partner(1, SKY_A), partner(2, SKY_B)], theme);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => drawnBodies().length, { timeout: 5000 }).toBe(9);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#z2-sky-2")!); // the second sky: a gibbous Moon, the most lit geometry
  const sun = () => drawnBodies().find((m) => m.userData.body === "sun")?.position;
  await expect.poll(() => sun() && Math.round(((Math.atan2(sun()!.y, sun()!.x) * 180) / Math.PI + 360) % 360), { timeout: 5000 }).toBe(100);
  expect(frames.length).toBeGreaterThan(0);
  expect(Math.max(...frames.map((f) => f.calls))).toBeLessThanOrEqual(50);
  expect(Math.max(...frames.map((f) => f.triangles))).toBeLessThanOrEqual(100_000);
  // The sky is drawn from colours only, so its texture memory is 0 (budget 16 MB): any texture in any material slot,
  // on single or multi-material meshes, fails here and needs a real byte count against the budget.
  const textures: string[] = [];
  skyScene().traverse((o) => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat())
      for (const [slot, v] of Object.entries(m)) if (v instanceof THREE.Texture) textures.push(slot);
  });
  expect(textures).toEqual([]);
});
