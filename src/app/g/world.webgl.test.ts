/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { _roots } from "@react-three/fiber";
import * as THREE from "three";
import { GuestApp } from "./guest-app";

// The frame-rate decline (World → Page) is the host's speed, not the behaviour under test: CI's software WebGL is slow
// enough to trip it mid-test. Its sampler reports no decline here, except where a test turns it on (test 4); the rule
// itself is tested in `three/monitor.test.ts` and the stage tests.
const health = vi.hoisted(() => ({ real: false }));
vi.mock("./three/monitor", async (original) => {
  const m = await original<typeof import("./three/monitor")>();
  return {
    ...m,
    IDLE_MS: 0, // the theme worlds' own motion (T5.3) would keep a scene awake for 20 s after every input
    createSampler: () => {
      const real = m.createSampler();
      return { add: (ms: number) => health.real && real.add(ms), clear: real.clear };
    },
  };
});

// Poll limits are generous: a poll returns as soon as it holds, and CI's software WebGL runs several times slower.
// T5.2 step 3 (design 5 §4.3, §4.3.1; guest motion §8.1): World mode on the plain layout. One canvas takes the scene's
// gestures; the route is the only state; the camera flies (≤ 1.2 s, the latest navigation wins) and on arrival the
// sheet opens for the list stations (Memories, Wishes) while Home, Together and Zodiac keep the scene with focus on the
// station heading. Design 5 test 14. Software WebGL here, so the probe's performance-caveat check is relaxed.
// Placeholder data only.
const M1 = "00000000-0000-0000-0000-0000000000b1";
const SUMMARY: GuestSummary = {
  theme: "a_dreamy", default_lang: "en", sections: ["home", "memories", "together", "guestbook", "zodiac"], names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "UTC", languages_ready: ["en", "vi"], copy: {}, home: null,
};
const ALBUM = {
  id: M1, kind: "memory", lang: "en", title: "[TRIP]", body: "[MESSAGE]", lang_alt: null, title_alt: null, body_alt: null,
  event_date: "2024-06-01", date_precision: "month", sort_order: 1, media: [],
};

let root: Root | null = null;
let failList = false; // the list reads answer 500
let goneList = false; // the list reads answer 404: the token no longer opens the page
const posted: string[] = [];
let host: HTMLElement;
function mount(props: { section?: "home" | "memories" | "guestbook" | "together"; item?: string } = {}, prefs: object = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      posted.push(url);
      if (url === "/api/guest/list" && goneList) return new Response(JSON.stringify({ error: "gone" }), { status: 404 });
      if (url === "/api/guest/list" && failList) return new Response(JSON.stringify({ error: "server" }), { status: 500 });
      const answer =
        url === "/api/guest/list" ? { items: [ALBUM] } : url === "/api/guest/item" ? { item: ALBUM } : url === "/api/guest/media" ? { urls: {} } : url === "/api/guest/wishes" ? { entries: [] } : {};
      return new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, motion: "full", mode: "world", ...prefs }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: props.section ?? "home", item: props.item }));
}
beforeEach(async () => {
  await page.viewport(390, 844);
  history.replaceState(null, "", "/g/home");
});
afterEach(() => {
  health.real = false;
  failList = false;
  goneList = false;
  posted.length = 0;
  delete (navigator as { onLine?: boolean }).onLine;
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
const renderer = () => _roots.get(host.querySelector("canvas")!)?.store.getState().gl as THREE.WebGLRenderer;
// The scene asks for no more frames: nothing moves (on-demand rendering), however slow the machine.
const atRest = () =>
  expect
    .poll(() => { const a = renderer()!.info.render.frame; return new Promise((done) => setTimeout(() => done(renderer()!.info.render.frame === a), 400)); }, { timeout: 15000 })
    .toBe(true);
const world = () => host.querySelector<HTMLElement>("[data-world]");
const station = () => host.querySelector<HTMLElement>("#world-station");
const sheetShown = () => !!host.querySelector("main")?.checkVisibility();
const mainHeading = () => host.querySelector<HTMLElement>("main h1");
const byId = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!;
const settled = (section: string) => world()?.dataset.at === section && !("flying" in (world()?.dataset ?? {}));
async function choose(label: string) {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  const link = [...host.querySelectorAll<HTMLElement>("#guest-nav a")].find((a) => a.textContent?.includes(label))!;
  await userEvent.click(link);
}
// A quick stroke of the primary pointer on an element by (dx, dy): dispatched at once, so well within a swipe's time.
function stroke(target: Element, dx: number, dy: number) {
  const r = target.getBoundingClientRect();
  const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
  const at = (type: string, fx: number) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, pointerType: "touch", clientX: x + dx * fx, clientY: y + dy * fx }));
  at("pointerdown", 0);
  at("pointermove", 0.5);
  at("pointerup", 1);
}

