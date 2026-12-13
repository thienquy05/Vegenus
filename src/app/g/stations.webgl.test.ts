/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { _roots } from "@react-three/fiber";
import * as THREE from "three";
import { GuestApp } from "./guest-app";
import { compose, posesOf, railFor, WORLDS } from "./three/worlds";

// T5.3 step 3 (design 5 §4.3.1, guest motion §8.1): the station interactions of the approved boards. Software WebGL
// (the probe's performance-caveat check relaxed); no motion of the world's own after an input (idle time 0), and the
// frame-rate rule off (it is tested in three/monitor.test.ts). Placeholder data only.
vi.mock("./three/monitor", async (original) => {
  const m = await original<typeof import("./three/monitor")>();
  return { ...m, IDLE_MS: 0, createSampler: () => ({ add() {}, clear() {} }) };
});

const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"] as const;
type Theme = (typeof THEMES)[number];
const ALL = ["home", "memories", "together", "guestbook", "zodiac"];
const partner = (slot: number, western_sign: number, vn_year: number | null) => ({ slot, label: `[PARTNER_${slot}]`, calc_version: 1, western_sign, vn_year, details: null });
const PAIR = [partner(1, 4, 38), partner(2, 9, 43)]; // Leo and Capricorn

// Together's places (placeholders): the first two have a pin on the map (basis points of the drawing), the third is list-only.
const place = (n: number, map: { x: number; y: number } | null) => ({
  id: `00000000-0000-0000-0000-00000000c0${String(n).padStart(2, "0")}`, kind: "place", lang: "en", title: `[PLACE_${n}]`, body: null, lang_alt: null, title_alt: null, body_alt: null,
  event_date: null, date_precision: null, sort_order: n, media: [], map,
});
const PLACES = [place(1, { x: 2000, y: 3000 }), place(2, { x: 7000, y: 6000 }), place(3, null)];
let places = PLACES;
// Memories (placeholders, newest first): the first, third, fourth and fifth have a photo; the second has none.
const photoRef = (id: string) => ({ id, kind: "photo", alt: null, alt_alt: null, lang: "en", lang_alt: null, width: 480, height: 360 });
const memory = (n: number, photo: boolean) => ({
  id: `00000000-0000-0000-0000-00000000a0${String(n).padStart(2, "0")}`, kind: "memory", lang: "en", title: `[MEMORY_${n}]`, body: null, lang_alt: null, title_alt: null, body_alt: null,
  event_date: null, date_precision: null, sort_order: n, media: photo ? [photoRef(`m${n}`)] : [],
});
let memories: ReturnType<typeof memory>[] = [];
let thumbs: Record<string, string> = {}; // signed thumb URLs by media id
const signed: string[][] = []; // the ids of each thumb signing request

