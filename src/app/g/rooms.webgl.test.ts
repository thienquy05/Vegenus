/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { _roots } from "@react-three/fiber";
import * as THREE from "three";
import { GuestApp } from "./guest-app";

// T5.3 step 5 (Q185, design 5 §4.3.1): the walk-in rooms of the approved round-4 boards on the page's data (what Page
// mode shows). Software WebGL (the probe's performance-caveat check relaxed); no motion of the world's own after an input
// (idle time 0), and the frame-rate rule off (tested in three/monitor.test.ts). Placeholder data only. The rooms'
// geometry is in three/worlds/rooms.test.ts; this file covers the rooms inside the running app.
vi.mock("./three/monitor", async (original) => {
  const m = await original<typeof import("./three/monitor")>();
  return { ...m, IDLE_MS: 0, createSampler: () => ({ add() {}, clear() {} }) };
});

const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"] as const;
type Theme = (typeof THEMES)[number];
const ALL = ["home", "memories", "together", "guestbook", "zodiac"];
const photoRef = (id: string) => ({ id, kind: "photo", alt: null, alt_alt: null, lang: "en" as const, lang_alt: null, width: 480, height: 360 });
const memory = (n: number, photo: boolean) => ({
  id: `00000000-0000-0000-0000-00000000a0${String(n).padStart(2, "0")}`, kind: "memory", lang: "en", title: `[MEMORY_${n}]`, body: null, lang_alt: null, title_alt: null, body_alt: null,
  event_date: n === 1 ? "2024-05-01" : null, date_precision: n === 1 ? "day" : null, sort_order: n, media: photo ? [photoRef(`m${n}`)] : [],
});
const wish = (n: number) => ({ id: `00000000-0000-0000-0000-00000000b0${String(n).padStart(2, "0")}`, display_name: `[GUEST_${n}]`, body: `[WISH_${n}]`, lang: "en", created_at: "2024-01-01T00:00:00Z" });
// Together's places: the first two have a pin on the map (basis points of the drawing), the third is list-only.
const place = (n: number, map: { x: number; y: number } | null) => ({
  id: `00000000-0000-0000-0000-00000000c0${String(n).padStart(2, "0")}`, kind: "place", lang: "en", title: `[PLACE_${n}]`, body: "[NOTE]", lang_alt: null, title_alt: null, body_alt: null,
  event_date: memory(1, false).event_date, date_precision: "year", sort_order: n, media: n === 1 ? [photoRef("p1")] : [], map,
});
const partner = (slot: number, western_sign: number, vn_year: number | null) => ({ slot, label: `[PARTNER_${slot}]`, calc_version: 1, western_sign, vn_year, details: null });
const HOME = { lang: "en" as const, body: "[NOTE]", lang_alt: null, body_alt: null, start_date: null, picks: [photoRef("h1"), photoRef("h2")] };
let memories: ReturnType<typeof memory>[] = [];
let places: ReturnType<typeof place>[] = [];
let wishes: ReturnType<typeof wish>[] = [];
let thumbs: Record<string, string> = {}; // signed thumb URLs by media id
const signed: string[][] = []; // the ids of each thumb signing request