test("World mounts one canvas for the scene; Home arrives with its sheet closed, the station named and an open button", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  const canvases = host.querySelectorAll("canvas");
  expect(canvases).toHaveLength(1);
  expect(canvases[0].closest("[aria-hidden='true']")).toBeTruthy();
  expect(station()?.textContent).toBe("Home");
  expect(world()?.dataset.at).toBe("home");
  expect(sheetShown()).toBe(false);
  expect(byId("world-open").getAttribute("aria-label")).toBe("Open Home");
  await userEvent.click(byId("world-open"));
  expect(sheetShown()).toBe(true);
  await expect.poll(() => document.activeElement).toBe(mainHeading());
  const close = byId("world-close");
  expect(close.getAttribute("aria-label")).toBe("Close Home");
  const box = close.getBoundingClientRect();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(host.querySelector("[data-handle]")).toBeTruthy();
  await userEvent.click(close);
  expect(sheetShown()).toBe(false);
  expect(document.activeElement).toBe(byId("world-open"));
  expect(world()?.dataset.at).toBe("home"); // closing shows the scene at the same station
});

test("a menu choice flies to the station within 1.2 s, the address follows at once, and Memories opens its sheet on arrival", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await choose("Memories");
  expect(location.pathname).toBe("/g/memories");
  expect(station()?.textContent).toBe("Memories");
  expect(world()?.dataset.flying).toBeDefined();
  expect(getComputedStyle(world()!.querySelector("[data-labels]")!).visibility).toBe("hidden");
  expect(sheetShown()).toBe(false); // the sheet opens on arrival, not before
  await expect.poll(() => settled("memories"), { timeout: 6000, interval: 50 }).toBe(true);
  await expect.poll(sheetShown).toBe(true);
  await expect.poll(() => document.activeElement).toBe(mainHeading());
  expect(mainHeading()?.textContent).toBe("Memories");
});

test("two quick menu choices end with the camera, the address and the open sheet all on the second (test 14)", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await choose("Memories");
  await choose("Wishes");
  await expect.poll(() => settled("guestbook"), { timeout: 7500, interval: 50 }).toBe(true);
  expect(location.pathname).toBe("/g/wishes");
  await expect.poll(sheetShown).toBe(true);
  expect(mainHeading()?.textContent).toBe("Wishes");
});

test("Home, Together and Zodiac keep the scene on arrival: the sheet stays closed and the station heading takes focus", async () => {
  mount({ section: "memories" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(sheetShown).toBe(true); // a list station's sheet is open on arrival, a first load too
  await choose("Together");
  await expect.poll(() => settled("together"), { timeout: 6000, interval: 50 }).toBe(true);
  expect(sheetShown()).toBe(false);
  expect(document.activeElement).toBe(station());
  expect(byId("world-open").getAttribute("aria-label")).toBe("Open Together");
});

test("a swipe on the open scene moves one station and the address follows; a swipe on the open sheet does not", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  stroke(host.querySelector("canvas")!, -160, 8);
  expect(location.pathname).toBe("/g/memories");
  await expect.poll(() => settled("memories"), { timeout: 6000, interval: 50 }).toBe(true);
  await expect.poll(sheetShown).toBe(true);
  const box = host.querySelector("main")!.getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 200))!; // what a finger meets
  expect(top.closest("main")).toBeTruthy(); // the sheet is over the scene, so its gestures are its own
  stroke(top, -160, 8);
  expect(location.pathname).toBe("/g/memories");
  stroke(host.querySelector("canvas")!, 8, -160); // vertical: no station change
  expect(location.pathname).toBe("/g/memories");
});

test("Back flies the camera back and refresh restores the station from the address", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await choose("Wishes");
  await expect.poll(() => settled("guestbook"), { timeout: 6000, interval: 50 }).toBe(true);
  history.back();
  await expect.poll(() => location.pathname).toBe("/g/home");
  await expect.poll(() => settled("home"), { timeout: 6000, interval: 50 }).toBe(true);
  expect(station()?.textContent).toBe("Home");
  expect(sheetShown()).toBe(false);
});

test("an in-scene station label is a navigation to that station", async () => {
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  const label = () => [...host.querySelectorAll<HTMLButtonElement>("[data-world] nav button")].find((b) => b.textContent === "Memories");
  await expect.poll(() => !!label()).toBe(true);
  expect(host.querySelectorAll("[data-world] nav button").length).toBeLessThanOrEqual(2); // the current and the next
  await userEvent.click(label()!);
  expect(location.pathname).toBe("/g/memories");
});

test("a direct G3 link opens the Memories station with that memory's sheet; its Back shows the Memories list", async () => {
  history.replaceState(null, "", `/g/memories/${M1}`);
  mount({ section: "memories", item: M1 });
  await expect.poll(() => mainHeading()?.textContent).toBe("[TRIP]");
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  expect(world()?.dataset.at).toBe("memories");
  expect(sheetShown()).toBe(true);
  const back = [...host.querySelectorAll<HTMLButtonElement>("main button, main a")].find((b) => /Memories|Back/.test(b.textContent ?? ""))!;
  await userEvent.click(back);
  await expect.poll(() => mainHeading()?.textContent).toBe("Memories");
  expect(sheetShown()).toBe(true);
});

