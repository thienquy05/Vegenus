/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";
import * as THREE from "three";
import { cdp, page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import a from "../../../themes/a_dreamy/scene.json";
import b from "../../../themes/b_cosmic/scene.json";
import c from "../../../themes/c_cozy/scene.json";
import d from "../../../themes/d_elegant/scene.json";
import { GuestApp } from "./guest-app";

// T4.3: the guest page with its real 3D layer (3D approach §3.3, §4.2): the Home motif and the G2/G5 header bands with
// their 2D Static versions, the runtime downgrade and context loss as the guest sees them, mode switching (test 6),
// budgets (test 11) and tests 10, 12, 13 on the real Views. Software WebGL here, so the probe's performance-caveat check is relaxed. Placeholder data only.
const word = (en: string, vi: string) => ({ en, vi });
const SUMMARY: GuestSummary = {
  theme: "b_cosmic",
  default_lang: "en",
  sections: ["home", "memories", "guestbook"],
  names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "UTC",
  languages_ready: ["en", "vi"],
  copy: { "home.greeting": word("Hello.", "Xin chào.") },
  home: { lang: "en", body: "[NOTE]", lang_alt: null, body_alt: null, start_date: "2020-02-29", picks: [] },
};

let root: Root | null = null;
let host: HTMLElement;
function mount(section: Parameters<typeof GuestApp>[0]["section"] = "home", prefs: object = {}) {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ urls: {}, items: [], wishes: [] }), { status: 200 })));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, motion: "full", ...prefs }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section }));
}
afterEach(async () => {
  await page.viewport(414, 896); // Vitest's default; one test walks the three sizes
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
});
const mode = () => document.documentElement.dataset.mode;
const live = () => document.documentElement.dataset.scene === "live";
const said = () => host.querySelector("#guest-said")?.textContent ?? "";

test("a context that is never restored steps down to Static once: announced, remembered, and never back up in the visit", async () => {
  mount();
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext();
  await expect.poll(mode, { timeout: 5000 }).toBe("static");
  expect(host.querySelector("canvas")).toBeNull();
  expect(host.querySelector("h1")?.textContent).toContain("[PARTNER_A]"); // the content never left
  await expect.poll(said).toBe("Switched to a lighter view.");
  expect(host.querySelectorAll("#guest-said")).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ downgraded: true });
  await new Promise((r) => setTimeout(r, 1000));
  expect(mode()).toBe("static"); // never automatically up
  // The announcement links to G8, where the guest may choose Page again (a newer pick clears the cap).
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-lighter")!);
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  expect(host.querySelector<HTMLInputElement>("#mode-static")!.checked).toBe(true);
  expect(host.querySelector<HTMLInputElement>("#mode-page")!.disabled).toBe(false);
});

const SCENES = { a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d } as const;
const THEMES = Object.keys(SCENES) as (keyof typeof SCENES)[];
const SECTIONS = [["home", "hero"], ["memories", "band"], ["guestbook", "band"]] as const;
const box = () => host.querySelector<HTMLElement>("main [data-motif]")!;
const still = () => box().querySelector("svg")!;
const shown = (el: Element) => getComputedStyle(el).visibility === "visible";

// Every render of the shared renderer, with what it drew: the scene, draw calls and triangles of that call.
type Drawn = { scene: THREE.Object3D; calls: number; triangles: number; renderer: THREE.WebGLRenderer; camera: THREE.Camera };
let drawn: Drawn[] = [];
function watchRenders() {
  drawn = [];
  // three.js calls a scene's onAfterRender at the end of each render (its objects get it too, so only scenes count).
  vi.spyOn(THREE.Object3D.prototype, "onAfterRender").mockImplementation(function (this: THREE.Object3D, renderer: THREE.WebGLRenderer, _: unknown, camera: THREE.Camera) {
    if ((this as THREE.Scene).isScene) drawn.push({ scene: this, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, renderer, camera });
  });
}
const colorsIn = (scene: THREE.Object3D) => {
  const found = new Set<string>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as (THREE.Material & { color?: THREE.Color; uniforms?: Record<string, { value: unknown }> }) | undefined;
    for (const material of [m].flat()) {
      if (material?.color) found.add(material.color.getHexString());
      for (const u of Object.values(material?.uniforms ?? {})) if (u.value instanceof THREE.Color) found.add(u.value.getHexString());
    }
  });
  return found;
};
// How far the motif's solid parts (meshes and lines) reach in its View, in clip space: above 1 is cut off at the box
// edge. Particles and additive glows are soft and may run past it.
const reach = ({ scene, camera }: Drawn) => {
  let most = 0;
  const v = new THREE.Vector3();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!(o as THREE.Mesh).isMesh && !(o as THREE.LineSegments).isLineSegments) return;
    if (!material || material.blending === THREE.AdditiveBlending) return;
    const position = (o as THREE.Mesh).geometry.getAttribute("position");
    for (let n = 0; n < position.count; n++) {
      v.fromBufferAttribute(position, n).applyMatrix4(o.matrixWorld).project(camera);
      most = Math.max(most, Math.abs(v.x), Math.abs(v.y));
    }
  });
  return most;
};
// A token's colour as three.js holds it: resolved by the browser (any CSS colour form), alpha dropped.
const token = (name: string) => {
  const probe = document.createElement("i");
  probe.style.color = `var(${name})`;
  host.append(probe);
  const [r, g, bl] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
  probe.remove();
  return new THREE.Color().setRGB(r / 255, g / 255, bl / 255, THREE.SRGBColorSpace).getHexString();
};