let root: Root | null = null;
let host: HTMLElement;
function mount(theme: Theme, { section = "home", zodiac }: { section?: string; zodiac?: GuestSummary["zodiac"] } = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const section = url === "/api/guest/list" ? JSON.parse(String(init?.body ?? "{}")).section : null;
    const media = url === "/api/guest/media" ? JSON.parse(String(init?.body)) as { ids: string[]; variant: string } : null;
    if (media?.variant === "thumb") signed.push(media.ids);
    const answer = section ? { items: section === "together" ? places : section === "memories" ? memories : [] } : url === "/api/guest/wishes" ? { entries: [] } : url === "/api/guest/wish" ? { status: "sent" } : media ? { urls: Object.fromEntries(media.ids.flatMap((id) => (thumbs[id] && media.variant === "thumb" ? [[id, thumbs[id]]] : []))) } : {};
    return new Response(JSON.stringify(answer), { status: 200 });
  }));
  const summary: GuestSummary = {
    theme, default_lang: "en", sections: ALL, names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC", languages_ready: ["en", "vi"], copy: {}, home: null, zodiac,
  };
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, motion: "full", mode: "world" }));
  history.replaceState(null, "", `/g/${section}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary, section: section as never }));
}
beforeEach(async () => {
  await page.viewport(390, 844);
});
afterEach(() => {
  places = PLACES;
  memories = [];
  thumbs = {};
  signed.length = 0;
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
  history.replaceState(null, "", "/");
});

const live = () => document.documentElement.dataset.scene === "live";
const store = () => _roots.get(host.querySelector("canvas")!)!.store.getState();
const renderer = () => store().gl as THREE.WebGLRenderer;
const atRest = () =>
  expect
    .poll(() => { const a = renderer().info.render.frame; return new Promise((done) => setTimeout(() => done(renderer().info.render.frame === a), 400)); }, { timeout: 15000 })
    .toBe(true);
const world = () => host.querySelector<HTMLElement>("[data-world]");
const settled = (section: string) => world()?.dataset.at === section && !("flying" in (world()?.dataset ?? {}));
const dome = () => store().scene.getObjectByName("world")?.getObjectByName("dome");
async function choose(label: string) {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav a")].find((a) => a.textContent?.includes(label))!);
}

// Step 3a (design 5 §4.3.1, guest motion §8.1): on arrival at Zodiac the camera moves part way in; each lit sign has
// a 44 px target naming the partner and the sign; a tap turns that sign to the front and its approved render forms inside
// the dome (0.42 s), then the Zodiac sheet opens; closing it puts the sign back and returns focus to the target.
const picks = () => [...host.querySelectorAll<HTMLButtonElement>("[data-picks] button")];
const shownPick = (b: HTMLButtonElement) => b.checkVisibility() && b.style.visibility !== "hidden";
const sheetShown = () => !!host.querySelector("main")?.checkVisibility();
const art = () => dome()?.getObjectByName("art") as THREE.Sprite | undefined;
const onScreen = (p: THREE.Vector3) => {
  const q = p.clone().project(store().camera);
  return { x: ((q.x + 1) / 2) * innerWidth, y: ((1 - q.y) / 2) * innerHeight };
};
const signAt = (k: number) => dome()!.getObjectByName(`sign:${k}`)!.getWorldPosition(new THREE.Vector3());

describe.each(THEMES)("%s", (theme) => {
  test("at Zodiac each lit sign has a 44 px target naming the partner and the sign, beside its sign", async () => {
    mount(theme, { section: "zodiac", zodiac: { default_system: "western", partners: PAIR } });
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    await expect.poll(() => settled("zodiac"), { timeout: 15000 }).toBe(true);
    await atRest();
    expect(picks().map((b) => b.textContent)).toEqual(["[PARTNER_1] · Leo", "[PARTNER_2] · Capricorn"]);
    const shown = picks().filter(shownPick);
    expect(shown.length, "a sign target is shown").toBeGreaterThan(0);
    for (const b of shown) {
      const r = b.getBoundingClientRect();
      expect(Math.min(b.offsetWidth, b.offsetHeight), "the layout size (the rect carries a sub-pixel translate)").toBeGreaterThanOrEqual(44);
      const p = onScreen(signAt([4, 9][picks().indexOf(b)]));
      expect(Math.hypot(r.left + r.width / 2 - p.x, r.top + r.height / 2 - p.y), "beside its sign").toBeLessThan(r.height / 2 + r.width / 2 + 20);
    }
  });
});

test("on arrival at Zodiac the camera moves part way in towards the dome, closer than the board's station pose", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "home", zodiac: { default_system: "western", partners: PAIR } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await atRest();
  const centre = () => dome()!.getObjectByName("art")!.parent!.getWorldPosition(new THREE.Vector3());
  const home = store().camera.position.distanceTo(centre());
  await choose("Zodiac");
  await expect.poll(() => settled("zodiac"), { timeout: 15000 }).toBe(true);
  await atRest();
  const composed = new THREE.PerspectiveCamera();
  const def = WORLDS.a_dreamy;
  compose(composed, railFor(def, 5), 1, "phone", 0, innerWidth / innerHeight, posesOf(def.framing, "phone").slice(0, 5));
  const near = store().camera.position.distanceTo(centre());
  expect(near, "closer than the board's station pose").toBeLessThan(0.9 * composed.position.distanceTo(centre()));
  expect(near).toBeLessThan(home);
});

test("a tap on a sign turns it to the front and its render forms in the dome, then the sheet opens; closing puts it back", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "western", partners: PAIR } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled("zodiac"), { timeout: 15000 }).toBe(true);
  await atRest();
  const target = picks()[1];
  await expect.poll(() => shownPick(target)).toBe(true);
  const start = performance.now();
  target.click();
  expect(sheetShown(), "the sign turns first").toBe(false);
  await expect.poll(() => art()?.visible).toBe(true);
  expect((art()!.material.map?.image as HTMLImageElement | undefined)?.src ?? "").toMatch(/capricorn/);
  await expect.poll(sheetShown).toBe(true);
  expect(performance.now() - start).toBeGreaterThanOrEqual(400);
  await atRest();
  const eye = store().camera.position;
  expect(signAt(9).distanceTo(eye), "the chosen sign is in front").toBeLessThan(signAt(4).distanceTo(eye));
  await userEvent.click(host.querySelector<HTMLButtonElement>("#world-close")!);
  await expect.poll(() => art()?.visible, { timeout: 5000 }).toBe(false); // it fades out over about 1.1 s
  await expect.poll(() => document.activeElement).toBe(target);
});

// Phase 5 security review: a render still loading no longer keeps the scene drawing, so its arrival must ask for a frame.
test("a sign render that arrives after the scene came to rest is drawn without another input", { timeout: 60_000 }, async () => {
  const real = THREE.TextureLoader.prototype.load;
  let arrive = () => {};
  vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation(function (this: THREE.TextureLoader, url, done, progress, error) {
    if (!/capricorn/.test(url)) return real.call(this, url, done, progress, error);
    const held = new THREE.Texture<HTMLImageElement>();
    arrive = () => void real.call(this, url, (t) => { held.image = t.image; held.needsUpdate = true; done?.(held); }, progress, error);
    return held;
  });
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "western", partners: PAIR } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled("zodiac"), { timeout: 15000 }).toBe(true);
  await atRest();
  picks()[1].click();
  await expect.poll(sheetShown).toBe(true);
  await atRest(); // the render has not answered: the scene still comes to rest
  expect(art()?.visible).toBe(false);
  arrive();
  await expect.poll(() => art()?.visible, { timeout: 5000 }).toBe(true);
});

// Step 3b (design 5 §4.3.1, guest motion §8.1): a wish sent in World closes the form and the sheet, the envelope drops
// into the post box (1.6 s), and 0.9 s after the send the status note says it was sent and waits for approval (3.6 s).
// Page mode keeps G7 (its own tests).
test.each(["a_dreamy", "d_elegant"] as const)("%s a wish sent in World: the form and the sheet close, the envelope drops in, then the note says it waits for approval", { timeout: 60_000 }, async (theme) => {
  mount(theme, { section: "guestbook" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(sheetShown, { timeout: 15000 }).toBe(true); // Wishes opens its sheet on arrival
  await userEvent.click([...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent === "Leave a wish")!);
  await expect.poll(() => host.querySelector("dialog[open] #wish-name")).toBeTruthy();
  await userEvent.fill(host.querySelector<HTMLInputElement>("#wish-name")!, "[GUEST]");
  await userEvent.fill(host.querySelector<HTMLTextAreaElement>("#wish-body")!, "[MESSAGE]");
  await userEvent.click(host.querySelector<HTMLInputElement>("#wish-consent")!);
  const envelope = store().scene.getObjectByName("world")!.getObjectByName("envelope")!;
  const rest = envelope.position.clone();
  const note = () => host.querySelector("#guest-said")!.textContent;
  await userEvent.click(host.querySelector<HTMLButtonElement>("dialog[open] button[type=submit]")!);
  const sent = performance.now();
  await expect.poll(sheetShown).toBe(false);
  expect(host.querySelector("dialog[open]"), "the form is closed").toBeNull();
  expect(note(), "the note waits for the drop").toBe("");
  await expect.poll(() => !envelope.visible || envelope.position.distanceTo(rest) > 0.1).toBe(true);
  await expect.poll(note, { timeout: 3000 }).toBe("Wish sent. Thank you. Your wish will appear after approval by [PARTNER_A] & [PARTNER_B].");
  expect(performance.now() - sent).toBeGreaterThanOrEqual(800);
  await expect.poll(() => envelope.visible && envelope.position.distanceTo(rest) < 1e-3, { timeout: 5000 }).toBe(true);
  await expect.poll(note, { timeout: 6000 }).toBe("");
});

// Step 3c (design 5 §4.3.1, guest motion §8.1): on arrival at Together the camera moves part way in; each place with a
// pin has a numbered 44 px target over its pin head; a tap lifts the pin (0.36 s), then its place opens; previous and
// next in the place sheet move the lift; closing the place returns to the scene and focus to the pin. Two buttons turn
// the map 45° and announce the angle.
const pins = () => store().scene.getObjectByName("world")?.getObjectByName("pins");
const lifts = () => (pins()?.userData.lifts as number[] | undefined) ?? [];
const heads = () => (pins()?.userData.heads() as THREE.Vector3[] | undefined) ?? [];
const face = () => store().scene.getObjectByName("world")!.getObjectByName("map-face")!;
const placeTitle = () => host.querySelector("dialog[open] #place-title")?.textContent;
const said = () => host.querySelector("#guest-said")!.textContent;

describe.each(THEMES)("%s", (theme) => {
  test("at Together each place with a pin has a numbered 44 px target beside its pin head; a list-only place has none", async () => {
    mount(theme, { section: "together" });
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    await expect.poll(() => settled("together"), { timeout: 15000 }).toBe(true);
    await expect.poll(() => picks().length).toBe(2);
    await atRest();
    expect(picks().map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([["1", "[PLACE_1]"], ["2", "[PLACE_2]"]]);
    expect(heads()).toHaveLength(2);
    const shown = picks().filter(shownPick);
    expect(shown.length, "a pin target is shown").toBeGreaterThan(0);
    for (const b of shown) {
      const r = b.getBoundingClientRect();
      expect(Math.min(b.offsetWidth, b.offsetHeight), "the layout size (the rect carries a sub-pixel translate)").toBeGreaterThanOrEqual(44);
      const p = onScreen(heads()[picks().indexOf(b)]);
      expect(Math.hypot(r.left + r.width / 2 - p.x, r.top + r.height / 2 - p.y), "beside its pin").toBeLessThan(r.height / 2 + r.width / 2 + 20);
    }
  });
});

test("on arrival at Together the camera moves part way in towards the map, closer than the board's station pose", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "together" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled("together"), { timeout: 15000 }).toBe(true);
  await atRest();
  const composed = new THREE.PerspectiveCamera();
  const def = WORLDS.a_dreamy;
  compose(composed, railFor(def, 5), 2 / 4, "phone", 0, innerWidth / innerHeight, posesOf(def.framing, "phone").slice(0, 5));
  const centre = face().getWorldPosition(new THREE.Vector3());
  expect(store().camera.position.distanceTo(centre)).toBeLessThan(0.9 * composed.position.distanceTo(centre));
});

test("a tap on a pin lifts it, then its place opens; previous and next move the lift; closing returns to the scene and the pin", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "together" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled("together"), { timeout: 15000 }).toBe(true);
  await expect.poll(() => picks().length).toBe(2);
  await atRest();
  const target = picks()[0];
  await expect.poll(() => shownPick(target)).toBe(true);
  const start = performance.now();
  target.click();
  expect(placeTitle(), "the pin lifts first").toBeUndefined();
  await expect.poll(() => lifts()[0]).toBeGreaterThan(0.5);
  await expect.poll(placeTitle).toBe("[PLACE_1]");
  expect(performance.now() - start).toBeGreaterThanOrEqual(330);
  await userEvent.click(host.querySelector<HTMLButtonElement>("dialog[open] [aria-label='Next place']")!);
  await expect.poll(placeTitle).toBe("[PLACE_2]");
  await expect.poll(() => lifts()[1] > 0.99 && lifts()[0] < 0.01, { timeout: 5000 }).toBe(true);
  await userEvent.click(host.querySelector<HTMLButtonElement>("dialog[open] [aria-label='Next place']")!);
  await expect.poll(placeTitle).toBe("[PLACE_3]");
  await expect.poll(() => lifts().every((x) => x < 0.01), { timeout: 5000 }).toBe(true); // a list-only place lifts no pin
  await userEvent.keyboard("{Escape}");
  await expect.poll(sheetShown).toBe(false);
  await expect.poll(() => document.activeElement).toBe(target);
});

test("the turn buttons turn the map 45° a press and announce the angle; they show only at Together", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "home" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  const right = () => host.querySelector<HTMLButtonElement>("#world-turn-right")!;
  const left = () => host.querySelector<HTMLButtonElement>("#world-turn-left")!;
  expect(right().hidden && left().hidden, "not at Home").toBe(true);
  await choose("Together");
  await expect.poll(() => settled("together"), { timeout: 15000 }).toBe(true);
  expect([right().getAttribute("aria-label"), left().getAttribute("aria-label")]).toEqual(["Turn map right", "Turn map left"]);
  const turn = face().rotation.z;
  await userEvent.click(right());
  await expect.poll(said).toBe("Map turned to 45°");
  await expect.poll(() => Math.abs(face().rotation.z - turn - Math.PI / 4) < 1e-3, { timeout: 5000 }).toBe(true);
  await userEvent.click(left());
  await expect.poll(said).toBe("Map turned to 0°");
  await userEvent.click(left());
  await expect.poll(said).toBe("Map turned to 315°");
  await expect.poll(() => Math.abs(face().rotation.z - turn + Math.PI / 4) < 1e-3, { timeout: 5000 }).toBe(true);
});

test("test 11 at Together with many pins: at most 150 draw calls (the pins are instanced)", { timeout: 60_000 }, async () => {
  places = Array.from({ length: 40 }, (_, i) => place(i + 1, { x: 500 + ((i * 2311) % 9000), y: 500 + ((i * 1777) % 9000) }));
  mount("a_dreamy", { section: "together" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled("together"), { timeout: 15000 }).toBe(true);
  await expect.poll(() => heads().length).toBe(40);
  await atRest();
  const { gl, scene, camera } = store();
  gl.info.autoReset = false;
  gl.info.reset();
  gl.render(scene, camera);
  expect(gl.info.render.calls).toBeLessThanOrEqual(150);
  gl.info.autoReset = true;
});

// Step 4 (design 5 §4.3, 3D approach §4.2): the Memories frames show the thumbs of the first three memories with a
// photo, loaded CORS-clean (the newest on the large middle frame); a frame whose thumb is missing or cannot load keeps
// the motif. The thumbs are read with the Memories room, so a visit that never reaches Memories signs none.
const photoMeshes = () =>
  (store().scene.getObjectByName("station:memories")?.getObjectsByProperty("name", "photo") ?? []) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
const shows = () => photoMeshes().map((m) => (m.material.map?.image instanceof HTMLImageElement ? m.material.map.image.src : "motif"));
const png = (width: number, height: number) => Object.assign(document.createElement("canvas"), { width, height }).toDataURL("image/png");

describe.each(THEMES)("%s", (theme) => {
  test("the Memories frames show the first three photos, the newest in the middle; a thumb that cannot load keeps the motif", { timeout: 60_000 }, async () => {
    memories = [memory(1, true), memory(2, false), memory(3, true), memory(4, true), memory(5, true)];
    const broken = URL.createObjectURL(new Blob(["not an image"], { type: "image/png" }));
    thumbs = { m1: png(48, 64), m3: broken, m4: png(64, 48), m5: png(40, 40) };
    mount(theme, { section: "memories" });
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    // The frames in build order: left, middle (the largest), right.
    await expect.poll(shows, { timeout: 15000 }).toEqual(["motif", thumbs.m1, thumbs.m4]);
    expect(signed.flat(), "the thumbs of the first three with a photo").toEqual(expect.arrayContaining(["m1", "m3", "m4"]));
    const [left, middle, right] = photoMeshes();
    expect(middle.getWorldScale(new THREE.Vector3()).x).toBeGreaterThan(Math.max(left.getWorldScale(new THREE.Vector3()).x, right.getWorldScale(new THREE.Vector3()).x));
    // Cover: the photo fills the 0.95 × 1.19 frame, cropped evenly (the 3:4 thumb a little at top and bottom, the 4:3
    // one at the sides).
    for (const mesh of [middle, right]) {
      const map = mesh.material.map!;
      expect(Math.max(map.repeat.x, map.repeat.y)).toBeCloseTo(1);
      expect(map.offset.x).toBeCloseTo((1 - map.repeat.x) / 2);
      expect(map.offset.y).toBeCloseTo((1 - map.repeat.y) / 2);
      expect(map.colorSpace).toBe(THREE.SRGBColorSpace);
    }
    expect(right.material.map!.repeat.x).toBeLessThan(middle.material.map!.repeat.x);
    URL.revokeObjectURL(broken);
  });
});

test("no Memories room read, no thumbs signed for the frames; leaving World releases the photo textures", { timeout: 60_000 }, async () => {
  memories = [memory(1, true)];
  thumbs = { m1: png(48, 64) };
  mount("a_dreamy", { section: "home" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await atRest();
  expect(signed, "nothing signed at Home").toEqual([]);
  expect(shows()).toEqual(["motif", "motif", "motif"]);
  await choose("Memories");
  await expect.poll(shows, { timeout: 15000 }).toEqual(["motif", thumbs.m1, "motif"]);
  const photo = photoMeshes()[1].material.map!;
  const released = vi.fn();
  photo.addEventListener("dispose", released);
  root!.unmount();
  root = null;
  await expect.poll(() => released.mock.calls.length, { timeout: 5000 }).toBeGreaterThan(0); // R3F unmounts its tree on a timer
});

test("test 11 with the photos at Memories: at most 64 MB of textures, none over 1024 px", { timeout: 60_000 }, async () => {
  memories = [memory(1, true), memory(3, true), memory(4, true)];
  thumbs = { m1: png(360, 480), m3: png(480, 360), m4: png(480, 480) };
  mount("a_dreamy", { section: "memories" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => shows().filter((x) => x !== "motif").length, { timeout: 15000 }).toBe(3);
  const found = new Set<THREE.Texture>();
  store().scene.traverse((o) => {
    for (const m of ((o as THREE.Mesh).material ? [(o as THREE.Mesh).material].flat() : []) as THREE.Material[])
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) found.add(value);
  });
  const sizes = [...found].map((t) => [(t.image as { width?: number })?.width ?? 0, (t.image as { height?: number })?.height ?? 0, t.generateMipmaps ? 4 / 3 : 1]);
  expect(sizes.reduce((sum, [w, h, k]) => sum + w * h * 4 * k, 0)).toBeLessThanOrEqual(64 * 2 ** 20);
  expect(Math.max(...sizes.map(([w, h]) => Math.max(w, h)))).toBeLessThanOrEqual(1024);
});
