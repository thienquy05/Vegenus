/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";
import * as THREE from "three";
import { cdp, page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { GuestApp } from "./guest-app";

// T4.5 step 4b (MAP.md, CHECKS "Carried to build" 2-7, 3D approach §4.2 "G4 Together"): the live Together map in Page
// mode, a tilted slab with standing pins in the shared canvas. Turning is two DOM buttons; a clean tap on a pin is a
// shortcut to the same sheet as its card; the 2D map shows whenever the scene is not live. Software WebGL here, so the
// probe's performance-caveat check is relaxed. Placeholder data only.
const SUMMARY: GuestSummary = {
  theme: "b_cosmic", default_lang: "en", sections: ["home", "together"], names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC",
  languages_ready: ["en", "vi"], copy: {}, home: null,
};
// The canonical layout's first twelve anchors and the rest (MAP.md, layout v1), in basis points of the drawing.
const ANCHORS = [
  [2200, 3850], [7800, 3850], [2200, 6150], [7800, 6150], [3800, 3850], [6200, 3850], [3800, 6150], [6200, 6150],
  [3000, 5000], [4600, 5000], [5400, 5000], [7000, 5000], [2350, 2650], [3000, 2700], [3800, 2580], [4600, 2700], [5400, 2580],
  [6200, 2700], [7000, 2590], [7800, 2700], [3000, 3850], [4560, 3790], [5400, 3850], [7000, 3850], [2200, 5000], [3800, 5000],
  [6230, 5090], [7800, 5000], [2980, 6260], [4600, 6150], [5400, 6150], [7000, 6150], [2200, 7300], [3000, 7300], [3800, 7300],
  [4600, 7420], [5400, 7300], [6200, 7400], [7000, 7300], [7800, 7300],
];
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const photoId = (n: number) => `00000000-0000-0000-0000-${String(1000 + n).padStart(12, "0")}`;
const place = (n: number, more: object = {}) => ({
  id: id(n), kind: "milestone", lang: "en", title: `[PLACE_${n}]`, body: `[NOTE_${n}]`, lang_alt: null, title_alt: null, body_alt: null,
  event_date: "2024-06-01", date_precision: "month", sort_order: n, media: [], map: { x: ANCHORS[(n - 1) % 40][0], y: ANCHORS[(n - 1) % 40][1] }, ...more,
});
const withPhoto = (n: number) =>
  place(n, { media: [{ id: photoId(n), kind: "photo", alt: null, alt_alt: null, lang: "en", lang_alt: null, width: 4, height: 3 }] });

let root: Root | null = null;
let host: HTMLElement;
let sent: { url: string; body: Record<string, unknown> }[] = [];
function mount(rows: object[], prefs: object = {}, urls: Record<string, string> = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      if (url === "/api/guest/place") return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
      const answer = url === "/api/guest/list" ? { items: rows } : url === "/api/guest/media" ? { urls: Object.fromEntries(body.ids.flatMap((m: string) => (urls[m] ? [[m, urls[m]]] : []))) } : {};
      return new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, motion: "full", ...prefs }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: "together" }));
}
afterEach(async () => {
  await page.viewport(414, 896);
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
});
const live = () => document.documentElement.dataset.scene === "live";
const box = () => host.querySelector<HTMLElement>("main [data-map]")!;
const still = () => box().querySelector("svg")!;
const shown = (el: Element) => getComputedStyle(el).visibility === "visible";
const turn = (side: "left" | "right") => host.querySelector<HTMLButtonElement>(`button[aria-label="Turn map ${side}"]`);
const sheet = () => host.querySelector<HTMLDialogElement>("dialog[open]");
const card = (n: number) => host.querySelector<HTMLButtonElement>(`[data-place="${id(n)}"]`);

type Drawn = { scene: THREE.Object3D; calls: number; triangles: number; renderer: THREE.WebGLRenderer; camera: THREE.Camera };
let drawn: Drawn[] = [];
function watchRenders() {
  drawn = [];
  vi.spyOn(THREE.Object3D.prototype, "onAfterRender").mockImplementation(function (this: THREE.Object3D, renderer: THREE.WebGLRenderer, _: unknown, camera: THREE.Camera) {
    if ((this as THREE.Scene).isScene) drawn.push({ scene: this, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, renderer, camera });
  });
}
const mapScene = () => drawn.findLast((x) => x.calls > 0 && x.scene.getObjectByProperty("name", "slab"))!;
const slab = () => mapScene().scene.getObjectByProperty("name", "slab")!;
const pinsIn = () => {
  const found: THREE.Object3D[] = [];
  slab().traverse((o) => o.userData.pin && found.push(o));
  return found;
};
// Where a pin's head is on screen, in viewport CSS pixels: its world position through the View's camera into the box.
function headOnScreen(pin: string) {
  const { scene, camera } = mapScene();
  scene.updateMatrixWorld(true);
  const head = scene.getObjectByProperty("name", `head-${pin}`)!;
  const v = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld).project(camera);
  const r = box().getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}