// Design 5 §4.3.1 sizes, from the screenshots of the first build: the views in the sheet take the sheet's width, not
// the screen's; the sheet covers the phone's station bar; labels never cover each other or the chrome.
const rect = (el: Element | null) => el!.getBoundingClientRect();
const sheetBox = () => rect(host.querySelector("main")!.parentElement);
test("laptop: the sheet is a 410 px panel on the right and the views inside take their narrow layout", async () => {
  await page.viewport(1440, 900);
  mount({ section: "memories" });
  // The page is Static until the WebGL probe has run (on idle) and shows the same card: wait for World itself.
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 5000 }).toBe("world");
  await expect.poll(() => host.querySelector("main a[href^='/g/memories/']")).toBeTruthy();
  const box = sheetBox();
  expect(Math.round(box.width)).toBe(410);
  expect(Math.round(box.right)).toBe(1440);
  const card = rect(host.querySelector("main a[href^='/g/memories/']"));
  expect(card.width).toBeGreaterThan(140); // the laptop layout squeezed into 410 px left a card about 20 px wide
  const panel = host.querySelector("main")!.parentElement!;
  expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
  expect(host.querySelector("#world-station")!.checkVisibility()).toBe(true); // the station card stays beside the panel
});

test("tablet: the sheet is docked, at most 640 px wide and 52 % high", async () => {
  await page.viewport(820, 1180);
  mount({ section: "memories" });
  await expect.poll(sheetShown).toBe(true);
  await expect.poll(() => sheetBox().width).toBeLessThanOrEqual(640); // once the new viewport has applied
  const box = sheetBox();
  expect(box.height).toBeLessThanOrEqual(1180 * 0.52 + 1);
  expect(Math.round(box.left + box.width / 2)).toBe(410);
});

test("phone: the sheet covers the station bar while it is up; closing it brings the bar back", async () => {
  mount({ section: "memories" });
  await expect.poll(sheetShown).toBe(true);
  expect(host.querySelector("#world-station")!.checkVisibility()).toBe(false);
  await userEvent.click(byId("world-close"));
  expect(host.querySelector("#world-station")!.checkVisibility()).toBe(true);
});

test.each([[390, 844], [820, 1180], [1440, 900]])("%i × %i: the in-scene labels never cover each other or the chrome", async (w, h) => {
  await page.viewport(w, h);
  mount();
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  let seen = 0; // a station may show none (no free spot, §4.3.1), but the tour shows some
  for (const label of ["Memories", "Together", "Wishes", "Zodiac", "Home"]) {
    await choose(label);
    const target = { Memories: "memories", Together: "together", Wishes: "guestbook", Zodiac: "zodiac", Home: "home" }[label]!;
    await expect.poll(() => settled(target), { timeout: 7500, interval: 50 }).toBe(true);
    if (sheetShown()) await userEvent.click(byId("world-close"));
    const shown = () => [...host.querySelectorAll("[data-world] nav button")].filter((b) => getComputedStyle(b).visibility === "visible").map(rect);
    const over = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const clash = () => {
      const chrome = [...host.querySelectorAll("[data-chrome]")].filter((c) => c.checkVisibility()).map(rect).filter((r) => r.width && r.height); // an empty status line covers nothing
      const labels = shown();
      return labels.some((a, i) => labels.slice(i + 1).some((b) => over(a, b)) || chrome.some((c) => over(a, c)));
    };
    await atRest(); // the camera has eased out of the sheet's lift
    expect(clash()).toBe(false);
    seen += shown().length;
  }
  expect(seen).toBeGreaterThan(0);
}, 150_000); // five flights in software WebGL: up to 64 s on a CI runner at 1440 px (2026-12-12), past the 60 s default

test.each([[390, 844], [820, 1180], [1440, 900]])("%i × %i: the sheet's title sits in its header row beside the close button, uncovered", async (w, h) => {
  await page.viewport(w, h);
  mount({ section: "memories" });
  await expect.poll(sheetShown).toBe(true);
  await expect.poll(() => (w < 1200 ? sheetBox().width < w || w < 768 : Math.round(sheetBox().width) === 410)).toBe(true);
  const title = host.querySelector("main h1")!;
  const box = rect(title);
  const close = rect(byId("world-close"));
  expect(box.top).toBeGreaterThanOrEqual(sheetBox().top);
  expect(box.right).toBeLessThanOrEqual(close.left); // one row: the title, then the close button
  expect(box.bottom).toBeGreaterThan(close.top);
  expect(box.top).toBeLessThan(close.bottom);
  expect(title.contains(document.elementFromPoint(box.left + 8, box.top + box.height / 2))).toBe(true); // nothing over it
});

