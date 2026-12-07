import { View } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { createElement as h, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import cozy from "../../../../themes/c_cozy/scene.json";
import elegant from "../../../../themes/d_elegant/scene.json";
import s from "../guest.module.css";
import { sceneColors } from "./scene";
import Stage, { useAwake } from "./stage";
import "../../../../themes/neutral/tokens.css";
import "../../../../themes/a_dreamy/tokens.css";
import "../../../../themes/b_cosmic/tokens.css";
import "../../../../themes/c_cozy/tokens.css";
import "../../../../themes/d_elegant/tokens.css";

// T4.2: the one lazy canvas (3D approach §4.2) with a drei View on a test fixture: on-demand rendering, the idle rule
// and hidden tabs (§4.4, principle 6), and design 5 tests 10, 12 and 13 on the fixture View. The fixture sits in the
// real guest shell class, so the layer rule is checked against the shell's own ground. Placeholder text only.
let frames = 0;
let maxDelta = 0; // the longest step a scene was asked to animate by, in seconds
let clockBack = false; // the scene clock ever went backwards (a motion phase would jump)
let lastElapsed = 0;
let renders = 0; // React renders of the scene
let slowMs = 0; // each frame of the scene takes this long (a slow phone), set before mount
let ratio = 0; // the renderer's pixel ratio on the last frame
let fails = 0; // the Stage's calls to onFail (3D failed: the mode steps down)
function Spin({ animate }: { animate: boolean }) {
  const awake = useAwake();
  renders++;
  useFrame((state, delta) => {
    frames++;
    ratio = state.gl.getPixelRatio();
    for (const start = performance.now(); performance.now() - start < slowMs; );
    if (!awake.current) return; // a resting scene does not advance its motion
    maxDelta = Math.max(maxDelta, delta);
    if (state.clock.elapsedTime < lastElapsed) clockBack = true;
    lastElapsed = state.clock.elapsedTime;
    if (animate) state.invalidate(); // an animating scene asks for its next frame (frameloop "demand")
  });
  return h("mesh", null, h("boxGeometry"), h("meshNormalMaterial"));
}
const shell = createRef<HTMLDivElement>(); // one fixture is mounted at a time
// short: no spacer, so the shell is held at its 100dvh minimum and does not grow when content above the View does.
function Fixture({ animate, idle, theme, short }: { animate: boolean; idle: number; theme: string; short: boolean }) {
  return h(
    "div",
    { ref: shell, className: s.shell, "data-theme": theme },
    h(
      "main",
      { className: s.main },
      h("h1", null, "[PARTNER_A] & [PARTNER_B]"),
      h("p", { id: "fixture-text" }, "Body text above the scene."),
      h(View, { id: "fixture-view", style: { height: 200 } }, h(Spin, { animate })),
      !short && h("div", { style: { height: 2000 } }),
    ),
    h(Stage, { eventSource: shell, idle, onFail: () => fails++ }),
  );
}

let root: Root | null = null;
let host: HTMLElement;
async function mount(animate: boolean, idle = 60_000, theme = "b_cosmic", short = false) {
  frames = 0;
  renders = 0;
  ratio = 0;
  fails = 0;
  maxDelta = 0;
  clockBack = false;
  lastElapsed = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(h(Fixture, { animate, idle, theme, short }));
  await expect.poll(() => host.querySelector("canvas")).toBeTruthy();
  await expect.poll(() => frames, { timeout: 5000 }).toBeGreaterThan(0);
}
afterEach(() => {
  root?.unmount();
  root = null;
  host?.remove();
  scrollTo(0, 0);
  slowMs = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Frames rendered over a stretch of time with nothing else happening.
async function framesDuring(ms: number) {
  const start = frames;
  await wait(ms);
  return frames - start;
}
const canvas = () => host.querySelector("canvas")!;
const box = () => document.getElementById("fixture-view")!.getBoundingClientRect();

test("one WebGL 2 canvas, rendered on demand: nothing moves, nothing renders; a scroll renders the Views again", async () => {
  await mount(false);
  expect(host.querySelectorAll("canvas")).toHaveLength(1);
  expect(canvas().getContext("webgl2")).toBeTruthy(); // the context R3F made (a second call returns the same one)
  await wait(300); // settle: first frames, resize
  expect(await framesDuring(500)).toBe(0);
  const before = frames;
  scrollTo(0, 40);
  await expect.poll(() => frames - before, { timeout: 2000 }).toBeGreaterThan(0);
  const after = frames;
  await wait(300);
  expect(frames - after).toBeLessThan(5); // the scroll's frames, then rest again
});

const tap = () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));

test("an animating scene keeps rendering, rests after the idle time and wakes on input (idle rule)", async () => {
  await mount(true, 600);
  expect(await framesDuring(300)).toBeGreaterThan(3);
  await wait(1500); // past the idle time with no input
  expect(await framesDuring(400)).toBe(0);
  tap();
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
  // Neither going to rest nor waking hands a scene the rest as one step, so motion never jumps.
  expect(maxDelta).toBeLessThan(0.5);
});

// T4.6 (guest motion §3, §10.1): the canvas does not follow the menu's DOM card, so while the card is moved
// (`html[data-card]`) or Together's map lands on its still (`html[data-landing]`) the scenes rest and the canvas is
// hidden (the boxes show their stills); once that ends they resume.
test.each(["card", "landing"] as const)("while html[data-%s] is set the scenes rest and the canvas is hidden; they resume after", async (flag) => {
  await mount(true);
  expect(await framesDuring(300)).toBeGreaterThan(3);
  document.documentElement.dataset[flag] = "on";
  await wait(100);
  expect(await framesDuring(400)).toBe(0);
  expect(getComputedStyle(canvas()).visibility).toBe("hidden");
  delete document.documentElement.dataset[flag];
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
  expect(getComputedStyle(canvas()).visibility).toBe("visible");
  expect(maxDelta).toBeLessThan(0.5);
});

// A tab shown again (or a scroll) is not a discrete event, so React renders the woken scene in a later task; the next
// animation frame can run first, with the scene still at rest. Seen once in a full-suite run.
test("waking restarts the motion even when the first frame runs before the scene has re-rendered as awake", async () => {
  await mount(true);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(300);
  expect(await framesDuring(400)).toBe(0);
  // The next animation frame runs at once (a microtask), ahead of React's re-render.
  const real = window.requestAnimationFrame;
  window.requestAnimationFrame = (cb) => {
    window.requestAnimationFrame = real;
    queueMicrotask(() => cb(performance.now()));
    return 0;
  };
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
});

test("going to rest and waking re-render no scene (React stays out of the frame loop)", async () => {
  await mount(true, 600);
  await wait(300);
  const before = renders;
  await wait(1200); // rest
  expect(await framesDuring(300)).toBe(0);
  tap();
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
  expect(renders).toBe(before);
});

test("input while awake keeps the scene clock running, so a motion's phase never jumps back", async () => {
  await mount(true);
  for (let i = 0; i < 10; i++) {
    tap();
    scrollTo(0, i * 10);
    await wait(50);
  }
  expect(frames).toBeGreaterThan(5);
  expect(clockBack).toBe(false);
});

test("Back after the scene went to rest wakes it (a section change, §4.4)", async () => {
  await mount(true, 600);
  await wait(1500);
  expect(await framesDuring(400)).toBe(0);
  dispatchEvent(new PopStateEvent("popstate"));
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
});

test.each([false, true])("a layout change while at rest redraws the Views once, without waking the motion (short page: %s)", async (short) => {
  await mount(true, 600, "b_cosmic", short);
  await wait(1500);
  expect(await framesDuring(400)).toBe(0);
  const before = frames;
  document.getElementById("fixture-text")!.style.height = "300px"; // content above the View grows: the box moves
  await expect.poll(() => frames - before, { timeout: 2000 }).toBeGreaterThan(0);
  await wait(300);
  expect(await framesDuring(400)).toBe(0);
});

test("a hidden tab renders nothing; showing it again resumes", async () => {
  await mount(true);
  expect(await framesDuring(300)).toBeGreaterThan(3);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(1000); // long enough that waking without a clock reset would hand the scene a step over 0.5 s
  expect(await framesDuring(400)).toBe(0);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.poll(async () => framesDuring(200), { timeout: 2000 }).toBeGreaterThan(3);
  expect(maxDelta).toBeLessThan(0.5);
});

test("test 10: the canvas is hidden from assistive technology; the content is not", async () => {
  await mount(false);
  expect(canvas().closest("[aria-hidden='true']")).toBeTruthy();
  for (const el of [host.querySelector("h1")!, document.getElementById("fixture-text")!]) expect(el.closest("[aria-hidden='true']")).toBeNull();
  expect(document.getElementById("fixture-view")!.querySelector("a, button, input, [tabindex]")).toBeNull();
});

test("test 12: the canvas takes no pointer or touch input; taps and scrolls reach the DOM", async () => {
  await mount(false);
  expect(getComputedStyle(canvas()).pointerEvents).toBe("none");
  const r = box();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)!;
  expect(hit.closest("canvas, [aria-hidden='true']")).toBeNull();
  expect(document.getElementById("fixture-view")!.contains(hit)).toBe(true);
});