const settle = () => new Promise((r) => setTimeout(r, 900)); // a turn is 0.7 s
// How far the slab's solid parts reach in the View, in clip space: above 1 is cut off at the box's edge.
const reach = ({ scene, camera }: Drawn) => {
  let most = 0;
  const v = new THREE.Vector3();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute("position");
    const instanced = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null;
    const m = new THREE.Matrix4();
    for (let k = 0; k < (instanced?.count ?? 1); k++) {
      if (instanced) instanced.getMatrixAt(k, m);
      for (let n = 0; n < position.count; n++) {
        v.fromBufferAttribute(position, n);
        if (instanced) v.applyMatrix4(m);
        v.applyMatrix4(o.matrixWorld).project(camera);
        most = Math.max(most, Math.abs(v.x), Math.abs(v.y));
      }
    }
  });
  return most;
};
const mouse = async (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) =>
  cdp().send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });

const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"] as const;
describe.each(THEMES)("%s", (theme) => {
  test("Page: the map draws in its box, the 2D map hides only while it is live; tests 12 and 13", async () => {
    watchRenders();
    const errors = vi.spyOn(console, "error");
    onTestFinished(() => expect(errors.mock.calls.flat().join(" ")).not.toContain("THREE.WebGLProgram"));
    mount([place(1), place(2), place(3)], { theme });
    await expect.poll(live, { timeout: 5000 }).toBe(true);
    await expect.poll(() => box()?.querySelector("[data-view]")).toBeTruthy();
    await expect.poll(() => shown(still()), { timeout: 5000 }).toBe(false);
    // Not a blank box: the face is drawn with its texture loaded, and the three pins stand on it.
    const face = mapScene().scene.getObjectByProperty("name", "face") as THREE.Mesh;
    expect(((face.material as THREE.MeshBasicMaterial).map?.image as HTMLImageElement | undefined)?.width).toBeGreaterThan(0);
    expect(pinsIn()).toHaveLength(3);
    expect(box().getAttribute("aria-hidden")).toBe("true");
    box().scrollIntoView({ block: "center" });
    await new Promise((r) => requestAnimationFrame(r));
    const r = box().getBoundingClientRect();
    const canvas = host.querySelector("canvas")!;
    expect(getComputedStyle(canvas).pointerEvents).toBe("none");
    expect(getComputedStyle(box()).touchAction).toBe("pan-y pinch-zoom");
    const layer = canvas.closest<HTMLElement>("[aria-hidden='true']")!;
    layer.style.pointerEvents = canvas.style.pointerEvents = "auto"; // hit testing skips pointer-events: none
    try {
      for (const [fx, fy] of [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]]) {
        const stack = document.elementsFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        const at = stack.indexOf(canvas);
        expect(at, `canvas at (${fx}, ${fy})`).toBeGreaterThanOrEqual(0);
        for (const el of stack.slice(0, at)) {
          const style = getComputedStyle(el);
          expect(style.backgroundImage, el.className).toBe("none");
          expect(style.backgroundColor, el.className).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
        }
      }
    } finally {
      layer.style.pointerEvents = canvas.style.pointerEvents = "";
    }
  });

  // Test 11 with the heaviest G4: 40 pins, each with its photo.
  test("test 11: forty photo pins stay within the draw-call, triangle and texture budgets", async () => {
    const png = Object.assign(document.createElement("canvas"), { width: 64, height: 48 }).toDataURL("image/png");
    const rows = Array.from({ length: 40 }, (_, i) => withPhoto(i + 1));
    watchRenders();
    mount(rows, { theme }, Object.fromEntries(rows.map((_, i) => [photoId(i + 1), png])));
    await expect.poll(live, { timeout: 5000 }).toBe(true);
    await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(40);
    await expect.poll(() => mapScene().scene.getObjectByProperty("name", "heads")?.userData.photos, { timeout: 5000 }).toBe(40); // every head shows its photo
    drawn = [];
    dispatchEvent(new Event("resize")); // wakes the stage: one more frame, with every photo head in it
    await expect.poll(() => drawn.length).toBeGreaterThan(0);
    const busiest = drawn.reduce((m, x) => (x.calls > m.calls ? x : m));
    expect(busiest.calls).toBeLessThanOrEqual(50);
    expect(Math.max(...drawn.map((x) => x.triangles))).toBeLessThanOrEqual(100_000);
    const textures = new Set<THREE.Texture>();
    mapScene().scene.traverse((o) => {
      const map = ((o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined)?.map;
      if (map) textures.add(map);
    });
    let bytes = 0;
    for (const t of textures) {
      const image = t.image as { width: number; height: number };
      bytes += image.width * image.height * 4 * (t.generateMipmaps ? 4 / 3 : 1);
    }
    expect(bytes).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(sent.filter((c) => c.url === "/api/guest/media").map((c) => c.body.variant)).not.toContain("display"); // thumbs only
  });
});