describe.each(THEMES)("%s", (theme) => {
  test.each(SECTIONS)("Page, %s: the theme's motif draws in its %s box; the 2D art hides only while the scene is live", async (section, kind) => {
    watchRenders();
    const errors = vi.spyOn(console, "error"); // three.js only logs a shader that fails to compile
    onTestFinished(() => expect(errors.mock.calls.flat().join(" ")).not.toContain("THREE.WebGLProgram"));
    mount(section, { theme });
    await expect.poll(live, { timeout: 5000 }).toBe(true);
    expect(box().dataset.motif).toBe(SCENES[theme].motif);
    expect(box().dataset.kind).toBe(kind);
    expect(box().getAttribute("aria-hidden")).toBe("true");
    await expect.poll(() => box().querySelector("[data-view]")).toBeTruthy();
    await expect.poll(() => shown(still())).toBe(false);
    await expect.poll(() => drawn.some((x) => x.calls > 0)).toBe(true); // the View draws something
    // Test 12: taps in the box reach the DOM, never the canvas.
    const r = box().getBoundingClientRect();
    expect(getComputedStyle(host.querySelector("canvas")!).pointerEvents).toBe("none");
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.tagName).not.toBe("CANVAS");
    // Test 13: nothing opaque between the box and the canvas.
    const canvas = host.querySelector("canvas")!;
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

  test.each(SECTIONS)("Page, %s: nothing solid of the motif is cut off at the edge of its %s box, through its motion, on every size", { timeout: 30_000 }, async (section) => {
    for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
      await page.viewport(width, height);
      watchRenders();
      mount(section, { theme });
      await expect.poll(live, { timeout: 5000 }).toBe(true);
      await expect.poll(() => drawn.some((x) => x.calls > 0)).toBe(true);
      let most = 0;
      for (let n = 0; n < 8; n++) {
        most = Math.max(most, reach(drawn.findLast((x) => x.calls > 0)!));
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(most, `${width}×${height}`).toBeGreaterThan(0.2); // it measured the motif
      expect(most, `${width}×${height}`).toBeLessThanOrEqual(1);
      root!.unmount();
      host.remove();
      delete document.documentElement.dataset.scene;
      vi.restoreAllMocks(); // the next mount wraps the real getContext, not this one's spy
    }
    root = null;
    host = document.createElement("div"); // afterEach removes it
  });

  test.each(SECTIONS)("Static, %s: the 2D art of the theme's motif shows in its %s box, with no canvas", async (section, kind) => {
    mount(section, { theme, mode: "static" });
    await expect.poll(() => box()).toBeTruthy();
    expect(box().dataset.motif).toBe(SCENES[theme].motif);
    expect(box().dataset.kind).toBe(kind);
    expect(shown(still())).toBe(true);
    expect(still().getBoundingClientRect().height).toBeGreaterThan(40);
    await new Promise((r) => setTimeout(r, 400));
    expect(host.querySelector("canvas")).toBeNull();
  });

  // Test 11: the heaviest Page view of this unit (Home, one View) within §6.1, with no texture loaded (procedural set).
  test("test 11: Home stays within the draw-call, triangle and texture budgets", async () => {
    watchRenders();
    mount("home", { theme });
    await expect.poll(live, { timeout: 5000 }).toBe(true);
    await expect.poll(() => drawn.filter((x) => x.calls > 0).length).toBeGreaterThan(5);
    const busiest = drawn.reduce((m, x) => (x.calls > m.calls ? x : m));
    expect(busiest.calls).toBeLessThanOrEqual(50);
    expect(Math.max(...drawn.map((x) => x.triangles))).toBeLessThanOrEqual(100_000);
    expect(busiest.renderer.info.memory.textures).toBe(0); // shortcut: textures count, not bytes, while none are loaded
  });
});

test("a turned tablet (resize after mount): the band's camera follows its box, unstretched, and nothing is cut off", async () => {
  await page.viewport(820, 1180);
  watchRenders();
  mount("memories", { theme: "d_elegant" });
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await page.viewport(1180, 820);
  const boxAspect = () => box().getBoundingClientRect().width / box().getBoundingClientRect().height;
  const cameraAspect = () => (drawn.findLast((x) => x.calls > 0)!.camera as THREE.PerspectiveCamera).aspect;
  await expect.poll(() => Math.abs(cameraAspect() / boxAspect() - 1), { timeout: 3000 }).toBeLessThan(0.02);
  expect(reach(drawn.findLast((x) => x.calls > 0)!)).toBeLessThanOrEqual(1);
});

test("a lost context shows the 2D art while it waits for the browser to restore it", async () => {
  mount("home");
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => shown(still())).toBe(false);
  host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext();
  await expect.poll(() => shown(still())).toBe(true);
});

