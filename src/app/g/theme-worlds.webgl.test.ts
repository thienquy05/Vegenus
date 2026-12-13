/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { _roots } from "@react-three/fiber";
import * as THREE from "three";
import { GuestApp } from "./guest-app";
import { WORLDS } from "./three/worlds";

// T5.3 step 1 (design 5 §4.3.1, Q185): each theme's world on its own rail, built from the approved round-4 boards.
// Design 5 test 11 at every station in every theme; a theme change releases the old world; T5.2's core flows in all
// four themes. Software WebGL here (the probe's performance-caveat check relaxed). Placeholder data only.
// The idle time is 0 (no motion of the world's own after an input) except where a test sets it.
const health = vi.hoisted(() => ({ real: false, idle: 0 }));
vi.mock("./three/monitor", async (original) => {
  const m = await original<typeof import("./three/monitor")>();
  return {
    ...m,
    get IDLE_MS() {
      return health.idle;
    },
    createSampler: () => { const real = m.createSampler(); return { add: (ms: number) => health.real && real.add(ms), clear: real.clear }; },
  };
});

const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"] as const;
type Theme = (typeof THEMES)[number];
const ALL = ["home", "memories", "together", "guestbook", "zodiac"] as const;
const LABEL = { home: "Home", memories: "Memories", together: "Together", guestbook: "Wishes", zodiac: "Zodiac" } as const;
const M1 = "00000000-0000-0000-0000-0000000000b1";
const ALBUM = {
  id: M1, kind: "memory", lang: "en", title: "[TRIP]", body: "[MESSAGE]", lang_alt: null, title_alt: null, body_alt: null,
  event_date: "2024-06-01", date_precision: "month", sort_order: 1, media: [],
};