test("the pins stand at their stored anchors in the slab; turns keep them; the buttons announce the angle and keep focus", { timeout: 30_000 }, async () => {
  watchRenders();
  mount([place(1), place(2, { map: null }), place(3)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(2);
  const local = () => pinsIn().map((p) => [p.userData.pin, Math.round(p.position.x * 1000) / 1000, Math.round(p.position.z * 1000) / 1000]);
  // Drawing basis points to slab units: 4.8 × 5.6 about the drawing's centre (240, 280).
  const expected = [[id(1), 2200, 3850], [id(3), 2200, 6150]].map(([pin, x, y]) => [pin, Math.round(((Number(x) / 10000) * 4.8 - 2.4) * 1000) / 1000, Math.round(((Number(y) / 10000) * 5.6 - 2.8) * 1000) / 1000]);
  expect(local()).toEqual(expected);
  await expect.poll(() => turn("right")).toBeTruthy();
  await userEvent.click(turn("right")!);
  expect(document.activeElement).toBe(turn("right"));
  await expect.poll(() => host.querySelector("#map-angle")?.textContent).toBe("Map turned to 45°");
  await settle();
  expect(Math.abs(slab().rotation.y)).toBeCloseTo(Math.PI / 4, 3);
  expect(local()).toEqual(expected);
  await userEvent.click(turn("left")!);
  await userEvent.click(turn("left")!);
  await expect.poll(() => host.querySelector("#map-angle")?.textContent).toBe("Map turned to 315°");
  await settle();
  expect(Math.abs(slab().rotation.y)).toBeCloseTo(Math.PI / 4, 3);
  expect(local()).toEqual(expected);
});

test("Static has no turn buttons and no canvas; the 2D map shows", async () => {
  mount([place(1)], { mode: "static" });
  await expect.poll(() => box()).toBeTruthy();
  await new Promise((r) => setTimeout(r, 400));
  expect(turn("left")).toBeNull();
  expect(host.querySelector("canvas")).toBeNull();
  expect(shown(still())).toBe(true);
});

test("nothing solid of the map is cut off at any of the eight turns on the three sizes", { timeout: 90_000 }, async () => {
  // Four turns per mount, right then left, cover the eight angles: fewer animated frames than one window of the stage's
  // frame monitor, which on a slow software renderer (CI) would otherwise step the page down to Static mid-test.
  for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]])
    for (const side of ["right", "left"] as const) {
      await page.viewport(width, height);
      watchRenders();
      mount(Array.from({ length: 40 }, (_, i) => place(i + 1)));
      await expect.poll(live, { timeout: 5000 }).toBe(true);
      await expect.poll(() => turn(side), { timeout: 5000 }).toBeTruthy();
      await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(40);
      for (let n = 0; n <= 4; n++) {
        const angle = ((((side === "right" ? n : -n) * 45) % 360) + 360) % 360;
        expect(live(), `${width}×${height} at ${angle}°: still live`).toBe(true);
        const most = reach(mapScene());
        expect(most, `${width}×${height} at ${angle}°`).toBeGreaterThan(0.5);
        expect(most, `${width}×${height} at ${angle}°`).toBeLessThanOrEqual(1);
        if (n === 4) break;
        await userEvent.click(turn(side)!);
        await settle();
      }
      root!.unmount();
      host.remove();
      delete document.documentElement.dataset.scene;
      vi.restoreAllMocks();
    }
  root = null;
  host = document.createElement("div");
});