test.each(["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"])("test 13, %s: the canvas sits behind the DOM and nothing opaque covers the View box (layer rule)", async (theme) => {
  await mount(false, 60_000, theme);
  const layer = canvas().closest<HTMLElement>("[aria-hidden='true']")!;
  layer.style.pointerEvents = "auto"; // hit testing skips pointer-events: none, so let the canvas be found while sampling
  canvas().style.pointerEvents = "auto";
  try {
    const r = box();
    for (const [fx, fy] of [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]]) {
      const stack = document.elementsFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      const at = stack.indexOf(canvas());
      expect(at, `canvas at (${fx}, ${fy})`).toBeGreaterThanOrEqual(0);
      for (const el of stack.slice(0, at)) {
        const style = getComputedStyle(el);
        expect(style.backgroundImage, el.className).toBe("none");
        expect(style.backgroundColor, el.className).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      }
    }
  } finally {
    layer.style.pointerEvents = "";
    canvas().style.pointerEvents = "";
  }
});

test("test 7: scene colours come from the element's own theme root, so a preview is not coloured by the dashboard", () => {
  host = document.createElement("div");
  host.innerHTML = `<div data-theme="neutral"><div id="dash"></div><div data-theme="d_elegant"><div id="d"></div></div><div data-theme="c_cozy"><div id="c"></div></div></div>`;
  document.body.append(host);
  const token = (id: string, name: string) => getComputedStyle(document.getElementById(id)!).getPropertyValue(name).trim();
  const d = sceneColors(document.getElementById("d")!, elegant);
  expect(d.palette).toEqual(elegant.palette.map((name) => token("d", name)));
  expect(d.fog).toBe(token("d", elegant.fog.token));
  expect(d.palette.every(Boolean)).toBe(true);
  // C, since the neutral set shares D's values for every token D's scene names.
  const c = sceneColors(document.getElementById("c")!, cozy);
  expect(c.palette).toEqual(cozy.palette.map((name) => token("c", name)));
  expect(sceneColors(document.getElementById("dash")!, cozy)).not.toEqual(c);
});