// T5.2 step 4: walk-in rooms (Q185; design 5 §4.3.1; guest motion §8.1): a list station's room holds the first page of
// its list (the themed rooms, Home's and Zodiac's included, are T5.3 step 5: rooms.webgl.test.ts). Enter by the door
// button or a tap on the block; being inside is a history entry (`#inside`); leave by Back outside, Escape or Back; a
// menu choice leaves first, then flies.
const room = () => world()?.dataset.room;
const targets = () => [...host.querySelectorAll<HTMLButtonElement>("[data-world] [data-targets] button")];
const hint = () => host.querySelector<HTMLElement>("[data-world] [data-hint]");
const shown = (el: Element | null) => !!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
async function atScene(section: "memories" | "home") {
  history.replaceState(null, "", `/g/${section}`);
  mount({ section });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => settled(section), { timeout: 7500 }).toBe(true);
  if (sheetShown()) await userEvent.click(byId("world-close"));
}
async function walkIn() {
  await atScene("memories");
  await expect.poll(() => shown(byId("world-enter"))).toBe(true);
  await userEvent.click(byId("world-enter"));
  await expect.poll(room, { timeout: 12000 }).toBe("in");
}

test("a list station with items has a door in the station bar (named, ≥ 44 px); Home without photos has none", async () => {
  await atScene("home");
  expect(shown(byId("world-enter"))).toBe(false);
  await choose("Memories");
  await expect.poll(() => settled("memories"), { timeout: 7500 }).toBe(true);
  await userEvent.click(byId("world-close"));
  await expect.poll(() => shown(byId("world-enter"))).toBe(true);
  const door = byId("world-enter");
  expect(door.getAttribute("aria-label")).toBe("Step inside Memories");
  const box = door.getBoundingClientRect();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
});

test("the door dives in: a history entry, the glow over the cut, the items as 44 px targets, the hint; Back outside leaves", async () => {
  await atScene("memories");
  await expect.poll(() => shown(byId("world-enter"))).toBe(true);
  const glows: number[] = [];
  const watch = setInterval(() => glows.push(Number(host.querySelector<HTMLElement>("[data-world] [data-glow]")?.style.opacity || 0)), 30);
  await userEvent.click(byId("world-enter"));
  expect(location.hash).toBe("#inside");
  expect(history.state?.room).toBe(true);
  await expect.poll(room, { timeout: 12000 }).toBe("in");
  clearInterval(watch);
  await expect.poll(() => hint()?.textContent).toBe("Drag to look around · tap to open"); // on arrival; fades from 3.2 s
  expect(shown(hint())).toBe(true);
  expect(Math.max(...glows)).toBeGreaterThan(0.8); // the theme glow covers the cut
  expect(host.querySelector<HTMLElement>("[data-world] [data-glow]")!.style.opacity).toBe("0");
  expect(document.activeElement).toBe(station());
  expect(shown(byId("world-enter"))).toBe(false);
  expect(shown(byId("world-open"))).toBe(true); // the sheet stays one press away inside (boards)
  expect(byId("world-exit").getAttribute("aria-label")).toBe("Back outside");
  expect(host.querySelector("[data-world] [data-targets]")!.getAttribute("aria-label")).toBe("In this station");
  await expect.poll(() => targets().filter(shown).length).toBe(1);
  const [only] = targets();
  expect(only.textContent).toBe("[TRIP]");
  expect(only.getAttribute("aria-pressed")).toBe("false");
  const box = only.getBoundingClientRect();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await userEvent.click(byId("world-exit"));
  await expect.poll(room, { timeout: 12000 }).toBeUndefined();
  expect(location.hash).toBe("");
  expect(document.activeElement).toBe(byId("world-enter"));
  expect(targets().filter(shown)).toHaveLength(0);
});

test("Escape and the browser's Back leave the room; a reload of the room's address comes back inside", async () => {
  await walkIn();
  await userEvent.keyboard("{Escape}");
  await expect.poll(room, { timeout: 12000 }).toBeUndefined();
  expect(location.hash).toBe("");
  await userEvent.click(byId("world-enter"));
  await expect.poll(room, { timeout: 12000 }).toBe("in");
  history.back();
  await expect.poll(room, { timeout: 12000 }).toBeUndefined();
  expect(location.pathname).toBe("/g/memories");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!).downgraded).toBeUndefined();
  root!.unmount();
  host.remove();
  vi.restoreAllMocks(); // mount() spies on getContext again: a spy over the spy would recurse and fail the WebGL probe
  history.replaceState(null, "", "/g/memories#inside");
  mount({ section: "memories" });
  await expect.poll(room, { timeout: 18000 }).toBe("in");
  expect(sheetShown()).toBe(false);
}, 60_000); // two walks in and out, then a reload