let root: Root | null = null;
let host: HTMLElement;
function mount(theme: Theme, section: string, { home = null, zodiac, at = "#inside" }: Partial<Pick<GuestSummary, "home" | "zodiac">> & { at?: string } = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const list = url === "/api/guest/list" ? JSON.parse(String(init?.body ?? "{}")).section : null;
    const media = url === "/api/guest/media" ? (JSON.parse(String(init?.body)) as { ids: string[]; variant: string }) : null;
    if (media?.variant === "thumb") signed.push(media.ids);
    const offset = list === "together" ? JSON.parse(String(init?.body)).after?.sort ?? 0 : 0;
    const answer = list ? { items: list === "memories" ? memories : list === "together" ? places.slice(offset, offset + 50) : [] }
      : url === "/api/guest/wishes" ? { entries: wishes }
      : media ? { urls: Object.fromEntries(media.ids.flatMap((id) => (thumbs[id] && (media.variant === "thumb" || media.variant === "display") ? [[id, thumbs[id]]] : []))) }
      : {};
    return new Response(JSON.stringify(answer), { status: 200 });
  }));
  const summary: GuestSummary = { theme, default_lang: "en", sections: ALL, names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC", languages_ready: ["en", "vi"], copy: {}, home, zodiac };
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, motion: "full", mode: "world" }));
  history.replaceState(null, "", `/g/${section}${at}`); // a reload of a room's address comes back inside (T5.2)
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary, section: section as never }));
}
beforeEach(async () => {
  await page.viewport(390, 844);
});
afterEach(() => {
  memories = [];
  places = [];
  wishes = [];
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

const store = () => _roots.get(host.querySelector("canvas")!)!.store.getState();
const renderer = () => store().gl as THREE.WebGLRenderer;
const world = () => host.querySelector<HTMLElement>("[data-world]");
const inside = () => world()?.dataset.room === "in";
const roomOf = (kind: string) => store().scene.getObjectByName(`room:${kind}`);
const targets = () => [...host.querySelectorAll<HTMLButtonElement>("[data-world] [data-targets] button")];
const photos = (kind: string) => (roomOf(kind)?.getObjectsByProperty("name", "photo") ?? []) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
const shows = (kind: string) => photos(kind).map((m) => (m.material.map?.image instanceof HTMLImageElement ? m.material.map.image.src : "motif"));
const png = (width: number, height: number) => Object.assign(document.createElement("canvas"), { width, height }).toDataURL("image/png");
async function walkedIn(theme: Theme, section: string, more: Parameters<typeof mount>[2] = {}) {
  mount(theme, section, more);
  await expect.poll(inside, { timeout: 20000 }).toBe(true);
}

describe.each(THEMES)("%s", (theme) => {
  test("Memories: the theme's gallery, one framed memory per item; its thumb on the frame, the motif without one; targets named", async () => {
    memories = [memory(1, true), memory(2, false), memory(3, true)];
    thumbs = { m1: png(48, 64), m3: png(64, 48) };
    await walkedIn(theme, "memories");
    expect(roomOf("memories")?.visible).toBe(true);
    expect(roomOf("memories")?.userData.theme).toBe(theme);
    await expect.poll(() => shows("memories"), { timeout: 15000 }).toEqual([thumbs.m1, "motif", thumbs.m3]);
    expect(signed.flat()).toEqual(expect.arrayContaining(["m1", "m3"]));
    expect(targets().map((b) => b.textContent)).toEqual(["[MEMORY_1]", "[MEMORY_2]", "[MEMORY_3]"]);
  });
});

// The boards light each room on its own (interior.js: its hemisphere and key light, environment 0.6); the world's
// lights stay outside with the world (Codex review 8: they leaked into the rooms).
test("inside, only the room's own lights reach the frame, at the boards' environment intensity", async () => {
  memories = [memory(1, false)];
  await walkedIn("c_cozy", "memories");
  const shining = (o: THREE.Object3D) => { for (let x: THREE.Object3D | null = o; x; x = x.parent) if (!x.visible) return false; return true; };
  const lights: THREE.Light[] = [];
  store().scene.traverse((o) => { if ((o as THREE.Light).isLight && shining(o)) lights.push(o as THREE.Light); });
  expect(lights.length).toBeGreaterThan(0);
  expect(lights.filter((light) => roomOf("memories")!.getObjectById(light.id) !== light).map((light) => light.type)).toEqual([]);
  expect(store().scene.environmentIntensity).toBeCloseTo(0.6);
});

// The boards' stand-in photo is the theme's slot gradient, one of five in turn (interior.js), not one shared motif.
test("frames without a photo take the boards' five slot gradients in turn", async () => {
  memories = Array.from({ length: 6 }, (_, k) => memory(k + 1, false));
  await walkedIn("c_cozy", "memories");
  const maps = photos("memories").map((m) => m.material.map);
  expect(maps).toHaveLength(6);
  expect(new Set(maps.slice(0, 5)).size).toBe(5);
  expect(maps[5]).toBe(maps[0]);
});

// Whole-unit review: a room's brush textures and its instanced meshes' buffers are released with it, so rebuilding a
// room (a theme change inside it) does not grow the scene's memory.
async function pickTheme(theme: Theme) {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav li > :is(a, button)")].at(-1)!);
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  await userEvent.click(host.querySelector<HTMLInputElement>(`input[type=radio][value="${theme}"]`)!);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
}
test("a room rebuilt for a theme change releases the old one: textures as before, its instanced meshes disposed", async () => {
  places = [place(1, { x: 2000, y: 3000 })];
  await walkedIn("a_dreamy", "together");
  const first = renderer().info.memory.textures;
  const instanced: THREE.InstancedMesh[] = [];
  roomOf("together")!.traverse((o) => { if (o instanceof THREE.InstancedMesh) instanced.push(o); });
  expect(instanced.length).toBeGreaterThan(0); // the diorama's trees
  const released = new Set<THREE.InstancedMesh>();
  for (const mesh of instanced) mesh.addEventListener("dispose", () => released.add(mesh));
  await pickTheme("b_cosmic");
  await expect.poll(() => roomOf("together")?.userData.theme, { timeout: 15000 }).toBe("b_cosmic");
  await pickTheme("a_dreamy");
  await expect.poll(() => roomOf("together")?.userData.theme, { timeout: 15000 }).toBe("a_dreamy");
  await expect.poll(() => renderer().info.memory.textures, { timeout: 5000 }).toBe(first);
  expect(released.size).toBe(instanced.length);
});

test("Wishes: one envelope per approved wish; a pick brings it to the reading spot, again puts it back", async () => {
  wishes = [wish(1), wish(2), wish(3)];
  await walkedIn("a_dreamy", "guestbook");
  const envelopes = () => roomOf("guestbook")?.getObjectsByProperty("name", "item") ?? [];
  expect(envelopes()).toHaveLength(3);
  expect(targets().map((b) => b.textContent)).toEqual(["[GUEST_1]", "[GUEST_2]", "[GUEST_3]"]);
  const near = (k: number) => envelopes()[k].getWorldPosition(new THREE.Vector3()).distanceTo(store().camera.position);
  targets()[1].focus(); // a target whose envelope is turned away stays focusable, and focus turns the ring to it
  await expect.poll(() => targets()[1].checkVisibility({ opacityProperty: true }), { timeout: 9000 }).toBe(true);
  await expect.poll(() => { const a = near(1); return new Promise((done) => setTimeout(() => done(Math.abs(near(1) - a) < 1e-3), 300)); }, { timeout: 9000 }).toBe(true);
  const before = near(1); // on the ring, turned to the front
  await userEvent.click(targets()[1]);
  expect(targets()[1].getAttribute("aria-pressed")).toBe("true");
  await expect.poll(() => near(1), { timeout: 5000 }).toBeLessThan(before - 0.5);
  await userEvent.click(targets()[1]);
  expect(targets()[1].getAttribute("aria-pressed")).toBe("false");
  await expect.poll(() => near(1), { timeout: 5000 }).toBeGreaterThan(before - 0.2);
});

// The boards' room targets are ghosts: a 44 px circle over the item, see-through, its label only its accessible name;
// keyboard focus shows the focus ring.
test("a room's targets are see-through 44 px circles, named by their label; keyboard focus shows them", async () => {
  wishes = [wish(1), wish(2)];
  await walkedIn("a_dreamy", "guestbook");
  const [first] = targets();
  const look = () => { const c = getComputedStyle(first); return { bg: c.backgroundColor, color: c.color, w: first.offsetWidth, h: first.offsetHeight }; };
  expect(look()).toEqual({ bg: "rgba(0, 0, 0, 0)", color: "rgba(0, 0, 0, 0)", w: 44, h: 44 });
  expect(first.textContent).toBe("[GUEST_1]");
  first.focus(); // a script focus after no pointer input counts as keyboard focus (:focus-visible)
  await expect.poll(() => getComputedStyle(first).outlineStyle).toBe("solid");
});

test("test 11 in the rooms: at most 150 draw calls and 64 MB of textures, none over 1024 px (twelve memories with photos)", async () => {
  memories = Array.from({ length: 14 }, (_, k) => memory(k + 1, true));
  thumbs = Object.fromEntries(memories.map((_, k) => [`m${k + 1}`, png(480, 360)]));
  await walkedIn("b_cosmic", "memories");
  await expect.poll(() => shows("memories").filter((x) => x !== "motif").length, { timeout: 15000 }).toBe(12);
  const gl = renderer();
  gl.info.autoReset = false;
  gl.info.reset();
  gl.render(store().scene, store().camera);
  expect(gl.info.render.calls).toBeLessThanOrEqual(150);
  gl.info.autoReset = true;
  const found = new Set<THREE.Texture>();
  store().scene.traverse((o) => {
    for (const m of ((o as THREE.Mesh).material ? [(o as THREE.Mesh).material].flat() : []) as THREE.Material[])
      for (const value of Object.values(m)) if (value instanceof THREE.Texture && value.image) found.add(value);
  });
  const size = (t: THREE.Texture) => {
    const image = t.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number };
    return [image.naturalWidth || image.width || 0, image.naturalHeight || image.height || 0];
  };
  const edge = (t: THREE.Texture) => Math.max(...size(t));
  const bytes = [...found].reduce((sum, t) => sum + (size(t)[0] * size(t)[1] * 4 * 4) / 3, 0);
  expect(bytes).toBeLessThanOrEqual(64 * 1024 * 1024);
  expect(Math.max(...[...found].map(edge))).toBeLessThanOrEqual(1024);
});

test("leaving World releases the room: its geometry and its photos", async () => {
  memories = [memory(1, true)];
  thumbs = { m1: png(48, 64) };
  await walkedIn("a_dreamy", "memories");
  await expect.poll(() => shows("memories"), { timeout: 15000 }).toEqual([thumbs.m1]);
  const [geometry, photo] = [vi.fn(), vi.fn()];
  photos("memories")[0].geometry.addEventListener("dispose", geometry);
  photos("memories")[0].material.map!.addEventListener("dispose", photo);
  root!.unmount();
  root = null;
  await expect.poll(() => [geometry, photo].every((f) => f.mock.calls.length > 0), { timeout: 5000 }).toBe(true); // R3F unmounts its tree on a timer
});

// Together (design 5 §4.3.1): the map as a table-top diorama with the route through the pinned places; a list-only place
// has no pin. A pin's target brings the camera to it and opens its place, as the pins outside do.
test("Together: one pin per place with a map point, its photo on the head; a pin opens its place and the camera closes on it", async () => {
  places = [place(1, { x: 2000, y: 3000 }), place(2, { x: 7000, y: 6000 }), place(3, null)];
  thumbs = { p1: png(40, 40) };
  await walkedIn("c_cozy", "together");
  expect(roomOf("together")?.getObjectsByProperty("name", "item")).toHaveLength(2);
  expect(targets().map((b) => b.textContent)).toEqual(["[PLACE_1]", "[PLACE_2]"]);
  await expect.poll(() => shows("together"), { timeout: 15000 }).toEqual([thumbs.p1, "motif"]);
  const pin = () => roomOf("together")!.getObjectsByProperty("name", "item")[1].getWorldPosition(new THREE.Vector3()).distanceTo(store().camera.position);
  const before = pin();
  await userEvent.click(targets()[1]);
  await expect.poll(() => host.querySelector("dialog[open] #place-title")?.textContent, { timeout: 5000 }).toBe("[PLACE_2]");
  expect(inside()).toBe(true); // the place opens over the room
  await expect.poll(pin, { timeout: 5000 }).toBeLessThan(before - 1);
  const card = host.querySelector<HTMLDialogElement>("dialog[open]")!;
  expect(document.activeElement).toBe(card.querySelector("#place-title"));
  expect(getComputedStyle(host.querySelector("main")!).visibility).toBe("hidden");
  expect(getComputedStyle(card).visibility).toBe("visible");
  expect(card.querySelector("svg")).toBeTruthy();
  expect(card.innerText).toContain("[NOTE]");
  expect(card.innerText).toContain(places[1].event_date!.slice(0, 4));
  const buttons = [...card.querySelectorAll("button")];
  expect(buttons.map(b => b.getAttribute("aria-label"))).toEqual(["Close", "Previous place", "Next place"]);
  expect(buttons.slice(1).map(b => b.textContent)).toEqual(["Previous place", "Next place"]);
  for (const button of buttons) expect(Math.min(button.offsetWidth, button.offsetHeight)).toBeGreaterThanOrEqual(44);
  buttons[1].click();
  await expect.poll(() => card.querySelector("img")?.src).toBe(thumbs.p1);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(targets()[1]);
});

// Whole-unit review: a pin without a photo keeps the motif it opened with when another pin's photo loads (the frames'
// slot-gradient stand-ins are the galleries', not the pins').
test("Together: pins without a photo keep the one motif when another pin's photo loads", async () => {
  places = [place(1, { x: 2000, y: 3000 }), place(2, { x: 7000, y: 6000 }), place(3, { x: 4000, y: 8000 })];
  thumbs = { p1: png(40, 40) };
  await walkedIn("c_cozy", "together");
  await expect.poll(() => shows("together"), { timeout: 15000 }).toEqual([thumbs.p1, "motif", "motif"]);
  const [, second, third] = photos("together");
  expect(second.material.map).toBe(third.material.map);
});

// Home (design 5 §4.3.1): the names, the note and a turning ring of the Home photos. A Home without photos has no room.
test("Home: a door when the page has Home photos; inside, one framed photo per pick with its thumb, targets numbered", async () => {
  thumbs = { h1: png(48, 64), h2: png(64, 48) };
  mount("a_dreamy", "home", { home: HOME, at: "" });
  await expect.poll(() => world()?.dataset.at, { timeout: 20000 }).toBe("home");
  const door = host.querySelector<HTMLButtonElement>("#world-enter")!;
  await expect.poll(() => door.checkVisibility()).toBe(true);
  expect(door.getAttribute("aria-label")).toBe("Step inside Home");
  await userEvent.click(door);
  await expect.poll(inside, { timeout: 20000 }).toBe(true);
  expect(targets().map((b) => b.textContent)).toEqual(["Photo 1 of 2", "Photo 2 of 2"]);
  await expect.poll(() => shows("home"), { timeout: 15000 }).toEqual([thumbs.h1, thumbs.h2]);
});

test("Home with no photos: no door, and its room's address leaves #inside", async () => {
  mount("a_dreamy", "home", { home: { ...HOME, picks: [] } });
  await expect.poll(() => location.hash, { timeout: 20000 }).toBe("");
  expect(host.querySelector<HTMLButtonElement>("#world-enter")!.checkVisibility()).toBe(false);
});

// Zodiac (Q179, Q185): inside the dome, the published partners' signs over the galaxy (the orrery round, 2026-12-12: only
// the galaxy, the two signs and their words); a sign's target opens the Zodiac sheet, and closing it returns focus to that
// target. None published: no room.
test("Zodiac: both published signs over the galaxy; a sign's target opens the Zodiac sheet and focus comes back", async () => {
  await walkedIn("b_cosmic", "zodiac", { zodiac: { default_system: "western", partners: [partner(1, 4, 38), partner(2, 9, 43)] } });
  const dome = roomOf("zodiac")!;
  expect([dome.getObjectByName("sign:4"), dome.getObjectByName("sign:9")].every(Boolean)).toBe(true);
  expect(dome.getObjectByName("galaxy")).toBeDefined();
  expect(targets().map((b) => b.textContent)).toEqual(["[PARTNER_1] · Leo", "[PARTNER_2] · Capricorn"]);
  const [first] = targets();
  await userEvent.click(first);
  await expect.poll(() => !!host.querySelector("main")?.checkVisibility(), { timeout: 5000 }).toBe(true);
  expect(first.getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(host.querySelector<HTMLButtonElement>("#world-close")!);
  await expect.poll(() => document.activeElement).toBe(first);
});

test("Zodiac with none published: no room to walk into", async () => {
  mount("b_cosmic", "zodiac", { zodiac: { default_system: "western", partners: [] } });
  await expect.poll(() => location.hash, { timeout: 20000 }).toBe("");
  expect(host.querySelector<HTMLButtonElement>("#world-enter")!.checkVisibility()).toBe(false);
});

test("Together opens coincident pins beyond the first server page", async () => {
  places = Array.from({ length: 51 }, (_, i) => place(i + 1, { x: 5000, y: 5000 }));
  await walkedIn("b_cosmic", "together");
  await expect.poll(() => host.querySelectorAll("[data-world] select option").length).toBe(52);
  expect(targets().length).toBe(12);
  const list = host.querySelector<HTMLSelectElement>("[data-world] select")!;
  list.value = list.options[50].value; // place 50 (the first option is the prompt)
  list.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.poll(() => host.querySelector("dialog[open] #place-title")?.textContent, { timeout: 8000 }).toBe("[PLACE_50]");
  host.querySelector<HTMLButtonElement>('dialog[open] [aria-label="Next place"]')!.click();
  await expect.poll(() => host.querySelector("dialog[open] #place-title")?.textContent).toBe("[PLACE_51]");
});

// Review (WCAG 3.2.2 On Input): in desktop Chrome an arrow key on a closed select changes it at once; browsing the
// place chooser by keyboard must not open a place, Enter opens the one chosen.
test("Together's place chooser: arrow keys browse without opening a place, Enter opens it", async () => {
  places = [place(1, { x: 2000, y: 3000 }), place(2, { x: 7000, y: 6000 }), place(3, { x: 5000, y: 2000 })];
  await walkedIn("b_cosmic", "together");
  const list = await expect.poll(() => host.querySelector<HTMLSelectElement>("[data-world] select")).toBeTruthy().then(() => host.querySelector<HTMLSelectElement>("[data-world] select")!);
  list.focus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  await new Promise((r) => setTimeout(r, 600));
  expect(host.querySelector("dialog[open]")).toBeNull();
  expect(document.activeElement).toBe(list);
  expect(list.value).not.toBe(""); // the arrows moved the choice
  const label = () => list.selectedOptions[0].textContent!.split(" · ")[1];
  const chosen = label();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => host.querySelector("dialog[open] #place-title")?.textContent, { timeout: 8000 }).toBe(chosen);
  // A choice committed in the open list (its keys and clicks never reach the page): a change with no key before it in
  // the same task opens the place, also after the arrows were used.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
  list.focus();
  await userEvent.keyboard("{ArrowDown}");
  await new Promise((r) => setTimeout(r, 300));
  list.value = list.options[1].value;
  list.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.poll(() => host.querySelector("dialog[open] #place-title")?.textContent, { timeout: 8000 }).toBe("[PLACE_1]");
});