// Runtime downgrade (§3.3, test 4): a sample is the time between two frames of a scene that keeps animating.
test("a slow animating scene lowers the resolution in steps to 1, then asks once to step the mode down", { timeout: 60_000 }, async () => {
  vi.stubGlobal("devicePixelRatio", 2); // a dense screen: the stage starts at its 1.5 cap
  slowMs = 40;
  await mount(true);
  await expect.poll(() => ratio).toBe(1.5);
  await expect.poll(() => ratio, { timeout: 15_000 }).toBe(1.25);
  await expect.poll(() => ratio, { timeout: 15_000 }).toBe(1);
  expect(fails).toBe(0);
  await expect.poll(() => fails, { timeout: 15_000 }).toBe(1);
  await wait(1000);
  expect(fails).toBe(1); // once: the mode steps down, the resolution never rises again
  expect(ratio).toBe(1);
});

test("one-off redraws (scrolls, layout) are never samples, however far apart", { timeout: 30_000 }, async () => {
  slowMs = 40;
  await mount(false); // nothing animates: every frame is a one-off
  for (let n = 0; n < 150; n++) {
    dispatchEvent(new Event("scroll"));
    await wait(50);
  }
  expect(frames).toBeGreaterThan(120);
  expect(fails).toBe(0);
});