test("inside, a drag turns the room and it keeps turning after release; a tap brings an item forward, again puts it back", async () => {
  await walkIn();
  const canvas = host.querySelector("canvas")!;
  const yaw = () => Number(world()!.dataset.yaw);
  const before = yaw();
  stroke(canvas, -140, 6);
  await expect.poll(yaw).not.toBe(before);
  const released = yaw();
  await new Promise((r) => setTimeout(r, 150));
  expect(yaw()).not.toBe(released); // inertia
  expect(room()).toBe("in"); // a horizontal stroke inside is a drag, never a swipe to the next station
  expect(shown(hint())).toBe(false); // the hint goes at the first drag
  const [only] = targets();
  only.focus(); // a target turned away stays focusable, and focus turns the room to it
  await expect.poll(() => shown(only), { timeout: 9000 }).toBe(true);
  await userEvent.click(only);
  expect(only.getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(only);
  expect(only.getAttribute("aria-pressed")).toBe("false");
});

test("a menu choice from inside leaves the room first, then flies", async () => {
  await walkIn();
  const both: boolean[] = [];
  const watch = new MutationObserver(() => both.push("room" in world()!.dataset && "flying" in world()!.dataset));
  watch.observe(world()!, { attributes: true });
  await choose("Together");
  await expect.poll(() => settled("together"), { timeout: 18000 }).toBe(true);
  watch.disconnect();
  expect(both.some(Boolean)).toBe(false);
  expect(room()).toBeUndefined();
  expect(location.pathname + location.hash).toBe("/g/together");
});

test("G8 over a room: the first Escape closes only G8", async () => {
  await walkIn();
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav a, #guest-nav button")].find((a) => a.textContent?.includes("Settings"))!);
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
  await new Promise((r) => setTimeout(r, 300));
  expect(room()).toBe("in");
  expect(location.hash).toBe("#inside");
});

// T5.2 step 5: World's states (design 5 §3.3, §4.3.1 States; tests 4, 5, 6, 10; E17, E26, E43; the T5.1 board checks).
const prefsNow = () => JSON.parse(localStorage.getItem("vegenus_prefs") ?? "{}");
const mode = () => document.documentElement.dataset.mode;
const said = () => host.querySelector("#guest-said")?.textContent ?? "";
// The live renderer of the canvas on the page (React Three Fiber's root for it).

const loseContext = () => host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
async function openG8() {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav li > :is(a, button)")].at(-1)!); // G8: the menu's last item
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
}
const modeRadio = (m: string) => host.querySelector<HTMLInputElement>(`#mode-${m}`)!;

test("loading: one pill where the scene will be until the first drawn frame; the door and the labels come with it", async () => {
  history.replaceState(null, "", "/g/memories");
  mount({ section: "memories" });
  await expect.poll(() => host.querySelector("[data-world-loading]")?.textContent).toBe("Loading…");
  expect(host.querySelector("[data-world-loading]")!.getAttribute("role")).toBe("status");
  expect(host.querySelector("[data-labels]")).toBeNull();
  expect(shown(host.querySelector("#world-enter"))).toBe(false);
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => host.querySelector("[data-world-loading]")).toBeNull();
  await expect.poll(() => host.querySelector("[data-labels] button")).toBeTruthy();
  await userEvent.click(byId("world-close"));
  await expect.poll(() => shown(byId("world-enter"))).toBe(true);
});

test("one live region stays mounted outside the sheet; the offline notice is written into it and shows over the open scene", async () => {
  await atScene("home");
  const region = host.querySelector<HTMLElement>("#guest-said")!;
  expect(region.getAttribute("role")).toBe("status");
  expect(region.textContent).toBe("");
  // One region for the page's messages (G8 keeps its own lines inside its dialog).
  expect([...host.querySelectorAll("[role=status]:not([data-world-loading])")].filter((e) => !e.closest("dialog"))).toHaveLength(1);
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  await expect.poll(said).toBe("You’re offline. Reconnect to continue.");
  expect(host.querySelector("#guest-said")).toBe(region); // the same region, written into
  expect(shown(region)).toBe(true); // the sheet is closed: the notice is not inside it
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(said).toBe("");
});

test("offline in the Wishes sheet: Send is aria-disabled, a press sends and erases nothing; back online it works", async () => {
  history.replaceState(null, "", "/g/guestbook");
  mount({ section: "guestbook" });
  await expect.poll(sheetShown, { timeout: 18000 }).toBe(true);
  await userEvent.click([...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent === "Leave a wish")!);
  await expect.poll(() => host.querySelector("dialog[open] #wish-name")).toBeTruthy();
  await userEvent.fill(host.querySelector<HTMLInputElement>("#wish-name")!, "[GUEST]");
  await userEvent.fill(host.querySelector<HTMLTextAreaElement>("#wish-body")!, "[MESSAGE]");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  const send = () => [...host.querySelectorAll<HTMLButtonElement>("dialog[open] button[type=submit]")][0];
  await expect.poll(() => send().getAttribute("aria-disabled")).toBe("true");
  send().click(); // the press itself: Playwright would wait for an aria-disabled button to be enabled
  expect(posted.filter((u) => u === "/api/guest/wish")).toHaveLength(0);
  expect(host.querySelector<HTMLInputElement>("#wish-name")!.value).toBe("[GUEST]");
  expect(host.querySelector<HTMLTextAreaElement>("#wish-body")!.value).toBe("[MESSAGE]");
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(() => send().getAttribute("aria-disabled")).toBeNull();
});