let root: Root | null = null;
let host: HTMLElement;
function mount(theme: Theme, { section = "home", sections = [...ALL], zodiac }: { section?: (typeof ALL)[number]; sections?: string[]; zodiac?: GuestSummary["zodiac"] } = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const answer =
        url === "/api/guest/list" ? { items: [ALBUM] } : url === "/api/guest/item" ? { item: ALBUM } : url === "/api/guest/media" ? { urls: {} } : url === "/api/guest/wishes" ? { entries: [] } : {};
      return new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  const summary: GuestSummary = {
    theme, default_lang: "en", sections, names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC", languages_ready: ["en", "vi"], copy: {}, home: null, zodiac,
  };
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, motion: "full", mode: "world" }));
  history.replaceState(null, "", `/g/${section}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary, section }));
}
beforeEach(async () => {
  await page.viewport(390, 844);
});
afterEach(() => {
  health.real = false;
  health.idle = 0;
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
const built = () => store().scene.getObjectByName("world");
const stationsBuilt = () => built()!.children.filter((c) => c.name.startsWith("station:"));
async function choose(label: string) {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav a")].find((a) => a.textContent?.includes(label))!);
}
async function openG8() {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav li > :is(a, button)")].at(-1)!);
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
}
async function pickTheme(theme: Theme) {
  await openG8();
  await userEvent.click(host.querySelector<HTMLInputElement>(`input[type=radio][value="${theme}"]`)!);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
  await expect.poll(() => built()?.userData.theme, { timeout: 15000 }).toBe(theme);
}

// Design 5 test 11: texture memory is the sum of width × height × 4 bytes (× 4/3 with mipmaps) over the textures the
// scene uses, since renderer.info counts textures but not bytes; every texture at most 1024 px.
function textures(scene: THREE.Scene) {
  const found = new Set<THREE.Texture>();
  if (scene.environment) found.add(scene.environment);
  scene.traverse((o) => {
    const materials = ((o as THREE.Mesh).material ? [(o as THREE.Mesh).material].flat() : []) as THREE.Material[];
    for (const m of materials) for (const value of Object.values(m)) if (value instanceof THREE.Texture) found.add(value);
  });
  return [...found].map((t) => {
    const image = t.image as { width?: number; height?: number } | undefined;
    const [w, h] = [image?.width ?? 0, image?.height ?? 0];
    return { w, h, bytes: w * h * 4 * (t.generateMipmaps ? 4 / 3 : 1) };
  });
}

describe.each(THEMES)("%s", (theme) => {
  test("World builds the theme's world: one station per enabled section on the theme's stops, the dome at Zodiac", async () => {
    mount(theme);
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    expect(built()?.userData.theme).toBe(theme);
    expect(built()?.getObjectByName(`courier:${theme}`)?.visible).toBe(false);
    const stations = stationsBuilt();
    expect(stations.map((s) => s.name)).toEqual(ALL.map((id) => `station:${id}`));
    stations.forEach((s, i) => expect(s.position.toArray()).toEqual(WORLDS[theme].stops[i]));
    expect(stations.at(-1)!.getObjectByName("dome")).toBeTruthy();
  });

  test("the Zodiac dial and key light use night tokens, with an open setting for Elegant", async () => {
    mount(theme);
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    const themed = document.body.appendChild(document.createElement("div"));
    themed.dataset.theme = theme;
    const night = themed.appendChild(document.createElement("div"));
    night.dataset.surface = "night";
    const token = (name: string) => new THREE.Color(getComputedStyle(night).getPropertyValue(name).trim()).getHexString();
    const [bg, text] = [token("--bg"), token("--text")];
    themed.remove();
    const base = stationsBuilt().at(-1)!.getObjectByName("dome")!.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    if (theme === "d_elegant") expect(base).toBeInstanceOf(THREE.Group);
    else expect(base.material.color.getHexString()).toBe(bg);
    if (theme !== "b_cosmic") expect(store().scene.getObjectsByProperty("type", "DirectionalLight").map((l) => (l as THREE.DirectionalLight).color.getHexString())).toEqual([text]);
  });

  test("any subset keeps Home first on the theme's first stops, 26-32 units apart; no Zodiac, no dome", async () => {
    mount(theme, { sections: ["home", "together", "guestbook"] });
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    const stations = stationsBuilt();
    expect(stations.map((s) => s.name)).toEqual(["station:home", "station:together", "station:guestbook"]);
    stations.forEach((s, i) => expect(s.position.toArray()).toEqual(WORLDS[theme].stops[i]));
    expect(built()!.getObjectByName("dome")).toBeUndefined();
    await choose("Wishes");
    await expect.poll(() => settled("guestbook"), { timeout: 12000 }).toBe(true);
  });

  test("test 11 at every station: at most 150 draw calls, 300 k triangles and 64 MB of textures of at most 1024 px", { timeout: 120_000 }, async () => {
    mount(theme);
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    for (const id of ALL) {
      if (id !== "home") await choose(LABEL[id]);
      await expect.poll(() => settled(id), { timeout: 12000 }).toBe(true);
      await atRest();
      const { calls, triangles } = renderer().info.render;
      const used = textures(store().scene);
      expect(calls, `${id} draw calls`).toBeLessThanOrEqual(150);
      expect(calls, `${id} draws the world`).toBeGreaterThan(20);
      expect(triangles, `${id} triangles`).toBeLessThanOrEqual(300_000);
      expect(used.reduce((sum, t) => sum + t.bytes, 0), `${id} texture bytes`).toBeLessThanOrEqual(64 * 2 ** 20);
      expect(Math.max(...used.map((t) => Math.max(t.w, t.h))), `${id} largest texture`).toBeLessThanOrEqual(1024);
    }
  });

  test("T5.2 in this theme: a swipe moves one station, a label goes there, the door dives into Memories and Back outside leaves", { timeout: 90_000 }, async () => {
    mount(theme);
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    await expect.poll(() => settled("home"), { timeout: 12000 }).toBe(true);
    const canvas = host.querySelector("canvas")!;
    const r = canvas.getBoundingClientRect();
    const at = (type: string, x: number) =>
      canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, pointerType: "touch", clientX: r.left + r.width / 2 + x, clientY: r.top + r.height / 3 }));
    at("pointerdown", 0);
    at("pointermove", -60);
    at("pointerup", -120);
    await expect.poll(() => location.pathname).toBe("/g/memories");
    await expect.poll(() => settled("memories"), { timeout: 12000 }).toBe(true);
    await userEvent.click(host.querySelector<HTMLButtonElement>("#world-close")!);
    await expect.poll(() => host.querySelector<HTMLButtonElement>("#world-enter")?.checkVisibility()).toBe(true);
    await userEvent.click(host.querySelector<HTMLButtonElement>("#world-enter")!);
    await expect.poll(() => world()?.dataset.room, { timeout: 12000 }).toBe("in");
    await userEvent.click(host.querySelector<HTMLButtonElement>("#world-exit")!);
    await expect.poll(() => world()?.dataset.room, { timeout: 12000 }).toBeUndefined();
    await atRest();
    // A label that finds no free spot beside its landmark is not shown (design 5 §4.3.1); at least one finds one here,
    // and it does its job: the current station's opens its sheet, the next one's goes there.
    const shown = [...host.querySelectorAll<HTMLButtonElement>("[data-labels] button")].filter((b) => b.style.visibility !== "hidden");
    expect(shown.length, "a station label is shown").toBeGreaterThan(0);
    const [label] = shown;
    await userEvent.click(label);
    if (label.textContent === "Memories") await expect.poll(() => !!host.querySelector("main")?.checkVisibility()).toBe(true);
    else await expect.poll(() => settled("together"), { timeout: 12000 }).toBe(true);
  });
});

test("the world's own motion (birds, drift, the Home motif) runs while the guest is active and rests after the idle time", { timeout: 60_000 }, async () => {
  // Frame counts, not frame rates: software WebGL under load may draw only a few frames a second.
  health.idle = 3000;
  mount("a_dreamy");
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  const frame = () => renderer().info.render.frame;
  const a = frame();
  await expect.poll(frame, { timeout: 15000 }).toBeGreaterThan(a + 3); // frames keep coming while awake
  await atRest(); // within the idle time plus the ease to rest
  const b = frame();
  await new Promise((r) => setTimeout(r, 1000));
  expect(frame()).toBe(b);
  host.querySelector("canvas")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await expect.poll(frame, { timeout: 15000 }).toBeGreaterThan(b + 3); // an input wakes it
});

test("a theme change releases the old world: after A → B → C → D → A the scene's memory is as after the first A", { timeout: 120_000 }, async () => {
  mount("a_dreamy");
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await atRest();
  const first = { ...renderer().info.memory };
  for (const theme of [...THEMES.slice(1), THEMES[0]]) await pickTheme(theme);
  await atRest();
  expect(renderer().info.memory).toEqual(first);
});

test("test 13 in World: no opaque element covers the scene outside the chrome, and the scene is not blank", async () => {
  mount("a_dreamy");
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await atRest();
  const canvas = host.querySelector("canvas")!;
  const chrome = [...document.querySelectorAll("[data-chrome], #guest-menu, [data-labels] button")].map((c) => c.getBoundingClientRect());
  for (let y = 40; y < innerHeight; y += 80)
    for (let x = 20; x < innerWidth; x += 70) {
      if (chrome.some((c) => x >= c.left && x <= c.right && y >= c.top && y <= c.bottom)) continue;
      const stack = document.elementsFromPoint(x, y);
      const above = stack.slice(0, stack.indexOf(canvas));
      expect(stack, `the canvas at ${x},${y}`).toContain(canvas);
      for (const el of above) {
        const bg = getComputedStyle(el).backgroundColor;
        const parts = bg.match(/[\d.]+/g)?.map(Number) ?? [];
        const alpha = bg === "transparent" ? 0 : parts.length === 4 ? parts[3] : 1;
        expect(alpha, `${el.tagName}.${el.className} over the scene at ${x},${y}`).toBeLessThan(0.5);
      }
    }
  const { gl, scene, camera } = store();
  gl.render(scene, camera);
  const ctx = gl.getContext();
  const pixels = new Uint8Array(4 * 64 * 64);
  ctx.readPixels(ctx.drawingBufferWidth / 2 - 32, ctx.drawingBufferHeight / 2 - 32, 64, 64, ctx.RGBA, ctx.UNSIGNED_BYTE, pixels);
  expect(new Set(pixels.filter((_, i) => i % 4 === 1)).size, "colours drawn in the middle of the scene").toBeGreaterThan(8);
});

// T5.3 step 2 (design 5 §5.1, Q179, Q185): the Zodiac station's wheel lights the partners' signs from the page summary,
// which holds the published snapshots only, and joins two signs with the constellation line. Placeholder signs.
const partner = (slot: number, western_sign: number, vn_year: number | null) => ({ slot, label: `[PARTNER_${slot}]`, calc_version: 1, western_sign, vn_year, details: null });
const PAIR = [partner(1, 4, 38), partner(2, 9, 43)]; // Leo and Capricorn; Vietnamese 38 % 12 = 2 (Dần), 43 % 12 = 7 (Mùi)
const dome = () => built()?.getObjectByName("dome");
const lit = () => {
  const found: number[] = [];
  dome()?.traverse((o) => o.name.startsWith("sign:") && o.visible && found.push(Number(o.name.slice(5))));
  return found;
};
const bond = () => dome()?.getObjectByName("bond")?.visible;

describe.each(THEMES)("%s", (theme) => {
  test("both signs light up, with a connector only on dial themes", async () => {
    mount(theme, { section: "zodiac", zodiac: { default_system: "western", partners: PAIR } });
    await expect.poll(live, { timeout: 15000 }).toBe(true);
    expect(lit()).toEqual([4, 9]);
    expect(bond()).toBe(theme !== "d_elegant");
  });
});

test("the wheel follows the system: the page's default, then the guest's choice in the sheet", { timeout: 60_000 }, async () => {
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "vietnamese", partners: PAIR } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  expect(lit()).toEqual([2, 7]);
  await expect.poll(() => settled("zodiac"), { timeout: 15000 }).toBe(true);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#world-open")!);
  await expect.poll(() => host.querySelector("#z2-western")).toBeTruthy();
  await userEvent.click(host.querySelector<HTMLButtonElement>("#z2-western")!);
  await expect.poll(lit).toEqual([4, 9]);
  expect(bond()).toBe(true);
});

test("one published partner lights one sign and no line; a hidden animal keeps the wheel Western", async () => {
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "vietnamese", partners: [partner(1, 4, null)] } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  expect(lit()).toEqual([4]);
  expect(bond()).toBe(false);
});

test("none published (E57): the wheel lights nothing and draws no line", async () => {
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "western", partners: [] } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  expect(dome()).toBeTruthy();
  expect(lit()).toEqual([]);
  expect(bond()).toBe(false);
});

test("both partners on one sign: the sign is lit, and no line loops back on itself", async () => {
  mount("a_dreamy", { section: "zodiac", zodiac: { default_system: "western", partners: [partner(1, 4, 38), partner(2, 4, 43)] } });
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  expect(lit()).toEqual([4, 4]);
  expect(bond()).toBe(false);
});


// T5.4: the phone readout (design 5 test 11 on the test phones). This project builds as a preview (vitest.config.mts
// defines VEGENUS_PREVIEW), so `?stats` alone decides; production builds never set it (three/stats.test.ts).
const readout = () => host.querySelector<HTMLOutputElement>("output[data-stats]");
test("with ?stats a preview build shows the frame rate, draw calls, triangles, texture memory and density", async () => {
  mount("b_cosmic");
  history.replaceState(null, "", "/g/home?stats"); // read when World mounts, after the idle probe
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await choose("Memories"); // a flight, so frames are drawn while the readout counts
  await expect.poll(() => readout()?.textContent ?? "", { timeout: 15000 }).toMatch(/\b[1-9]\d* fps\b/);
  const text = readout()!.textContent!;
  expect(text).toMatch(/\b[1-9]\d* calls\b/); // none of these is zero in a drawn world (Cosmic has a PMREM environment)
  expect(text).toMatch(/\b(?!0\.0k)\d+\.\dk tris\b/);
  expect(text).toMatch(/\b(?!0\.0 MB)\d+\.\d MB tex\b/);
  expect(text).toMatch(/\bdpr \d(\.\d+)?\b/);
  expect(readout()!.getAttribute("aria-hidden")).toBe("true"); // a measuring aid, not page content
});

test("without ?stats there is no readout", async () => {
  mount("b_cosmic");
  await expect.poll(live, { timeout: 15000 }).toBe(true);
  await atRest();
  expect(readout()).toBeNull();
});