// Context loss (§3.3, test 5): the scene is "live" on the root while its context draws; the DOM's 2D art shows otherwise.
const live = () => document.documentElement.dataset.scene === "live";
const context = () => host.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
test("a lost context shows the 2D art at once; restored within 3 s the scene is live again and nothing steps down", async () => {
  await mount(false);
  await expect.poll(live).toBe(true);
  const ext = context(); // a lost context hands out no extensions
  ext.loseContext();
  await expect.poll(live).toBe(false);
  ext.restoreContext();
  await expect.poll(live).toBe(true);
  await wait(3200);
  expect(fails).toBe(0);
  root!.unmount();
  root = null;
  await expect.poll(() => document.documentElement.dataset.scene, { timeout: 200 }).toBeUndefined(); // no scene, no claim
});

// Review (T4.3): a phone drops the context of a page in the background and restores it only once it is shown again, so
// a hidden page's loss is no failure: the 3 s wait starts when the page is shown, and it never counts as a second loss.
test("a loss while the page is hidden (the guest switched apps) waits until it is shown, and is never a second loss", { timeout: 30_000 }, async () => {
  await mount(false);
  await expect.poll(live).toBe(true);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const show = (on: boolean) => {
    hidden.mockReturnValue(!on);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const ext = context();
  for (let round = 0; round < 2; round++) {
    show(false);
    ext.loseContext();
    await wait(3500);
    expect(fails, `round ${round}, hidden`).toBe(0);
    show(true);
    ext.restoreContext();
    await expect.poll(live).toBe(true);
  }
  await wait(3200);
  expect(fails).toBe(0);
  // Shown again and still not restored: the usual 3 s, counted from being shown.
  show(false);
  ext.loseContext();
  await wait(1000);
  show(true);
  await wait(2500);
  expect(fails).toBe(0);
  await expect.poll(() => fails, { timeout: 2000 }).toBe(1);
});

test("leaving Page on purpose (the stage unmounts) is never a failure", async () => {
  await mount(true);
  await expect.poll(live).toBe(true);
  root!.unmount();
  root = null;
  await wait(3500);
  expect(fails).toBe(0);
});

test("a context never restored steps the mode down after 3 s; a second loss in the visit steps it down at once", async () => {
  await mount(false);
  await expect.poll(live).toBe(true);
  context().loseContext();
  await wait(2500);
  expect(fails).toBe(0);
  await expect.poll(() => fails, { timeout: 2000 }).toBe(1);
  root!.unmount();
  root = null;
  host.remove();
  await mount(false);
  await expect.poll(live).toBe(true);
  const ext = context();
  ext.loseContext();
  await expect.poll(live).toBe(false);
  ext.restoreContext();
  await expect.poll(live).toBe(true);
  ext.loseContext();
  await expect.poll(() => fails, { timeout: 1000 }).toBe(1);
});