test("context lost with the sheet closed: the station's sheet opens with its heading focused; restored within 3 s the scene returns under it, nothing announced", async () => {
  await atScene("home");
  const ext = loseContext();
  ext.loseContext();
  await expect.poll(sheetShown).toBe(true);
  await expect.poll(() => document.activeElement).toBe(mainHeading());
  ext.restoreContext();
  await expect.poll(live, { timeout: 9000 }).toBe(true);
  await new Promise((r) => setTimeout(r, 3500));
  expect(mode()).toBe("world");
  expect(sheetShown()).toBe(true);
  expect(said()).toBe("");
  expect(prefsNow().downgraded).toBeUndefined();
});

test("a context never restored settles on Static after 3 s: G3 stays G3 with its focused control, announced once, G8 selects Static with all three enabled", async () => {
  history.replaceState(null, "", `/g/memories/${M1}`);
  mount({ section: "memories", item: M1 });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => sheetShown() && !!host.querySelector("main a[href='/g/memories']"), { timeout: 12000 }).toBe(true);
  const back = host.querySelector<HTMLAnchorElement>("main a[href='/g/memories']")!;
  back.focus();
  loseContext().loseContext();
  await expect.poll(mode, { timeout: 18000 }).toBe("static");
  expect(prefsNow().downgraded).toBe("static");
  expect(host.querySelector("main a[href='/g/memories']")).toBe(back); // the same view, not rebuilt
  expect(document.activeElement).toBe(back);
  expect(location.pathname).toBe(`/g/memories/${M1}`);
  expect(host.querySelector("canvas")).toBeNull();
  await expect.poll(said).toBe("Switched to a lighter view.");
  await openG8();
  expect(modeRadio("static").checked).toBe(true);
  expect(["world", "page", "static"].map((m) => modeRadio(m).disabled)).toEqual([false, false, false]);
});

test("a downgrade keeps the wish being written: the open form, its words and the focused field", async () => {
  history.replaceState(null, "", "/g/guestbook");
  mount({ section: "guestbook" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(sheetShown, { timeout: 18000 }).toBe(true);
  await userEvent.click([...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent === "Leave a wish")!);
  await expect.poll(() => host.querySelector("dialog[open] #wish-body")).toBeTruthy();
  await userEvent.fill(host.querySelector<HTMLTextAreaElement>("#wish-body")!, "[MESSAGE]");
  const body = host.querySelector<HTMLTextAreaElement>("#wish-body")!;
  body.focus();
  loseContext().loseContext();
  await expect.poll(mode, { timeout: 18000 }).toBe("static");
  expect(host.querySelector("dialog[open] #wish-body")).toBe(body);
  expect(body.value).toBe("[MESSAGE]");
  expect(document.activeElement).toBe(body);
});

test("test 4, E43: a slow World lowers nothing below DPR 1 and steps down once to Page, remembered and announced; G8 selects Page", { timeout: 90_000 }, async () => {
  health.real = true;
  await atScene("home");
  const gl = renderer();
  const render = gl.render;
  gl.render = (...args) => {
    for (const start = performance.now(); performance.now() - start < 45; ); // a slow phone: every frame takes 45 ms
    return render.apply(gl, args);
  };
  const order = ["Memories", "Together", "Wishes", "Zodiac", "Home"];
  for (let i = 0; i < 40 && mode() === "world"; i++) {
    await choose(order[i % order.length]);
    await new Promise((r) => setTimeout(r, 1400));
  }
  expect(mode()).toBe("page");
  expect(document.activeElement).toBe(host.querySelector("main h1")); // a World-only control that had focus is gone: the heading takes it
  expect(prefsNow().downgraded).toBe("page");
  await expect.poll(said).toBe("Switched to a lighter view.");
  await openG8();
  expect(modeRadio("page").checked).toBe(true);
  expect(["world", "page", "static"].map((m) => modeRadio(m).disabled)).toEqual([false, false, false]);
});

test("a room that fails to load returns to the station: the read failure with Try again, focus on the door; Try again walks in", async () => {
  failList = true;
  await atScene("memories");
  await expect.poll(() => shown(byId("world-enter"))).toBe(true); // a room that could not be read yet still has its door
  await userEvent.click(byId("world-enter"));
  await expect.poll(said, { timeout: 12000 }).toBe("Couldn’t load this. Try again.");
  await expect.poll(room, { timeout: 12000 }).toBeUndefined();
  expect(location.hash).toBe("");
  expect(document.activeElement).toBe(byId("world-enter"));
  failList = false;
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-retry")!);
  await expect.poll(room, { timeout: 18000 }).toBe("in");
  expect(said()).toBe("");
});

test("no WebGL, or Reduce motion, with World chosen: no renderer is created and G8 gives the rule's reason", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, motion: "full", mode: "world" }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: "home" }));
  await expect.poll(mode).toBe("static");
  await new Promise((r) => setTimeout(r, 500));
  expect(host.querySelector("canvas")).toBeNull();
  await openG8();
  expect(modeRadio("world").disabled).toBe(true);
  expect(host.querySelector("dialog[open]")!.textContent).toContain("3D isn't available on this device.");
});