test("test 12: a clean tap on a pin lifts it, then opens its place's sheet; Escape returns focus to its card", async () => {
  watchRenders();
  mount([place(1), place(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(2);
  box().scrollIntoView({ block: "center" });
  await settle();
  const at = headOnScreen(id(2));
  await mouse("mousePressed", at.x, at.y);
  await mouse("mouseReleased", at.x, at.y);
  expect(sheet()).toBeNull(); // the lift comes first
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent, { timeout: 2000 }).toBe("[PLACE_2]");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(card(2));
});

test("test 12: a drag, a second contact or a turn between down and up never opens a sheet", async () => {
  watchRenders();
  mount([place(1), place(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(2);
  box().scrollIntoView({ block: "center" });
  await settle();
  const at = headOnScreen(id(1));
  // Moved past 8 px and back: the release is on the pin, but it was a drag.
  await mouse("mousePressed", at.x, at.y);
  await mouse("mouseMoved", at.x, at.y + 20);
  await mouse("mouseMoved", at.x, at.y);
  await mouse("mouseReleased", at.x, at.y);
  // Released 12 px away with no move event in between.
  await mouse("mousePressed", at.x, at.y);
  await mouse("mouseReleased", at.x + 12, at.y);
  // A second finger anywhere, even outside the map.
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y, id: 1 }] });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y, id: 1 }, { x: 5, y: 5, id: 2 }] });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // The map turned between down and up (the turn button by keyboard, so the pointer stays down).
  await mouse("mousePressed", at.x, at.y);
  turn("right")!.focus();
  await userEvent.keyboard("{Enter}");
  await mouse("mouseReleased", at.x, at.y);
  await new Promise((r) => setTimeout(r, 900));
  expect(sheet()).toBeNull();
});

test("a canvas tap on a place the search hides clears the search; closing returns focus to its card", async () => {
  watchRenders();
  mount([place(1), place(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(2);
  await userEvent.type(host.querySelector<HTMLInputElement>('input[type="search"]')!, "PLACE_1");
  expect(card(2)).toBeNull();
  expect(pinsIn()).toHaveLength(2); // the map keeps every loaded place
  box().scrollIntoView({ block: "center" });
  await settle();
  const at = headOnScreen(id(2));
  await mouse("mousePressed", at.x, at.y);
  await mouse("mouseReleased", at.x, at.y);
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent, { timeout: 2000 }).toBe("[PLACE_2]");
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe("");
  await userEvent.click([...sheet()!.querySelectorAll("button")].find((b) => b.textContent === "Close")!);
  await expect.poll(() => document.activeElement).toBe(card(2));
});

test("an open sheet keeps its place and focus through an automatic downgrade; the 2D map shows under it", async () => {
  mount([place(1), place(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await userEvent.click(await vi.waitFor(() => card(2)!));
  const next = [...sheet()!.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Next place")!;
  next.focus();
  host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext();
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 5000 }).toBe("static");
  expect(sheet()?.querySelector("h2")?.textContent).toBe("[PLACE_2]");
  expect(document.activeElement).toBe(next);
  expect(shown(still())).toBe(true);
  expect(turn("left")).toBeNull();
});

test("leaving G4 releases the map's textures and geometries", async () => {
  watchRenders();
  mount([place(1), place(2)]);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(2);
  const renderer = mapScene().renderer;
  expect(renderer.info.memory.textures).toBeGreaterThan(0);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav a")].find((x) => x.textContent?.includes("Home"))!);
  await expect.poll(() => box()).toBeNull();
  await expect.poll(() => renderer.info.memory.textures, { timeout: 3000 }).toBe(0);
});

// Review (T4.5 step 4): the tap rules on everything above the map, focus through a downgrade, and the lift's paths.
async function ready(rows: object[], prefs: object = {}) {
  watchRenders();
  mount(rows, prefs);
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => pinsIn().length, { timeout: 5000 }).toBe(rows.filter((r) => (r as { map: unknown }).map).length);
  box().scrollIntoView({ block: "center" });
  await settle();
}
const tapAt = async ({ x, y }: { x: number; y: number }) => {
  await mouse("mousePressed", x, y);
  await mouse("mouseReleased", x, y);
};

test("a tap on the open sheet above another pin's head changes nothing", async () => {
  await ready([place(1), place(2)]);
  const at = headOnScreen(id(2));
  await userEvent.click(card(1)!);
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("[PLACE_1]");
  await tapAt(at);
  await new Promise((r) => setTimeout(r, 900));
  expect(sheet()?.querySelector("h2")?.textContent).toBe("[PLACE_1]");
});

test("a tap on the face beside a head, inside its cell but off the emblem, opens nothing", async () => {
  await ready([place(1)]); // one pin: head scale 1, the emblem about 24 of the cell's 40 units wide
  const { scene, camera } = mapScene();
  scene.updateMatrixWorld(true);
  const head = new THREE.Vector3().setFromMatrixPosition(scene.getObjectByProperty("name", `head-${id(1)}`)!.matrixWorld);
  const side = head.clone().add(new THREE.Vector3(0.17, 0, 0)); // 17 head units right of the centre: in the cell, off the star (theme B)
  const r = box().getBoundingClientRect();
  const v = side.project(camera);
  await tapAt({ x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height });
  await new Promise((r) => setTimeout(r, 900));
  expect(sheet()).toBeNull();
});

test("focus on a turn button goes to the heading when the map drops to Static", async () => {
  await ready([place(1)]);
  turn("right")!.focus();
  const ext = host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
  ext.loseContext();
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 6000 }).toBe("static");
  expect(document.activeElement).toBe(host.querySelector("h1"));
});

test("a place withdrawn during its lift opens no sheet and leaves the search alone", async () => {
  const rows = [place(1), place(2)];
  await ready(rows);
  await userEvent.type(host.querySelector<HTMLInputElement>('input[type="search"]')!, "PLACE_1"); // pin 2 stays on the map
  await tapAt(headOnScreen(id(2)));
  rows.splice(1, 1); // the next read no longer has it, and its lookup says not_found
  dispatchEvent(new Event("online"));
  await expect.poll(() => card(2)).toBeNull();
  await new Promise((r) => setTimeout(r, 900));
  expect(sheet()).toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe("PLACE_1"); // a cancelled pick clears nothing
});

test("a touch whose release was lost never swallows the next tap", async () => {
  await ready([place(1), place(2)]);
  const at = headOnScreen(id(2));
  const target = host.querySelector("main")!;
  const send = (type: string, pointerId: number) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: at.x, clientY: at.y, pointerId, pointerType: "touch", isPrimary: true, button: 0 }));
  send("pointerdown", 11); // its pointerup never comes
  send("pointerdown", 12);
  send("pointerup", 12);
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent, { timeout: 2000 }).toBe("[PLACE_2]");
});