test("test 10: the main region's text is the same in Page and Static; the motif box is hidden from assistive technology", async () => {
  mount("home");
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  const page = host.querySelector("main")!.innerText;
  root!.unmount();
  host.remove();
  mount("home", { mode: "static" });
  await expect.poll(() => box()).toBeTruthy();
  expect(host.querySelector("main")!.innerText).toBe(page);
  expect(box().closest("[aria-hidden='true']")).toBe(box());
});

test("E19: switching the theme with the scene live recolours it from the new theme's tokens; the content stays", async () => {
  watchRenders();
  mount("home", { theme: "b_cosmic" });
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  const before = token(b.palette[0]);
  await expect.poll(() => drawn.some((x) => colorsIn(x.scene).has(before))).toBe(true);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((x) => x.textContent?.includes("Settings"))!);
  await userEvent.click(host.querySelector<HTMLInputElement>("input[name=g8-theme][value=c_cozy]")!);
  await expect.poll(() => box().dataset.motif).toBe(c.motif);
  const after = token(c.palette[0]);
  drawn = [];
  await expect.poll(() => drawn.some((x) => colorsIn(x.scene).has(after))).toBe(true);
  expect(host.querySelector("h1")?.textContent).toContain("[PARTNER_A]");
});

const openG8 = async () => {
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((x) => x.textContent?.includes("Settings"))!);
};
const pickTheme = async (theme: string) => {
  await userEvent.click(host.querySelector<HTMLInputElement>(`input[name=g8-theme][value=${theme}]`)!);
  await expect.poll(() => box().dataset.motif).toBe(SCENES[theme as keyof typeof SCENES].motif);
  await expect.poll(() => shown(still()), { timeout: 5000 }).toBe(false);
};

// Review (T4.3): a theme switch remounts the motif in the same renderer, where its geometries, materials and shader
// programs must be released; two rounds through the four themes end with the counts of the first.
test("theme switches release the old motif's GPU objects in the one renderer", { timeout: 60_000 }, async () => {
  watchRenders();
  mount("home", { theme: "a_dreamy" });
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await openG8();
  const counts = async () => {
    await new Promise((r) => setTimeout(r, 400));
    const { renderer } = drawn.at(-1)!;
    return { ...renderer.info.memory, programs: renderer.info.programs!.length };
  };
  const round = async () => {
    for (const theme of [...THEMES.slice(1), THEMES[0]]) await pickTheme(theme);
    return counts();
  };
  const first = await round();
  expect(await round()).toEqual(first);
  expect(new Set(drawn.map((x) => x.renderer)).size).toBe(1);
});

// Review (T4.3): three.js keeps the uniforms object it compiled a material with, so a new object is never uploaded.
test("after the resolution changes, the particles are drawn for the new pixel ratio", async () => {
  vi.stubGlobal("devicePixelRatio", 1);
  watchRenders();
  mount("home", { theme: "a_dreamy" }); // A's orbs
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  const last = () => drawn.findLast((x) => x.calls > 0)!;
  await expect.poll(() => last().renderer.getPixelRatio()).toBe(1);
  vi.stubGlobal("devicePixelRatio", 2);
  await page.viewport(420, 896); // a resize makes the canvas read the screen's ratio again (capped at 1.5)
  await expect.poll(() => last().renderer.getPixelRatio()).toBe(1.5);
  const compiled = () => {
    let value: unknown;
    last().scene.traverse((o) => {
      if (!(o as THREE.Points).isPoints) return;
      const uploaded = last().renderer.properties.get((o as THREE.Points).material as THREE.Material) as { uniforms?: Record<string, { value: unknown }> };
      value = uploaded.uniforms?.uDpr?.value;
    });
    return value;
  };
  await expect.poll(compiled).toBe(1.5);
});