test("test 6, E26: ten World ↔ Page switches keep the route, the open sheet and the language; the scene's memory is as after one; old contexts are released", { timeout: 120_000 }, async () => {
  const renderers: THREE.WebGLRenderer[] = [];
  const watch = setInterval(() => {
    const gl = host.querySelector("canvas") && renderer();
    if (gl && !renderers.includes(gl)) renderers.push(gl);
  }, 20);
  history.replaceState(null, "", "/g/memories");
  mount({ section: "memories" }, { lang: "vi" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(sheetShown, { timeout: 12000 }).toBe(true);
  await new Promise((r) => setTimeout(r, 500));
  const first = { ...renderers[0].info.memory };
  for (let i = 0; i < 10; i++) {
    await openG8();
    await userEvent.click(modeRadio(i % 2 ? "world" : "page"));
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
    await expect.poll(live, { timeout: 15000 }).toBe(true);
  }
  expect(mode()).toBe("world");
  await new Promise((r) => setTimeout(r, 500));
  clearInterval(watch);
  expect(location.pathname).toBe("/g/memories");
  expect(sheetShown()).toBe(true);
  expect(document.documentElement.lang).toBe("vi");
  expect(host.querySelectorAll("canvas")).toHaveLength(1);
  const worlds = renderers.filter((gl) => gl.domElement.closest("[data-world]"));
  expect(worlds.length).toBeGreaterThanOrEqual(5); // a new renderer for each World
  expect(worlds.at(-1)!.info.memory).toEqual(first);
  expect(renderers.slice(0, -1).every((r) => r.getContext().isContextLost())).toBe(true);
});

test("test 10: in World every section's content reaches the accessibility tree through its sheet; the canvas is hidden from it", async () => {
  await atScene("home");
  expect(host.querySelector("canvas")!.closest("[aria-hidden='true']")).toBeTruthy();
  for (const [label, heading, list] of [["Memories", "Memories", true], ["Together", "Together", false], ["Wishes", "Wishes", true], ["Zodiac", "Zodiac", false], ["Home", null, false]] as const) {
    await choose(label);
    // A list station opens its own sheet on arrival (design 5 §4.3.1); pressing open there would race that arrival.
    if (!list) await userEvent.click(byId("world-open"));
    await expect.poll(sheetShown, { timeout: 15000 }).toBe(true);
    const main = host.querySelector("main")!;
    expect(main.closest("[aria-hidden='true'], [inert]")).toBeNull();
    if (heading) expect(mainHeading()?.textContent).toContain(heading);
    expect(main.textContent!.length).toBeGreaterThan(10);
    await userEvent.click(byId("world-close"));
  }
}, 60_000);

test("after a downgrade, on the page the menu changes the page and focuses its heading, the current section too", async () => {
  await atScene("home");
  loseContext().loseContext();
  await expect.poll(mode, { timeout: 18000 }).toBe("static");
  await choose("Memories");
  await expect.poll(() => location.pathname).toBe("/g/memories");
  await expect.poll(() => document.activeElement).toBe(mainHeading());
  expect(mainHeading()!.textContent).toContain("Memories");
  byId("guest-menu").focus();
  await choose("Memories");
  await expect.poll(() => document.activeElement).toBe(mainHeading());
});

test("Reduce motion turned on during a World visit: World steps down to Static at once, route and focus kept", async () => {
  await atScene("home");
  await choose("Together");
  await openG8();
  await userEvent.click(host.querySelector<HTMLInputElement>("#reduce-motion")!);
  await expect.poll(mode).toBe("static");
  expect(host.querySelector("canvas")).toBeNull();
  expect(location.pathname).toBe("/g/together");
  expect(document.activeElement).toBe(host.querySelector("#reduce-motion"));
  expect(host.querySelector<HTMLInputElement>("#mode-world")!.disabled).toBe(true);
});

// Review fixes (T5.2 review): doorway hangs, a stale Try again, the dive at the wrong station, gestures across a
// re-render, a pending sheet over a dive, Back during a dive.
test("a station with no room, or a room with nothing in it, never holds in the doorway: the address leaves #inside", async () => {
  history.replaceState(null, "", "/g/home#inside");
  mount({ section: "home" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => location.hash).toBe("");
  expect(room()).toBeUndefined();
  expect(host.querySelector("[data-world-loading]")).toBeNull();
  root!.unmount();
  host.remove();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/g/guestbook#inside"); // no wishes yet: an empty room
  mount({ section: "guestbook" });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await expect.poll(() => location.hash, { timeout: 12000 }).toBe("");
  await new Promise((r) => setTimeout(r, 300));
  expect(room()).toBeUndefined();
  expect(host.querySelector("[data-world-loading]")).toBeNull();
}, 60_000);

test("the read failure and Try again go when the guest moves to another station", async () => {
  failList = true;
  await atScene("memories");
  await userEvent.click(byId("world-enter"));
  await expect.poll(said, { timeout: 12000 }).toBe("Couldn’t load this. Try again.");
  await choose("Home");
  await expect.poll(said).toBe("");
  expect(host.querySelector("#guest-retry")).toBeNull();
});

test("Back to another station's room flies there first, then dives (never a dive at the station it leaves)", async () => {
  await walkIn();
  await choose("Together");
  await expect.poll(() => settled("together"), { timeout: 18000 }).toBe(true);
  if (sheetShown()) await userEvent.click(byId("world-close"));
  const wrong: string[] = [];
  const watch = new MutationObserver(() => {
    const d = world()!.dataset;
    if ("room" in d && (d.at !== "memories" || "flying" in d)) wrong.push(`${d.room} at ${d.at}${"flying" in d ? " flying" : ""}`);
  });
  watch.observe(world()!, { attributes: true });
  history.back();
  await expect.poll(room, { timeout: 18000 }).toBe("in");
  watch.disconnect();
  expect(location.pathname + location.hash).toBe("/g/memories#inside");
  expect(wrong).toEqual([]);
}, 60_000);

test("a drag survives a re-render mid-stroke: it still turns the room and comes to rest", async () => {
  await walkIn();
  const canvas = host.querySelector("canvas")!;
  const r = canvas.getBoundingClientRect();
  const at = (type: string, x: number) =>
    canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, isPrimary: true, pointerType: "touch", clientX: x, clientY: r.top + r.height / 2 }));
  const yaw = () => Number(world()!.dataset.yaw);
  const before = yaw();
  await expect.poll(hint).toBeTruthy();
  at("pointerdown", 200);
  hint()!.dispatchEvent(new AnimationEvent("animationend", { bubbles: true })); // the hint ends while the finger is down
  await expect.poll(hint).toBeNull(); // the scene has re-rendered
  at("pointermove", 120);
  at("pointerup", 120);
  await expect.poll(() => yaw() - before).toBeGreaterThan(0.5); // 80 px to the left: a fifth of a turn, and its inertia
  const frames = () => renderer()!.info.render.frame;
  await expect.poll(() => { const a = frames(); return new Promise((done) => setTimeout(() => done(frames() === a), 500)); }, { timeout: 24000 }).toBe(true); // at rest: no more frames
});