test("a re-read that moves another pin between down and up cancels the tap", async () => {
  const rows = [place(1), place(2)];
  await ready(rows);
  const at = headOnScreen(id(1));
  await mouse("mousePressed", at.x, at.y);
  rows[1] = place(2, { map: { x: 7000, y: 5000 } });
  dispatchEvent(new Event("online"));
  await expect.poll(() => pinsIn().find((p) => p.userData.pin === id(2))?.position.z).toBeCloseTo(0, 3);
  await mouse("mouseReleased", at.x, at.y);
  await new Promise((r) => setTimeout(r, 900));
  expect(sheet()).toBeNull();
});

test("a downgrade during the lift opens the sheet at once, without the lift", async () => {
  await ready([place(1), place(2)]);
  const canvas = host.querySelector("canvas")!;
  await tapAt(headOnScreen(id(2)));
  // Two losses while shown step the stage down at once (headless Chromium never restores a real loss in time).
  for (let n = 0; n < 2; n++) canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 300 }).toBe("static");
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent, { timeout: 150 }).toBe("[PLACE_2]"); // before the 360 ms lift
});

test("once settled the map asks for no frames", async () => {
  await ready([place(1), place(2)]);
  await userEvent.click(turn("right")!);
  await settle();
  drawn = [];
  await new Promise((r) => setTimeout(r, 600));
  expect(drawn).toHaveLength(0);
});

test("the face is drawn from a blob URL of the approved SVG, released once loaded", async () => {
  const made = vi.spyOn(URL, "createObjectURL");
  const freed = vi.spyOn(URL, "revokeObjectURL");
  await ready([place(1)]);
  const svg = made.mock.calls.map(([blob]) => blob).find((blob) => blob instanceof Blob && blob.type === "image/svg+xml");
  expect(svg).toBeTruthy();
  const url = made.mock.results[made.mock.calls.findIndex(([blob]) => blob === svg)].value;
  expect(freed).toHaveBeenCalledWith(url);
});