// Review (T4.3): the 2D art stays until the new motif has drawn; a theme switch never leaves the box empty for a frame.
test("on a theme switch the 2D art shows until the new motif has drawn", async () => {
  watchRenders();
  mount("home", { theme: "b_cosmic" });
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await expect.poll(() => shown(still())).toBe(false);
  // C's first palette colour, resolved in a C-themed element before the page switches to it.
  const themed = document.createElement("div");
  themed.dataset.theme = "c_cozy";
  host.append(themed);
  const probe = document.createElement("i");
  probe.style.color = `var(${c.palette[0]})`;
  themed.append(probe);
  const [r, g, bl] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
  const cColor = new THREE.Color().setRGB(r / 255, g / 255, bl / 255, THREE.SRGBColorSpace).getHexString();
  themed.remove();
  const drewC = () => drawn.some((x) => x.calls > 0 && colorsIn(x.scene).has(cColor));
  await openG8();
  let empty = 0; // frames with the 2D art hidden and the new motif not drawn yet
  let sampling = true;
  const sample = () => {
    if (!sampling) return; // the frame after the test
    if (!shown(still()) && box().dataset.motif === c.motif && !drewC()) empty++;
    if (sampling) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  let sawArt = false;
  const watch = new MutationObserver(() => (sawArt ||= shown(still())));
  watch.observe(box(), { subtree: true, attributes: true, childList: true });
  await pickTheme("c_cozy");
  sampling = false;
  watch.disconnect();
  expect(empty).toBe(0);
  expect(sawArt).toBe(true);
});

test("test 6: ten switches between Page and Static keep the section and language, and leak no GPU objects or heap", { timeout: 90_000 }, async () => {
  watchRenders();
  mount("memories", { lang: "vi" });
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  const url = location.href;
  const memory = () => {
    const last = drawn.at(-1)!.renderer.info.memory;
    return { geometries: last.geometries, textures: last.textures };
  };
  const heap = async () => {
    const session = cdp();
    await session.send("HeapProfiler.collectGarbage");
    return ((await session.send("Runtime.getHeapUsage")) as { usedSize: number }).usedSize;
  };
  const pick = async (m: "page" | "static") => {
    await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
    await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((x) => x.textContent?.includes("Cài đặt"))!);
    await userEvent.click(host.querySelector<HTMLInputElement>(`#mode-${m}`)!);
    await userEvent.keyboard("{Escape}");
    await expect.poll(mode).toBe(m);
    if (m === "page") {
      await expect.poll(live, { timeout: 5000 }).toBe(true);
      canvases.push(host.querySelector("canvas")!);
    } else await expect.poll(() => host.querySelector("canvas")).toBeNull();
  };
  // Each Page mount makes a new renderer, so its counts start fresh: what proves nothing is left behind is that every
  // earlier canvas gave its context back (review, T4.3).
  const canvases: HTMLCanvasElement[] = [];
  await pick("static");
  await pick("page");
  await new Promise((r) => setTimeout(r, 500));
  const one = memory();
  const heapOne = await heap();
  for (let n = 0; n < 9; n++) {
    await pick("static");
    await pick("page");
  }
  await new Promise((r) => setTimeout(r, 500));
  expect(memory()).toEqual(one);
  expect(await heap()).toBeLessThan(heapOne * 1.1);
  expect(canvases).toHaveLength(10);
  for (const old of canvases.slice(0, -1)) expect(old.getContext("webgl2")!.isContextLost()).toBe(true);
  expect(canvases.at(-1)!.getContext("webgl2")!.isContextLost()).toBe(false);
  expect(host.querySelector("h1")?.textContent).toBe("Kỷ niệm");
  expect(document.documentElement.lang).toBe("vi");
  expect(location.href).toBe(url);
});

test("an automatic downgrade keeps the open wish sheet and what the guest typed (E26)", async () => {
  mount("guestbook");
  await expect.poll(live, { timeout: 5000 }).toBe(true);
  await userEvent.click(await vi.waitFor(() => [...host.querySelectorAll<HTMLButtonElement>("main button")].find((x) => x.textContent?.includes("wish"))!));
  await userEvent.fill(await vi.waitFor(() => host.querySelector<HTMLInputElement>("#wish-name")!), "[NAME]");
  await userEvent.fill(host.querySelector<HTMLTextAreaElement>("#wish-body")!, "[MESSAGE]");
  const ext = host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
  ext.loseContext();
  await expect.poll(mode, { timeout: 5000 }).toBe("static");
  expect(host.querySelector<HTMLInputElement>("#wish-name")?.value).toBe("[NAME]");
  expect(host.querySelector<HTMLTextAreaElement>("#wish-body")?.value).toBe("[MESSAGE]");
});