test("the door during a flight: the room is entered on arrival and the list's sheet does not open over it", async () => {
  await atScene("home");
  await choose("Memories");
  // Pressed in the same task that sees the flight: a slow host may land the flight (and Memories' sheet) before a
  // Playwright click passes its checks. The card fades while flying (it stays for a focused button), so the door is
  // reached as a keyboard user reaches it: present, not necessarily painted.
  await expect.poll(() => (!byId("world-enter").hidden && "flying" in (world()?.dataset ?? {}) ? (byId("world-enter").click(), true) : false), { timeout: 9000 }).toBe(true);
  await expect.poll(room, { timeout: 18000 }).toBe("in");
  await new Promise((r) => setTimeout(r, 300));
  expect(sheetShown()).toBe(false);
  expect(world()!.dataset.at).toBe("memories");
});

test("Back during the dive turns back from where it is", async () => {
  await atScene("memories");
  await expect.poll(() => shown(byId("world-enter"))).toBe(true);
  await userEvent.click(byId("world-enter"));
  await expect.poll(room).toBe("diving");
  history.back();
  await expect.poll(room, { timeout: 12000 }).toBeUndefined();
  expect(location.hash).toBe("");
});

test("the door instead of Try again: once the room reads, the failure line is gone", async () => {
  failList = true;
  await atScene("memories");
  await userEvent.click(byId("world-enter"));
  await expect.poll(said, { timeout: 12000 }).toBe("Couldn’t load this. Try again.");
  failList = false;
  await userEvent.click(byId("world-enter"));
  await expect.poll(room, { timeout: 18000 }).toBe("in");
  expect(said()).toBe("");
});

test("access gone in World (a 404 on a read): the notice is the plain page, not a sheet over the scene", async () => {
  goneList = true;
  history.replaceState(null, "", "/g/memories");
  mount({ section: "memories" }); // World chosen: without the fix the notice showed as World's sheet (`data-mode="world"`)
  await expect.poll(() => host.querySelector("main h1")?.textContent, { timeout: 18000 }).toBe("Access is no longer available.");
  expect(document.documentElement.dataset.mode).not.toBe("world");
  expect(getComputedStyle(host.querySelector("main")!.parentElement!).position).not.toBe("fixed");
  expect(host.querySelector("canvas")).toBeNull();
});

test("offline after a downgrade: the offline notice joins the downgrade line, and back online the line and its way to G8 are still there", async () => {
  await atScene("home");
  loseContext().loseContext();
  await expect.poll(mode, { timeout: 18000 }).toBe("static");
  await expect.poll(said).toBe("Switched to a lighter view.");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  await expect.poll(() => host.textContent).toContain("You’re offline. Reconnect to continue.");
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(() => host.textContent?.includes("You’re offline")).toBe(false);
  expect(said()).toBe("Switched to a lighter view.");
  expect(shown(host.querySelector("#guest-lighter"))).toBe(true);
});
