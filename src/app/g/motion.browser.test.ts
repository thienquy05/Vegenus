import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { GuestApp, THEMES } from "./guest-app";
import { land } from "./landing";

// T4.6 step 1 (guest motion §3, §5, §6, §7; tests §9 1, 2, 5, 6, 8 in the DOM): motion tokens, the shared background,
// the menu choreography and the route interval. Page mode with the 3D chunks replaced by nothing, so the motion runs
// without a renderer (the live Views and their pause are checked in `three/stage.webgl.test.ts`). Placeholder data only.
vi.mock("./three/stage", () => ({ default: () => null }));
vi.mock("./three/motifs", () => ({ default: () => null }));
vi.mock("./three/map", () => ({ default: () => null }));
vi.mock("./three/sky", () => ({ default: () => null }));

const SUMMARY: GuestSummary = {
  theme: "a_dreamy",
  default_lang: "en",
  sections: ["home", "memories", "together", "guestbook", "zodiac"],
  names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "UTC",
  languages_ready: ["en", "vi"],
  copy: {},
  home: null,
};

let root: Root | null = null;
let more: Partial<GuestSummary> = {}; // extra summary fields for the next mount
let host: HTMLElement;
// The system Reduce motion setting, switchable mid-test (guest motion §6: a live toggle settles at once).
const system = { reduce: false, listeners: new Set<() => void>() };
const realMatchMedia = window.matchMedia.bind(window);
function systemMotion() {
  vi.stubGlobal("matchMedia", (query: string) =>
    query.includes("prefers-reduced-motion")
      ? { get matches() { return system.reduce; }, media: query, addEventListener: (_: string, f: () => void) => system.listeners.add(f), removeEventListener: (_: string, f: () => void) => system.listeners.delete(f) }
      : realMatchMedia(query));
}
// Seven menu entries never fit the fan (theme system §2 fallback: the list); three sections, Sign in and Settings do.
const FAN: GuestSummary["sections"] = ["home", "memories", "guestbook"];
function mount(prefs: object = {}, theme = "a_dreamy", sections = SUMMARY.sections, search = "", at: "home" | "together" | "memories" | "guestbook" = "home", cred?: { page: string }) {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, mode: "page", motion: "full", ...prefs }));
  // The WebGL 2 probe says yes; the stage itself is mocked away, so Page stays up.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "webgl2" ? { getExtension: () => null } : null)) as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url === "/api/guest/list" ? { items: [] } : url === "/api/guest/wishes" ? { entries: [] } : { urls: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  history.replaceState(null, "", (cred ? `/p/${cred.page}${at === "home" ? "" : `/${at}`}` : `/g/${at}`) + search);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: { ...SUMMARY, ...more, sections }, section: at, cred }));
}
afterEach(async () => {
  root?.unmount();
  root = null;
  more = {};
  host?.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as { hidden?: boolean }).hidden;
  system.reduce = false;
  system.listeners.clear();
  document.documentElement.style.removeProperty("--dur-route");
  document.documentElement.style.removeProperty("--intro-return-ratio");
  document.documentElement.style.removeProperty("font-size");
  for (const key of ["theme", "motion", "mode", "scene", "card", "landing"]) delete document.documentElement.dataset[key];
  history.replaceState(null, "", "/");
  await page.viewport(414, 896);
});

const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
const nav = () => host.querySelector<HTMLElement>("#guest-nav");
const item = (label: string) => [...host.querySelectorAll<HTMLElement>("#guest-nav a, #guest-nav button")].find((a) => a.textContent?.includes(label))!;
const main = () => host.querySelector("main")!;
const heading = () => main().querySelector("h1");
const ground = () => host.querySelector<HTMLElement>("[data-ground]")!;
const ms = (value: string) => Math.round(parseFloat(value) * (value.trim().endsWith("ms") ? 1 : 1000));
const frame = () => new Promise(requestAnimationFrame); // React has committed a click's update by the next frame
const anims = (el: Element) => el.getAnimations().filter((a) => a.playState !== "finished");
async function ready() {
  // The WebGL probe waits for an idle moment, at most 2 s (guest-app): under a loaded full run that outlasts 1 s.
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  await expect.poll(() => menu()).toBeTruthy();
}
async function choose(label: string) {
  await userEvent.click(menu());
  await expect.poll(() => item(label)).toBeTruthy();
  item(label).click(); // a plain click: userEvent waits on actionability, which an animating card never reaches
}

// Guest motion §6 (A, B, C, D): the route interval, menu, nearby reveal, stagger and entrance distance per theme.
const TOKENS: Record<string, [number, number, number, number, number]> = {
  a_dreamy: [480, 320, 280, 40, 12],
  b_cosmic: [560, 360, 320, 45, 12],
  c_cozy: [360, 280, 240, 35, 8],
  d_elegant: [300, 220, 200, 30, 6],
};
test("motion tokens: each theme's route, menu, reveal, stagger and entrance distance (guest motion §6)", () => {
  const html = document.documentElement;
  for (const theme of THEMES) {
    html.dataset.theme = theme;
    const css = getComputedStyle(html);
    const read = (name: string) => css.getPropertyValue(name).trim();
    expect([ms(read("--dur-route")), ms(read("--dur-menu")), ms(read("--dur-reveal")), ms(read("--delay-stagger")), parseFloat(read("--motion-enter-distance"))], theme).toEqual(TOKENS[theme]);
    expect(read("--ease-route").replace(/\s/g, ""), theme).toBe("cubic-bezier(.22,1,.36,1)");
  }
});

// §5 "Contrast across time": every background shape is one of the theme's own colours (no new palette) at an opacity
// that, laid over any colour of the tested ground, keeps body and muted text at 4.5:1 or more.
const rgb = (css: string) => {
  const probe = document.createElement("i");
  probe.style.color = css;
  document.body.append(probe);
  const [r, g, b, a = 1] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
  probe.remove();
  return { r, g, b, a };
};
const lum = ({ r, g, b }: { r: number; g: number; b: number }) =>
  [r, g, b].map((c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (x: ReturnType<typeof rgb>, y: ReturnType<typeof rgb>) => {
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};
test.each(THEMES)("%s: the background shapes use the theme's colours and keep text at 4.5:1 over every ground colour", async (theme) => {
  mount({}, theme);
  await ready();
  const css = getComputedStyle(document.documentElement);
  const read = (name: string) => css.getPropertyValue(name).trim();
  const grounds = [read("--bg"), ...(read("--bg-image").match(/#[0-9a-f]{6}/gi) ?? [])].map(rgb);
  const palette = ["--bg", "--surface", "--accent", "--accent-text", "--text-muted", "--line", "--success", "--surface-border", "--menu-ring", "--line-gold"]
    .map(read)
    .filter(Boolean)
    .map(rgb);
  // Each shape's colours (a shape's repeated gradients never overlap each other), in paint order.
  const colours = (el: Element) => {
    const shape = getComputedStyle(el);
    // Paint order, bottom to top: the background colour, the image layers from last to first, the border.
    const layers = shape.backgroundImage.split(/,(?![^(]*\))(?=\s*(?:radial|linear|conic|repeating|url|none))/).reverse().join(" ");
    return [...new Set((shape.backgroundColor + " " + layers + " " + (parseFloat(shape.borderTopWidth) > 0 ? shape.borderTopColor : "")).match(/rgba?\([^)]+\)/g) ?? [])]
      .map(rgb)
      .filter((c) => c.a > 0);
  };
  const kids = [...ground().children];
  const layers = kids.filter((el) => !el.hasAttribute("data-fx")).flatMap(colours);
  // T4.6 step 2: the Q70 relay lives in the same layer and passes over any of the shapes (owner, 2026-12-06: Rail and
  // Portal removed, so it is the only transition object there).
  const effects = kids.filter((el) => el.hasAttribute("data-fx")).map(colours);
  expect(effects.length, "the relay alone").toBe(1);
  expect(layers.length).toBeGreaterThan(0);
  for (const c of [...layers, ...effects.flat()]) expect(palette.some((p) => p.r === c.r && p.g === c.g && p.b === c.b), `${JSON.stringify(c)} is a theme colour`).toBe(true);
  // Review (T4.6): shapes may overlap on some screen, so every combination of them, stacked, is checked.
  // An effect's line can cross text without its fill under it, so each part of it counts alone too.
  const parts = effects.flatMap((colours) => colours.map((c) => [c]).concat(colours.length > 1 ? [colours] : []));
  for (const effect of [[], ...parts])
  for (let mask = 0; mask < 1 << layers.length; mask++)
    for (const g of grounds) {
      const over = [...layers.filter((_, i) => mask & (1 << i)), ...effect].reduce((o, c) => ({ r: c.r * c.a + o.r * (1 - c.a), g: c.g * c.a + o.g * (1 - c.a), b: c.b * c.a + o.b * (1 - c.a), a: 1 }), g);
      for (const text of [read("--text"), read("--text-muted")]) expect(contrast(rgb(text), over), `${theme} ${text} over shapes ${mask.toString(2)} and ${effect.length} effect colours`).toBeGreaterThanOrEqual(4.5);
    }
});

test("§9 test 1: the background stays mounted through the sections and follows them; the Zodiac sky replaces it", async () => {
  mount();
  await ready();
  const first = ground();
  expect(first.getAttribute("aria-hidden")).toBe("true");
  expect(first.dataset.section).toBe("home");
  const home = getComputedStyle(first.children[0]).transform;
  for (const [label, section] of [["Memories", "memories"], ["Together", "together"], ["Wishes", "guestbook"], ["Zodiac", "zodiac"], ["Home", "home"]]) {
    await choose(label);
    await expect.poll(() => ground().dataset.section).toBe(section);
    expect(ground(), `${label}: the same layer, never remounted`).toBe(first);
    const night = host.querySelector("[data-night-ground]")!;
    await expect.poll(() => getComputedStyle(night).opacity, { message: label }).toBe(section === "zodiac" ? "1" : "0");
    if (section === "memories") await expect.poll(() => getComputedStyle(first.children[0]).transform, { timeout: 2000, message: "the shapes regroup" }).not.toBe(home);
  }
});

test.each(["left", "right"])("§9 test 2, menu (%s corner): card and fan move on --dur-menu; a close folds the fan back to the button, inert, then removes it; reopening while folding works", async (corner) => {
  mount({ corner }, "a_dreamy", FAN);
  await ready();
  const page = main().parentElement!;
  await userEvent.click(menu());
  await expect.poll(() => nav()).toBeTruthy();
  expect(getComputedStyle(page).transitionDuration.split(", ")[0]).toBe("0.32s");
  await expect.poll(() => document.documentElement.dataset.card, { message: "the card is moved" }).toBe("moved");
  menu().click(); // close
  await frame();
  expect(nav(), "the fan folds back before it goes").toBeTruthy();
  expect(nav()!.inert).toBe(true);
  expect(nav()!.getAttribute("aria-hidden")).toBe("true");
  expect(document.activeElement).toBe(menu());
  expect(page.inert, "the page is usable at once").toBe(false);
  menu().click(); // reopen during the fold
  await frame();
  await expect.poll(() => nav()?.inert).toBe(false);
  await expect.poll(() => document.activeElement?.closest("#guest-nav")).toBeTruthy();
  await Promise.all(nav()!.getAnimations({ subtree: true }).map((a) => a.finished)); // out in place
  menu().click();
  await frame();
  const button = menu().getBoundingClientRect();
  const lis = [...nav()!.querySelectorAll("li")];
  lis.forEach((li) => li.getAnimations().forEach((a) => a.finish())); // folded: read before React removes the fan
  for (const li of lis) {
    const r = li.getBoundingClientRect();
    expect(Math.hypot(r.x + r.width / 2 - (button.x + button.width / 2), r.y + r.height / 2 - (button.y + button.height / 2)), "folded onto the menu button").toBeLessThan(40);
  }
  await expect.poll(() => nav(), { timeout: 2000 }).toBeNull();
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
});

test("§3 select: the route, history and focus change at once; the content fades in over --dur-route; the card is released at the end", async () => {
  mount();
  await ready();
  await choose("Memories");
  expect(location.pathname).toBe("/g/memories");
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await expect.poll(() => document.activeElement).toBe(heading());
  const [fade] = anims(main());
  expect(fade, "one route interval on the content").toBeTruthy();
  expect(fade.effect!.getComputedTiming().duration).toBe(480);
  expect((fade.effect as KeyframeEffect).getKeyframes()[0].opacity).toBe("0");
  expect(fade.playState, "the heading's own focus does not settle it").toBe("running");
  expect(document.documentElement.dataset.card).toBe("moved");
  await fade.finished;
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
  expect(main().parentElement!.inert).toBe(false);
});

test("§3 keeps the outgoing content visible until the destination begins to appear", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  await choose("Memories");
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  const outgoing = host.querySelector<HTMLElement>("[data-route-outgoing]");
  expect(outgoing?.inert).toBe(true);
  expect(outgoing?.querySelector("h1")?.textContent).toContain("[PARTNER_A]");
  expect(outgoing!.getAnimations({ subtree: true })).toEqual(outgoing!.getAnimations()); // only the outgoing fade runs
  const [exit] = outgoing!.getAnimations();
  const [enter] = anims(main());
  exit.pause();
  enter.pause();
  exit.currentTime = enter.currentTime = 120;
  expect(Number(getComputedStyle(outgoing!).opacity)).toBeGreaterThan(0);
  expect(Number(getComputedStyle(main()).opacity)).toBeGreaterThan(0);
  exit.currentTime = enter.currentTime = 168;
  expect(Number(getComputedStyle(outgoing!).opacity)).toBe(0);
  enter.finish();
  await expect.poll(() => host.querySelector("[data-route-outgoing]")).toBeNull();
});

test("§7 latest destination wins: a second choice mid-interval leaves one heading, one interval and nothing inert", async () => {
  mount();
  await ready();
  await choose("Memories");
  const first = anims(main())[0];
  expect(first).toBeTruthy();
  await choose("Wishes");
  await expect.poll(() => heading()?.textContent).toBe("Wishes");
  expect(main().querySelectorAll("h1")).toHaveLength(1);
  expect(document.activeElement).toBe(heading());
  expect(location.pathname).toBe("/g/wishes");
  expect(first.playState, "the first interval is gone").not.toBe("running");
  expect(anims(main()).length).toBeLessThanOrEqual(1);
  await Promise.all(anims(main()).map((a) => a.finished));
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
  expect(host.querySelectorAll("[inert]")).toHaveLength(0);
});

test.each([
  ["a tap", () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))],
  ["a key", () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }))],
  [
    "a hidden tab",
    () => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    },
  ],
  ["Back", () => history.back()],
  ["focus moved by the guest", () => menu().focus()],
])("§7: %s settles the route interval at once, the card included", async (_, act) => {
  mount({}, "a_dreamy", FAN);
  await ready();
  await userEvent.click(menu());
  await expect.poll(() => nav()).toBeTruthy();
  await Promise.all(nav()!.getAnimations({ subtree: true }).map((a) => a.finished)); // the card has stepped back
  item("Memories").click();
  await frame();
  const [fade] = anims(main());
  expect(fade?.playState).toBe("running");
  const card = main().parentElement!;
  expect(getComputedStyle(card).transform, "the card is still returning").not.toBe("none");
  act();
  await expect.poll(() => fade.playState, { timeout: 150 }).toBe("finished");
  await expect.poll(() => getComputedStyle(card).transform, { timeout: 150 }).toBe("none");
});

test("a token written in seconds is read as seconds", async () => {
  mount();
  await ready();
  document.documentElement.style.setProperty("--dur-route", "0.5s");
  await choose("Memories");
  expect(anims(main())[0]?.effect!.getComputedTiming().duration).toBe(500);
});

test("§6: the system turning on Reduce motion mid-interval settles it at once (Static), card and fan included", async () => {
  systemMotion();
  mount({ motion: undefined }, "a_dreamy", FAN);
  await ready();
  await choose("Memories");
  const [fade] = anims(main());
  expect(fade?.playState).toBe("running");
  system.reduce = true;
  system.listeners.forEach((f) => f());
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 150 }).toBe("static");
  await expect.poll(() => document.getAnimations().filter((a) => a.playState === "running").length, { timeout: 150 }).toBe(0);
  expect(fade.playState).toBe("finished");
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
});

test("§9 test 6: access lost with the menu open leaves one neutral heading, nothing inert, no moved card", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  let deny = () => {};
  const real = fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) =>
      url === "/api/guest/list" ? new Promise<Response>((r) => (deny = () => r(new Response(JSON.stringify({ error: "not_available" }), { status: 404 })))) : real(url, init),
    ),
  );
  await choose("Memories");
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await userEvent.click(menu()); // the menu open again, mid-interval
  await expect.poll(() => nav()?.inert).toBe(false);
  deny();
  await expect.poll(() => host.querySelectorAll("h1").length && heading()?.textContent).not.toBe("Memories");
  expect(host.querySelectorAll("h1")).toHaveLength(1);
  expect(nav()).toBeNull();
  expect(host.querySelectorAll("[inert]")).toHaveLength(0);
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
});

test("§3: choosing the section already shown closes the menu with no interval and no history entry", async () => {
  mount();
  await ready();
  const entries = history.length;
  await choose("Home");
  await expect.poll(() => document.activeElement).toBe(heading());
  expect(anims(main())).toHaveLength(0);
  expect(history.length).toBe(entries);
});

test.each([
  ["Static", { mode: "static" }],
  ["Reduce motion", { motion: "reduce" }],
])("§9 test 5, %s: 0 ms everywhere: no interval, no fold, the same route and focus", async (_, prefs) => {
  mount(prefs);
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  menu().click();
  await frame();
  expect(nav(), "no fold").toBeNull();
  await choose("Memories");
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  expect(document.activeElement).toBe(heading());
  expect(document.getAnimations().filter((a) => a.playState === "running")).toHaveLength(0);
  expect(document.documentElement.dataset.card).toBeUndefined();
});

test("§3 list fallback: the same interval without the card step-back", async () => {
  await page.viewport(320, 640);
  mount();
  await ready();
  await userEvent.click(menu());
  await expect.poll(() => host.querySelector("#guest-nav li")).toBeTruthy();
  expect(getComputedStyle(host.querySelector("#guest-nav li")!).position, "the list").not.toBe("fixed");
  expect(getComputedStyle(main().parentElement!).transform).toBe("none");
  expect(getComputedStyle(ground()).display, "narrow reflow drops the decor first (§5)").toBe("none");
  item("Memories").click();
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  expect(anims(main())[0]?.effect!.getComputedTiming().duration).toBe(480);
});

// T4.7: the board picture replaced the procedural WebGL motif, so there is no live View to swap for a still while the
// card moves: the hero is the same picture in Page as in Static, floating in CSS (boards).
test("§3 (T4.7): the hero is the board picture in Page mode too, with no WebGL View behind it", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  const box = main().querySelector<HTMLElement>("[data-motif]")!;
  expect(box.querySelector("img")?.getAttribute("src")).toMatch(/theme-art\/a_dreamy\/motif/);
  expect(box.querySelector("canvas, svg")).toBeNull();
  await userEvent.click(menu());
  expect(box.querySelector("img")?.getAttribute("src")).toMatch(/theme-art\/a_dreamy\/motif/);
});

// Re-review (T4.6): access lost while the route interval still runs (no input settled it first).
test("§9 test 6: access lost mid-interval leaves one neutral heading and no moved card", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  let deny = () => {};
  const real = fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) =>
      url === "/api/guest/list" ? new Promise<Response>((r) => (deny = () => r(new Response(JSON.stringify({ error: "not_available" }), { status: 404 })))) : real(url, init),
    ),
  );
  await choose("Memories");
  await frame();
  expect(anims(main())[0]?.playState).toBe("running");
  deny();
  await expect.poll(() => heading()?.textContent).not.toBe("Memories");
  expect(host.querySelectorAll("h1")).toHaveLength(1);
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
});

// Re-review (T4.6): a click with no pointer or key first (a screen reader's) opens the menu mid-interval; the menu's own
// focus move is not the guest's, so the fan still comes out.
test("a menu opened by a plain click mid-interval keeps the fan's motion", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  await choose("Memories");
  await frame();
  expect(anims(main())[0]?.playState).toBe("running");
  menu().click();
  await frame();
  expect(nav()!.getAnimations({ subtree: true }).some((a) => a.playState === "running"), "the fan is moving").toBe(true);
});

// T4.6 step 2 (PRD Q70): 04 Motif Relay, the owner's choice after comparing it with 01 Chapter Rail and 02 Fan Portal on
// the build (2026-12-06; those two are removed). Decor in the background layer, run once per route interval and never
// delaying it. Its cap comes from the comparison boards (canvas page 16), scaled by the theme's --dur-route.
const fx = (name: string) => host.querySelector<HTMLElement>(`[data-fx="${name}"]`)!;
const running = (name: string) => anims(fx(name)).filter((a) => a.playState === "running");
const centre = (r: DOMRect) => [r.x + r.width / 2, r.y + r.height / 2];
const frameOf = (a: Animation, i: number) => (a.effect as KeyframeEffect).getKeyframes().at(i)!;

test("Q70 04 Motif Relay: one theme object travels from Home's motif to the destination's title, then fades", async () => {
  mount({}, "a_dreamy", FAN); // the fan, so the card steps back and comes back during the interval
  await ready();
  await userEvent.click(menu());
  await expect.poll(() => nav()).toBeTruthy();
  await Promise.all(nav()!.getAnimations({ subtree: true }).map((a) => a.finished)); // the fan is out, the card stepping back
  const [hx, hy] = centre(main().querySelector("[data-motif]")!.getBoundingClientRect()); // as drawn at the click
  item("Memories").click();
  await frame();
  const card = main().parentElement!;
  expect(anims(card).length, "measuring left the card's return running").toBeGreaterThan(0);
  const [relay] = running("relay");
  expect(relay, "the relay runs").toBeTruthy();
  expect(relay.effect!.getComputedTiming().duration, "neighbours in the menu: the short cap").toBe(440);
  const size = fx("relay").offsetWidth;
  const at = (i: number) => {
    const m = new DOMMatrix(String(frameOf(relay, i).transform));
    return [m.m41 + size / 2, m.m42 + size / 2];
  };
  expect(at(0)[0]).toBeCloseTo(hx, 0);
  expect(at(0)[1]).toBeCloseTo(hy, 0);
  // Review (T4.6 step 2): it lands where the motif rests, the card back and the content's entrance offset gone.
  [...card.getAnimations(), ...main().getAnimations()].forEach((a) => a.finish());
  // T4.7: the boards have no band under a section's title, so it lands on the title (the relay's own fallback).
  const [bx, by] = centre(main().querySelector("[data-motif], h1")!.getBoundingClientRect());
  expect(at(-1)[0]).toBeCloseTo(bx, 0);
  expect(at(-1)[1]).toBeCloseTo(by, 0);
  expect(frameOf(relay, -1).opacity).toBe("0");
});

test("Q70 decided: Chapter Rail and Fan Portal are gone; their old addresses run the relay", async () => {
  for (const asked of ["?q70=rail", "?q70=portal"]) {
    mount({}, "a_dreamy", FAN, asked);
    await ready();
    expect([...ground().querySelectorAll("[data-fx]")].map((el) => el.getAttribute("data-fx")), asked).toEqual(["relay"]);
    await choose("Memories");
    await frame();
    expect(running("relay"), asked).toHaveLength(1);
    root?.unmount();
    host.remove();
    localStorage.clear();
  }
});

test("Q70: the theme's pace scales the relay's cap; a tap settles it", async () => {
  mount({}, "d_elegant", FAN);
  await ready();
  await choose("Memories");
  await frame();
  const [relay] = running("relay");
  expect(relay.effect!.getComputedTiming().duration, "D: 440 × 300 / 480").toBe(275);
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await expect.poll(() => relay.playState, { timeout: 150 }).toBe("finished");
});

test("Q70 review: a relay longer than the route keeps the interval (and the resting stage) until it ends, and a tap still settles it", async () => {
  mount({}, "a_dreamy", FAN);
  await ready();
  await choose("Wishes"); // Home to Wishes passes Memories: the far cap, 560 ms against A's 480 ms route
  await frame();
  expect(running("relay")[0].effect!.getComputedTiming().duration).toBe(560);
  await expect.poll(() => anims(main()).length, { timeout: 2000 }).toBe(0); // the content has arrived
  expect(running("relay"), "the relay is still on its way").toHaveLength(1);
  expect(document.documentElement.dataset.card, "the stage keeps resting under it").toBe("moved");
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expect(running("relay")).toHaveLength(0);
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
});

test("Q70 review: below 360 px, where the background is hidden, no transition runs", async () => {
  await page.viewport(320, 640);
  mount({}, "a_dreamy", FAN);
  await ready();
  await choose("Memories");
  await frame();
  expect(main().getAnimations().length, "the interval itself still runs").toBeGreaterThan(0);
  expect(anims(fx("relay"))).toHaveLength(0);
});

test("Q70 re-review: on the way to the Zodiac night panel, where the background is hidden, no transition runs or holds the interval", async () => {
  mount({}, "a_dreamy", SUMMARY.sections);
  await ready();
  await choose("Zodiac"); // far: the relay's 560 ms would outlast A's 480 ms route
  await frame();
  expect(main().getAnimations().length, "the interval itself still runs").toBeGreaterThan(0);
  expect(anims(fx("relay"))).toHaveLength(0);
});

// T4.6 step 3 (guest motion §2.1, §4; tests §9 3, 4, 7): grouped reveals, the G2 → G3 handoff and its return, the
// Zodiac system switch. Placeholder memories only.
const memory = (n: number) => ({
  id: `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`, kind: "memory", lang: "en", title: `[TITLE_${n}]`, body: null, lang_alt: null,
  title_alt: null, body_alt: null, event_date: "2024-06-01", date_precision: "month", sort_order: n, media: [] as object[],
});
let asked: { url: string; body: Record<string, unknown> }[] = [];
let mediaGate: Promise<void> | null = null; // while set, media signing waits for it
let picture = ""; // the URL every signed photo gets
// The list answers page after page (`pages`), an album its memory; everything else is empty.
function serve(pages: ReturnType<typeof memory>[][]) {
  asked = [];
  mediaGate = null;
  let read = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      asked.push({ url, body });
      if (url === "/api/guest/media") await mediaGate;
      const reply =
        url === "/api/guest/list" ? { items: pages[Math.min(read++, pages.length - 1)] ?? [] }
        : url === "/api/guest/item" ? { item: pages.flat().find((m) => m.id === body.id) }
        : url === "/api/guest/wishes" ? { entries: [] }
        : url === "/api/guest/wish" ? { status: "sent" }
        : { urls: Object.fromEntries(((body.ids as string[]) ?? []).map((id) => [id, picture])) };
      return new Response(JSON.stringify(reply), { status: 200 });
    }),
  );
}
const cards = () => [...main().querySelectorAll<HTMLElement>("ul li")];
const MANY = Array.from({ length: 12 }, (_, i) => memory(i + 1));

test("§2.1: a menu arrival brings the first three cards in after the heading, staggered, once; the rest are simply there", async () => {
  mount({}, "a_dreamy", FAN);
  serve([MANY]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  const timing = cards().map((li) => anims(li).map((a) => a.effect!.getComputedTiming()));
  expect(timing.slice(0, 3).map((t) => t.length), "the first three enter").toEqual([1, 1, 1]);
  expect(timing.slice(0, 3).map(([t]) => [t.duration, t.delay]), "--dur-reveal, one --delay-stagger apart after the heading").toEqual([[280, 40], [280, 80], [280, 120]]);
  expect(timing.slice(3).flat(), "the rest never wait").toHaveLength(0);
  const [first] = anims(cards()[0]);
  expect(String((first.effect as KeyframeEffect).getKeyframes()[0].transform)).toContain("12px");
});

test("§2.1 / §9 test 3: no entrance on Back, in Static, for Load more or while scrolling; scrolling never touches the route", async () => {
  mount({}, "a_dreamy", FAN);
  serve([Array.from({ length: 50 }, (_, i) => memory(i + 1)), [memory(51), memory(52)]]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(50);
  document.getAnimations().forEach((a) => a.finish());
  const [entries, at] = [history.length, location.pathname];
  scrollTo(0, document.body.scrollHeight);
  scrollTo(0, 0);
  await frame();
  expect(document.getAnimations().filter((a) => a.playState === "running"), "scrolling plays nothing").toHaveLength(0);
  expect([history.length, location.pathname]).toEqual([entries, at]);
  [...main().querySelectorAll("button")].find((b) => b.textContent === "Load more")!.click();
  await expect.poll(() => cards().length).toBe(52);
  expect(cards().flatMap((li) => anims(li)), "Load more adds without an entrance").toHaveLength(0);
  await choose("Home");
  await expect.poll(() => heading()?.textContent).not.toBe("Memories");
  history.back();
  await expect.poll(() => cards().length).toBeGreaterThan(0);
  expect(cards().flatMap((li) => anims(li)), "Back restores without an entrance").toHaveLength(0);
});

test("§2.1: Static has no card entrance", async () => {
  mount({ mode: "static" }, "a_dreamy", FAN);
  serve([MANY]);
  await ready().catch(() => {});
  await expect.poll(() => menu()).toBeTruthy();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  expect(cards().flatMap((li) => anims(li))).toHaveLength(0);
});

test.each([
  ["focus", () => cards()[2].querySelector("a")!.focus()],
  ["a tap", () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))],
  ["a key", () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))],
  ["scrolling", () => document.dispatchEvent(new Event("scroll"))],
] as const)("§2.1: %s during the entrance settles the cards at once", async (_, act) => {
  mount({}, "a_dreamy", FAN);
  serve([MANY]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  await expect.poll(() => anims(cards()[2]).length).toBe(1);
  act();
  expect(cards().flatMap((li) => anims(li)), "every card is where it rests").toHaveLength(0);
});

test("§6 review: the system turning on Reduce motion during the card entrance settles it at once", async () => {
  systemMotion();
  mount({ motion: undefined }, "a_dreamy", FAN);
  serve([MANY]);
  await ready();
  await choose("Memories");
  await expect.poll(() => anims(cards()[2]).length).toBe(1);
  system.reduce = true;
  system.listeners.forEach((f) => f());
  await expect.poll(() => cards().flatMap((li) => anims(li)).length, { timeout: 150 }).toBe(0);
});

test("§4 / §9 test 4: a card opens its memory with a short surface fade (the detail shows a larger image, so no carry) and no media fetched for it", async () => {
  mount({}, "a_dreamy", FAN);
  serve([MANY]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  document.getAnimations().forEach((a) => a.finish());
  await expect.poll(() => document.documentElement.dataset.card).toBeUndefined();
  const before = asked.filter((c) => c.url === "/api/guest/media").length;
  cards()[1].querySelector("a")!.click();
  await frame();
  const fades = anims(main());
  expect(fades, "one surface fade").toHaveLength(1);
  expect(fades[0].effect!.getComputedTiming().duration, "--dur-reveal").toBe(280);
  expect(String((fades[0].effect as KeyframeEffect).getKeyframes()[0].opacity)).toBe("0");
  expect([...host.querySelectorAll("[data-fx]")].flatMap((el) => anims(el)), "no section transition").toHaveLength(0);
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_2]");
  expect(asked.filter((c) => c.url === "/api/guest/media").length, "nothing fetched for the handoff (the memory has no media)").toBe(before);
});

test("§4 / §9 test 4: Back from a memory restores the list where it was and focuses the card that opened it, without an entrance", async () => {
  await page.viewport(390, 844);
  mount({}, "a_dreamy", FAN);
  serve([Array.from({ length: 30 }, (_, i) => memory(i + 1))]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(30);
  document.getAnimations().forEach((a) => a.finish());
  const link = cards()[20].querySelector("a")!;
  link.scrollIntoView({ block: "center" });
  const y = scrollY;
  expect(y, "the card is below the fold").toBeGreaterThan(200);
  link.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_21]");
  history.back();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[20]).toBe(true);
  expect(Math.abs(scrollY - y), "the list is where the guest left it").toBeLessThan(2);
  expect(cards().flatMap((li) => anims(li))).toHaveLength(0);
});

test("§4: Back to a list that no longer holds the card focuses the heading", async () => {
  mount({}, "a_dreamy", FAN);
  serve([MANY, MANY.slice(5)]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  cards()[1].querySelector("a")!.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_2]");
  history.back();
  await expect.poll(() => cards().length).toBe(7);
  await expect.poll(() => document.activeElement).toBe(heading());
});

test("§4 Z2: switching Western and Vietnamese changes signs and reading together with a short opacity change only", async () => {
  const A = { slot: 1, label: "[PARTNER_A]", calc_version: 1, western_sign: 0, vn_year: 0, details: null };
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy", mode: "page", motion: "full" }));
  mount({}, "a_dreamy", ["home", "zodiac"]);
  root!.render(createElement(GuestApp, { summary: { ...SUMMARY, sections: ["home", "zodiac"], zodiac: { default_system: "western", partners: [A] } }, section: "home" }));
  await ready();
  await choose("Zodiac");
  await expect.poll(() => document.getElementById("z2-vietnamese")).toBeTruthy();
  document.getAnimations().forEach((a) => a.finish());
  const lists = main().querySelectorAll("ul").length; // the signs and the reading
  document.getElementById("z2-vietnamese")!.click();
  await frame();
  expect(main().querySelectorAll("ul").length, "no second copy").toBe(lists);
  for (const list of main().querySelectorAll("ul")) {
    const [fade] = anims(list);
    expect(fade, "the signs and reading fade in together").toBeTruthy();
    expect(fade.effect!.getComputedTiming().duration).toBe(280);
    const frames = (fade.effect as KeyframeEffect).getKeyframes();
    expect(frames.map((f) => Object.keys(f).filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k))).flat(), "opacity only").toEqual(["opacity", "opacity"]);
  }
});

test("§4 Z2: the switch is instant in Static", async () => {
  const A = { slot: 1, label: "[PARTNER_A]", calc_version: 1, western_sign: 0, vn_year: 0, details: null };
  mount({ mode: "static" }, "a_dreamy", ["home", "zodiac"]);
  root!.render(createElement(GuestApp, { summary: { ...SUMMARY, sections: ["home", "zodiac"], zodiac: { default_system: "western", partners: [A] } }, section: "home" }));
  await expect.poll(() => menu()).toBeTruthy();
  await choose("Zodiac");
  await expect.poll(() => document.getElementById("z2-vietnamese")).toBeTruthy();
  document.getElementById("z2-vietnamese")!.click();
  await frame();
  expect([...main().querySelectorAll("ul")].flatMap((list) => anims(list))).toHaveLength(0);
});

test("§9 test 7: at 320 px with 200 % text an arrival leaves one accessible copy, nothing inert or hidden, and the cards reachable", async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  try {
    mount({}, "a_dreamy", FAN);
    serve([MANY]);
    await ready();
    await choose("Memories");
    await expect.poll(() => cards().length).toBe(12);
    expect(host.querySelectorAll("main").length).toBe(1);
    expect(host.querySelectorAll("h1:not([inert] *)")).toHaveLength(1);
    expect(main().closest("[inert], [aria-hidden='true']"), "the content is in the accessibility tree mid-entrance").toBeNull();
    for (const link of main().querySelectorAll<HTMLElement>("ul a")) expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.tab();
    expect(main().contains(document.activeElement) || document.activeElement === menu(), "Tab lands on something usable").toBe(true);
    await expect.poll(() => host.querySelectorAll("h1").length).toBe(1);
    expect(host.querySelectorAll("[inert]")).toHaveLength(0);
  } finally {
    document.documentElement.style.removeProperty("font-size");
  }
});

// Review (T4.6 step 3): photo memories whose thumbnails are signed late on the way back.
const photo = (n: number) => ({ ...memory(n), media: [{ id: `00000000-0000-0000-0000-${String(5000 + n).padStart(12, "0")}`, kind: "photo", width: 4, height: 3, duration_ms: null, alt: `[ALT_${n}]`, alt_alt: null }] });
async function makePicture() {
  const canvas = new OffscreenCanvas(4, 3);
  canvas.getContext("2d")!.fillRect(0, 0, 4, 3);
  picture = URL.createObjectURL(await canvas.convertToBlob());
}

test("§4 review: Back restores the card even when the thumbnails above it are signed after the list (their space is kept)", async () => {
  await page.viewport(390, 844);
  await makePicture();
  mount({}, "a_dreamy", FAN);
  serve([Array.from({ length: 30 }, (_, i) => photo(i + 1))]);
  await ready();
  await choose("Memories");
  await expect.poll(() => main().querySelectorAll("ul img").length).toBe(30);
  document.getAnimations().forEach((a) => a.finish());
  const link = cards()[20].querySelector("a")!;
  link.scrollIntoView({ block: "center" });
  const y = scrollY;
  link.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_21]");
  let release = () => {};
  mediaGate = new Promise((go) => (release = go));
  history.back();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[20]).toBe(true);
  release();
  try {
    await expect.poll(() => main().querySelectorAll("ul img").length).toBe(30);
    await frame();
    expect(Math.abs(scrollY - y), "still where the guest left it").toBeLessThan(2);
    const box = cards()[20].getBoundingClientRect();
    expect(box.top >= 0 && box.bottom <= innerHeight, "the focused card is on screen").toBe(true);
  } finally {
    URL.revokeObjectURL(picture);
  }
});

test("§4 review: in a visit run from memory (no album history entry) the album's Back row restores the card too, without an entrance", async () => {
  await page.viewport(390, 844);
  mount({}, "a_dreamy", FAN);
  serve([Array.from({ length: 30 }, (_, i) => memory(i + 1))]);
  root!.render(createElement(GuestApp, { summary: { ...SUMMARY, sections: FAN }, section: "home", cred: "[TOKEN]" }));
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(30);
  document.getAnimations().forEach((a) => a.finish());
  const link = cards()[20].querySelector("a")!;
  link.scrollIntoView({ block: "center" });
  const y = scrollY;
  link.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_21]");
  [...main().querySelectorAll("a")].find((a) => a.textContent === "Back to Memories")!.click();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[20]).toBe(true);
  expect(Math.abs(scrollY - y)).toBeLessThan(2);
  expect(cards().flatMap((li) => anims(li)), "no entrance").toHaveLength(0);
});

test("§4 review: a restore point is used once: Back to Home, then Forward to the list, lands on the heading", async () => {
  mount({}, "a_dreamy", FAN);
  serve([MANY]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(12);
  cards()[3].querySelector("a")!.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_4]");
  history.back();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[3]).toBe(true);
  history.back();
  await expect.poll(() => heading()?.textContent).not.toBe("Memories");
  history.forward();
  await expect.poll(() => cards().length).toBe(12);
  await expect.poll(() => document.activeElement).toBe(heading());
});

test("§4 review Z2: the switch leaves the birth sky's facts alone (the sky is kept)", async () => {
  const sky = { approximate: false, moon: { phase: 1, illumination: 25, waxing: true, supermoon: false }, bodies: [{ body: "sun", lon: 10, sign: 0, above: true }], events: [] };
  const A = { slot: 1, label: "[PARTNER_A]", calc_version: 1, western_sign: 0, vn_year: 0, details: { moon_sign: 2, rising_sign: null, vn_month: null, vn_day: null, vn_hour: null, birth_sky: sky } };
  mount({}, "a_dreamy", ["home", "zodiac"]);
  root!.render(createElement(GuestApp, { summary: { ...SUMMARY, sections: ["home", "zodiac"], zodiac: { default_system: "western", partners: [A] } as never }, section: "home" }));
  await ready();
  await choose("Zodiac");
  await expect.poll(() => document.querySelector("#z2-sky ul")).toBeTruthy();
  document.getAnimations().forEach((a) => a.finish());
  document.getElementById("z2-vietnamese")!.click();
  await frame();
  expect(anims(document.querySelector("#z2-sky ul")!), "the sky's facts do not fade").toHaveLength(0);
  expect(anims(main().querySelector("ul")!), "the signs still do").toHaveLength(1);
});

test("§4 re-review: Back, Forward into the memory, Back again still restores the card", async () => {
  await page.viewport(390, 844);
  mount({}, "a_dreamy", FAN);
  serve([Array.from({ length: 30 }, (_, i) => memory(i + 1))]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(30);
  document.getAnimations().forEach((a) => a.finish());
  const link = cards()[20].querySelector("a")!;
  link.scrollIntoView({ block: "center" });
  const y = scrollY;
  link.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_21]");
  history.back();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[20]).toBe(true);
  history.forward();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_21]");
  history.back();
  await expect.poll(() => document.activeElement?.closest("li") === cards()[20]).toBe(true);
  expect(Math.abs(scrollY - y)).toBeLessThan(2);
});

test("§4 re-review: a photo without a recorded size keeps the same box before and after its thumbnail arrives, framed while it waits", async () => {
  await makePicture();
  mount({}, "a_dreamy", FAN);
  const sizeless = { ...photo(1), media: [{ ...photo(1).media[0], width: null, height: null }] };
  serve([[sizeless]]);
  let release = () => {};
  mediaGate = new Promise((go) => (release = go));
  try {
    await ready();
    await choose("Memories");
    await expect.poll(() => cards().length).toBe(1);
    const waiting = cards()[0].querySelector<HTMLElement>("article > div")!;
    expect(getComputedStyle(waiting).backgroundImage, "the theme’s placeholder gradient").toContain("gradient(");
    const before = waiting.offsetHeight; // layout, not the card's step-back scale still easing out
    release();
    await expect.poll(() => cards()[0].querySelector("img")).toBeTruthy();
    expect(cards()[0].querySelector("img")!.offsetHeight, "no shift when it arrives").toBeCloseTo(before, 0);
  } finally {
    URL.revokeObjectURL(picture);
  }
});

// T4.6 step 4 (guest motion §10.1; tests §10.1.6): Together's signature entrance, "A little world lands", and the G8
// "Intro animations" choice with its replay flags (§10.1.4). The fall is drawn on the map's still; the live map is
// mocked away here (the stage rests and its canvas hides while the map lands, as while the card is moved).
const TOG: GuestSummary["sections"] = ["home", "together", "guestbook"];
const place = (n: number) => ({ ...memory(n), kind: "place", map: { x: 1500 * n, y: 1000 + 1400 * n } });
const PLACES = [1, 2, 3, 4, 5].map(place);
const box = () => main().querySelector<HTMLElement>("[data-map]")!;
const slab = () => box().querySelector<SVGElement>("svg")!;
const impact = () => [...box().querySelectorAll("[data-impact] > *")];
const ornaments = () => [...box().querySelectorAll("[data-ornament]")];
const skip = () => [...main().querySelectorAll("button")].find((b) => b.textContent === "Skip intro" && getComputedStyle(b).visibility !== "hidden");
const SEEN = "vegenus:intro:/g:v1";
const places = () => main().querySelectorAll("[data-place]");
async function toTogether() {
  await choose("Together");
  await expect.poll(() => places().length).toBe(5);
}
const landing = () => anims(slab()).length > 0;
const settled = () => !landing() && !skip() && impact().length === 0 && !box().querySelector("[data-shadow]") && !document.documentElement.dataset.landing;

test("§10.1.4 First time only (default): the first menu arrival plays the full entrance and marks Together seen; the next is settled", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  expect(skip(), "Skip intro during the full entrance").toBeTruthy();
  expect(document.documentElement.dataset.landing, "the stage rests and the still shows").toBeDefined();
  expect(JSON.parse(localStorage.getItem(SEEN) ?? "{}").seen, "seen when it starts; nothing else stored").toEqual(["together"]);
  expect(Object.keys(JSON.parse(localStorage.getItem(SEEN)!))).toEqual(["seen"]);
  document.getAnimations().forEach((a) => a.finish());
  await expect.poll(settled).toBe(true);
  await choose("Home");
  await toTogether();
  await frame();
  expect(settled(), "seen: settled").toBe(true);
});

test("§10.1.4: a direct arrival and Back never play it or mark it seen; the readiness is announced all the same", async () => {
  mount({}, "a_dreamy", TOG, "", "together");
  serve([PLACES]);
  await expect.poll(() => places().length).toBe(5);
  await frame();
  expect(settled()).toBe(true);
  expect(localStorage.getItem(SEEN)).toBeNull();
  await expect.poll(() => main().textContent).toContain("Map ready. 5 places.");
  await choose("Home");
  await expect.poll(() => heading()?.textContent).not.toBe("Together");
  history.back();
  await expect.poll(() => places().length).toBe(5);
  await frame();
  expect(settled(), "Back restores, never replays").toBe(true);
});

test("§10.1.4 Always: the full entrance first in the visit (whatever was seen before), then a 480 ms settle on each return", async () => {
  localStorage.setItem(SEEN, JSON.stringify({ seen: ["together"] }));
  mount({ intro: "always" }, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  expect(skip()).toBeTruthy();
  document.getAnimations().forEach((a) => a.finish());
  await expect.poll(settled).toBe(true);
  await choose("Home");
  await toTogether();
  await expect.poll(landing).toBe(true);
  const [short] = anims(slab());
  expect(short.effect!.getComputedTiming().endTime, "the short settle").toBe(480);
  expect(String((short.effect as KeyframeEffect).getKeyframes()[0].transform)).toContain("-8px");
  expect([skip(), impact().length, ornaments().flatMap((o) => anims(o)).length], "no Skip, particles or pin stagger").toEqual([undefined, 0, 0]);
});

test("§10.1.4 Off, Static and Reduce motion play nothing", async () => {
  for (const prefs of [{ intro: "off" }, { mode: "static" }, { motion: "reduce" }]) {
    mount(prefs, "a_dreamy", TOG);
    serve([PLACES]);
    await expect.poll(() => menu()).toBeTruthy();
    await toTogether();
    await frame();
    expect(settled(), JSON.stringify(prefs)).toBe(true);
    root?.unmount();
    host.remove();
    localStorage.clear();
  }
});

test("G8 Intro animations: Always, First time only (default) and Off; the choice is kept on the device and stays open in Static", async () => {
  mount({ mode: "static" }, "a_dreamy", TOG);
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await expect.poll(() => item("Settings")).toBeTruthy();
  item("Settings").click();
  const intros = () => [...host.querySelectorAll("dialog[open] fieldset")].find((f) => f.querySelector("legend")?.textContent === "Intro animations");
  await expect.poll(intros).toBeTruthy();
  const fieldset = intros()!;
  const radios = [...fieldset.querySelectorAll<HTMLInputElement>("input[type=radio]")];
  expect(radios.map((r) => r.closest("label")!.textContent)).toEqual(["Always", "First time only", "Off"]);
  expect(radios.map((r) => [r.checked, r.disabled])).toEqual([[false, false], [true, false], [false, false]]);
  radios[2].click();
  await expect.poll(() => JSON.parse(localStorage.getItem("vegenus_prefs")!).intro).toBe("off");
});

// §10.1.3: each theme its own descent, contact and caps (A feather drift, B comet, C toy drop, D printing plate).
const REST: Record<string, number> = { a_dreamy: 900, b_cosmic: 760, c_cozy: 900, d_elegant: 720 };
const CAPS: Record<string, number> = { a_dreamy: 8, b_cosmic: 12, c_cozy: 10, d_elegant: 3 };
test.each(THEMES)("§10.1.6 test 2, %s: its own descent to rest, one slam, the theme's particles within the cap, four pins unfold, no reading surface moves", async (theme) => {
  mount({}, theme, TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  const [fall] = anims(slab());
  const frames = (fall.effect as KeyframeEffect).getKeyframes();
  expect(fall.effect!.getComputedTiming().endTime, "rest").toBe(REST[theme]);
  expect(String(frames[0].transform), "the phone's height and scale").toMatch(/-300px.*scale\(1\.24\)/);
  expect(anims(box().querySelector("[data-art]")!), "one slab compression").toHaveLength(1);
  expect(impact().length, "the theme's impact").toBe(CAPS[theme]);
  expect(box().querySelectorAll("[data-shadow]"), "one contact shadow, outside the cap").toHaveLength(1);
  expect(ornaments().map((o) => anims(o).length), "the first four pins unfold").toEqual([1, 1, 1, 1, 0]);
  expect([heading(), ...places()].flatMap((el) => anims(el!)), "the heading and the places stay").toHaveLength(0);
  expect(getComputedStyle(box()).overflow, "everything stays inside the map box").toBe("hidden");
  const last = Math.max(...document.getAnimations().map((a) => Number(a.effect!.getComputedTiming().endTime)));
  expect(Math.round(last), "all released by 1200 ms").toBeLessThanOrEqual(1200);
});
// Each theme's start pose at each composition (H, K and Cosmic's X: phone, tablet, laptop), and no two themes share a
// descent at any size (review: built directly, not from the test above).
test.each([
  [390, 844, 300, 1.24, 120],
  [820, 1180, 360, 1.18, 170],
  [1440, 900, 280, 1.16, 150],
] as const)("§10.1.3 at %i px: every theme's own start pose and descent", async (width, height, H, K, X) => {
  await page.viewport(width, height);
  const el = document.createElement("div");
  el.innerHTML = "<svg></svg>";
  document.body.append(el);
  const descent = (k: "A" | "B" | "C" | "D") => {
    const [fall] = land(el, k, "full", []);
    const frames = (fall.effect as KeyframeEffect).getKeyframes();
    fall.cancel();
    return frames;
  };
  const starts = { A: `translate(-18px, -${H}px) scale(${K}) rotate(-2deg)`, B: `translate(${X}px, -${H}px) scale(${K}) rotate(-12deg)`, C: `translate(0px, -${H}px) scale(${K}) rotate(0deg)`, D: `translate(0px, -${H}px) scale(${K}) rotate(0deg)` };
  try {
    const all = (["A", "B", "C", "D"] as const).map((k) => {
      const frames = descent(k);
      expect(frames[0].transform, k).toBe(starts[k]);
      return JSON.stringify(frames.map((f) => [f.offset, f.easing, f.transform]));
    });
    expect(new Set(all).size).toBe(4);
  } finally {
    el.remove();
  }
});

test.each([
  [820, 1180, /-360px.*scale\(1\.18\)/],
  [1440, 900, /-280px.*scale\(1\.16\)/],
] as const)("§10.1.3 at %i px: the composition's own descent height and scale", async (width, height, start) => {
  await page.viewport(width, height);
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  expect(String((anims(slab())[0].effect as KeyframeEffect).getKeyframes()[0].transform)).toMatch(start);
});

test("§10.1.6 test 8: at 320 px the peripheral effects go first; the map still lands", async () => {
  await page.viewport(320, 640);
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  expect(impact()).toHaveLength(0);
});

test("§10.1.6 test 1: the pins keep their anchors through the entrance; only their ornaments move", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  const anchors = () => [...box().querySelectorAll("[data-pin]")].map((g) => [g.getAttribute("data-pin"), g.getAttribute("transform")]);
  const during = anchors();
  expect([...box().querySelectorAll("[data-pin]")].flatMap((g) => anims(g)), "the anchor itself never animates").toHaveLength(0);
  document.getAnimations().forEach((a) => a.finish());
  await expect.poll(settled).toBe(true);
  expect(anchors()).toEqual(during);
  expect(during.map(([, t]) => t)).toEqual(PLACES.map((p) => `translate(${(p.map.x / 10000) * 480} ${(p.map.y / 10000) * 560})`));
});

test.each([
  ["a tap anywhere", async () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))],
  ["the menu", async () => menu().click()],
  ["a hidden tab", async () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  }],
] as const)("§10.1.5: %s settles the entrance at once and releases it", async (_, act) => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  await act();
  expect(landing(), "settled in the same task").toBe(false);
  await expect.poll(settled).toBe(true);
});

test("§10.1.6 test 3: a place chosen mid-entrance settles it and opens its sheet once", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  await userEvent.click(places()[1] as HTMLElement);
  await expect.poll(settled).toBe(true);
  await expect.poll(() => host.querySelectorAll("dialog[open]").length).toBe(1);
});

test("§10.1.6 tests 3 and 7: Skip by keyboard settles, focus goes to the heading (never a pin), one readiness announcement", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  await expect.poll(() => main().textContent).toContain("Map ready. 5 places.");
  skip()!.focus();
  expect(landing(), "reaching Skip does not settle it").toBe(true);
  await userEvent.keyboard("{Enter}");
  await expect.poll(settled).toBe(true);
  expect(document.activeElement).toBe(heading());
  expect(box().querySelectorAll("a, button, [tabindex]"), "the map holds no control").toHaveLength(0);
  const said = [...main().querySelectorAll("[role=status]")].filter((p) => p.textContent?.includes("Map ready"));
  expect(said.map((p) => p.textContent)).toEqual(["Map ready. 5 places."]);
  expect(main().querySelectorAll("h1"), "one heading").toHaveLength(1);
});

test("§10.1.6 test 4: the system turning on Reduce motion mid-entrance settles it (Static)", async () => {
  systemMotion();
  mount({ motion: undefined }, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  system.reduce = true;
  system.listeners.forEach((f) => f());
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  await expect.poll(settled).toBe(true);
});

test("§10.1.6 test 6: leaving mid-entrance releases it; a failed first read and Try again never start it late", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  await choose("Home");
  await expect.poll(() => heading()?.textContent).not.toBe("Together");
  expect([document.documentElement.dataset.landing, host.querySelectorAll("[data-impact], [data-shadow]").length]).toEqual([undefined, 0]);
  root?.unmount();
  host.remove();
  localStorage.clear();

  mount({}, "a_dreamy", TOG);
  let first = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/guest/list" && first) {
      first = false;
      return new Response("{}", { status: 500 });
    }
    return new Response(JSON.stringify(url === "/api/guest/list" ? { items: PLACES } : { urls: {} }), { status: 200 });
  }));
  await ready();
  await choose("Together");
  const retry = () => [...main().querySelectorAll("button")].find((b) => b.textContent === "Try again");
  await expect.poll(retry).toBeTruthy();
  retry()!.click();
  await expect.poll(() => places().length).toBe(5);
  await frame();
  expect(settled()).toBe(true);
});

test("§10.1.6 test 6: access removed mid-entrance leaves only the neutral heading", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  dispatchEvent(new Event("online"));
  await expect.poll(() => host.querySelector("[data-map]")).toBeNull();
  expect([document.documentElement.dataset.landing, main().querySelectorAll("h1").length]).toEqual([undefined, 1]);
});

test("§10.1.6 test 5: blocked storage keeps the flags for the visit; another page's flags do not count", async () => {
  localStorage.setItem("vegenus:intro:/p/[OTHER_PAGE]:v1", JSON.stringify({ seen: ["together"] }));
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "QuotaExceededError");
  });
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true); // another page's flag does not count
  document.getAnimations().forEach((a) => a.finish());
  await expect.poll(settled).toBe(true);
  await choose("Home");
  await toTogether();
  await frame();
  expect(settled(), "seen in memory").toBe(true);
});

test("§9 test 8 / §10.1.6 test 9: ten entrance, skip, signature, menu and mode cycles leave nothing running, listening or mounted", async () => {
  systemMotion();
  mount({ intro: "always", motion: undefined }, "a_dreamy", ["home", "memories", "together", "guestbook"]);
  serve([PLACES]);
  await ready();
  // Window and document listeners still attached (the shell's own, the menu's, the interval's, each signature's).
  const live = new Set<string>();
  const ids = new WeakMap<object, number>();
  let next = 0;
  const id = (f: object) => ids.get(f) ?? (ids.set(f, ++next), next);
  const key = (target: EventTarget, type: string, f: unknown, options?: boolean | AddEventListenerOptions) =>
    `${target === window ? "w" : "d"}:${type}:${typeof options === "boolean" ? options : !!options?.capture}:${id(f as object)}`;
  for (const target of [window, document] as EventTarget[]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type, f, options) => {
      if (f) live.add(key(target, type, f, options));
      return add(type, f, options);
    });
    vi.spyOn(target, "removeEventListener").mockImplementation((type, f, options) => {
      if (f) live.delete(key(target, type, f, options));
      return remove(type, f, options);
    });
  }
  const tap = () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  const kinds = () => [...live].map((k) => k.slice(0, k.lastIndexOf(":"))).sort(); // effects re-subscribe with new functions
  let after1: string[] = [];
  let watchers = 0;
  for (let i = 0; i < 10; i++) {
    await toTogether();
    await expect.poll(landing).toBe(true);
    skip()?.click();
    tap();
    await expect.poll(settled).toBe(true);
    await choose("Memories");
    await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
    system.reduce = true; // to Static mid-signature, then back to Page
    system.listeners.forEach((f) => f());
    await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
    system.reduce = false;
    system.listeners.forEach((f) => f());
    await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
    await choose("Home");
    await expect.poll(() => heading()?.textContent).not.toBe("Memories");
    tap();
    await frame();
    // The background's own regroup (§5: shapes shift on a section change, then settle) is bounded, never stopped by input;
    // so is the menu button's close-to-logo swap (T4.7), a control changing state rather than an entrance.
    const left = document.getAnimations().filter((a) => a.playState === "running");
    const decor = (a: Animation) => ((a.effect as KeyframeEffect).target as Element).matches("[data-ground] > i, [data-fab]"); // not the Q70 [data-fx]
    // T4.7: the hero's idle float, sway and glow are the boards' endless CSS loops (Page mode only; Static and Reduce
    // motion stop them), not motion left over by a cycle.
    const idle = (a: Animation) => ((a.effect as KeyframeEffect).target as Element).matches("[data-motif] *");
    const ended = left.filter((a) => !idle(a));
    const named = (a: Animation) => ((a.effect as KeyframeEffect).target as Element).outerHTML.slice(0, 80);
    expect(ended.filter((a) => !decor(a)).map(named), `cycle ${i}: a tap leaves nothing running`).toEqual([]);
    expect(ended.every((a) => Number(a.effect!.getComputedTiming().endTime) <= ms(getComputedStyle(document.documentElement).getPropertyValue("--dur-route"))), "the regroup ends within the route").toBe(true);
    // The card is released on the commit after the tap, long before the route's own interval would end.
    await expect.poll(() => document.documentElement.dataset.card, { timeout: 100 }).toBeUndefined();
    if (i === 0) [after1, watchers] = [kinds(), system.listeners.size];
  }
  // A leak grows with the cycles; a listener still being torn down a frame after a cycle does not.
  const grown = [...new Set(kinds())].filter((k) => kinds().filter((x) => x === k).length > after1.filter((x) => x === k).length);
  expect(grown, "no listener piles up over the cycles").toEqual([]);
  expect(system.listeners.size, "nor any Reduce motion watcher").toBe(watchers);
  const html = document.documentElement.dataset;
  expect([html.card, html.landing, host.querySelectorAll("[data-impact], [data-shadow]").length]).toEqual([undefined, undefined, 0]);
});

test("§10.1.3 D: the gold perimeter lies over the slab's outline, the drawing's frame in the box's centre", async () => {
  mount({}, "d_elegant", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  const [map, trace] = [box().getBoundingClientRect(), impact()[1].getBoundingClientRect()];
  expect(Math.abs(trace.top + trace.height / 2 - (map.top + map.height / 2)), "centred").toBeLessThan(2);
  expect(trace.width / trace.height, "the drawing's 480 × 560").toBeCloseTo(480 / 560, 2);
  expect(trace.height / map.height).toBeCloseTo(0.94, 2);
});

// Review fixes (T4.6 step 4).
// Where layout puts an element, without the transforms of the route slide or the card's return (offsetTop ignores them).
const layoutTop = (el: HTMLElement) => {
  let y = 0;
  for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) y += at.offsetTop;
  return y;
};
test("§10.1.5 review: Skip pressed with a pointer settles and hands focus to the heading", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  await userEvent.click(skip()!);
  await expect.poll(settled).toBe(true);
  await expect.poll(() => document.activeElement).toBe(heading());
});

test.each([
  ["the menu open", async () => userEvent.click(menu())],
  ["a hidden tab", async () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  }],
] as const)("§10.1.5 review: with %s when the places arrive, no entrance starts and Together stays unseen", async (_, act) => {
  mount({}, "a_dreamy", TOG);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/guest/list") await held;
    return new Response(JSON.stringify(url === "/api/guest/list" ? { items: PLACES } : { urls: {} }), { status: 200 });
  }));
  await ready();
  await choose("Together");
  await expect.poll(() => heading()?.textContent).toBe("Together");
  document.getAnimations().forEach((a) => a.finish());
  await act();
  release();
  await expect.poll(() => places().length).toBe(5);
  await frame();
  expect(settled()).toBe(true);
  expect(localStorage.getItem(SEEN)).toBeNull();
});

test("§10.1.4 review: an empty map plays nothing and keeps the welcome for when places are added", async () => {
  mount({}, "a_dreamy", TOG);
  serve([[]]);
  await ready();
  await choose("Together");
  await expect.poll(() => main().querySelector("ul")).toBeTruthy();
  await frame();
  await frame();
  expect(settled()).toBe(true);
  expect(localStorage.getItem(SEEN)).toBeNull();
});

test("§10.1.5 review: at 320 px with 200 % Vietnamese text, settling never moves the places (a tap lands where it was aimed)", async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  mount({ lang: "vi" }, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await choose("Bên nhau");
  await expect.poll(() => places().length).toBe(5);
  await expect.poll(landing).toBe(true);
  const before = layoutTop(places()[1] as HTMLElement);
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await expect.poll(settled).toBe(true);
  expect(layoutTop(places()[1] as HTMLElement)).toBe(before);
});

test("§10.1.6 test 5 review: the flags belong to the page's address; another page plays its own welcome", async () => {
  mount({}, "a_dreamy", TOG, "", "home", { page: "[PAGE_A]" });
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  expect(JSON.parse(localStorage.getItem("vegenus:intro:/p/[PAGE_A]:v1")!).seen).toEqual(["together"]);
  root?.unmount();
  host.remove();
  mount({}, "a_dreamy", TOG, "", "home", { page: "[PAGE_B]" });
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
});

test("§10.1.5 re-review: the reserved Skip box never stretches the turn buttons (320 px, 200 % Vietnamese, intro Off)", async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  mount({ lang: "vi", intro: "off" }, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await choose("Bên nhau");
  await expect.poll(() => places().length).toBe(5);
  const row = [...main().querySelectorAll("button")].find((b) => b.textContent === "Bỏ qua mở đầu")!.parentElement!;
  const [turn, , reserved] = [...row.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height);
  expect(reserved, "the Vietnamese label wraps").toBeGreaterThan(turn);
  expect(turn, "a turn button keeps its own height").toBeLessThan(reserved * 0.75);
});

test("§10.1.5 re-review: focus that reaches Skip late (a browser focusing it after the press) still ends on the heading", async () => {
  mount({}, "a_dreamy", TOG);
  serve([PLACES]);
  await ready();
  await toTogether();
  await expect.poll(landing).toBe(true);
  const button = skip()!;
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  button.focus(); // as a mousedown would, in an engine that still focuses after a cancelled pointerdown
  await expect.poll(settled).toBe(true);
  await expect.poll(() => document.activeElement).toBe(heading());
});

// T4.6 step 5 (guest motion §10.2): one signature entrance per other section. Each section has one decorative element
// (`[data-sig]`, aria-hidden) whose resting pose is the still; an eligible arrival moves it there in the theme's own
// gesture over the section's `--dur-intro-*`, under the replay policy of §10.1.4 (one family flag per section, G3 one
// for every memory, G6 and G8 on a deliberate open). G7 plays on each confirmed submission, outside the flags.
const INTRO: Record<string, [number, number, number, number, number, number, number]> = {
  // home, zodiac, memories, album, wishes, form edge, settings
  a_dreamy: [900, 800, 560, 640, 520, 240, 200],
  b_cosmic: [960, 900, 600, 680, 560, 260, 220],
  c_cozy: [760, 720, 520, 560, 460, 220, 180],
  d_elegant: [600, 640, 420, 480, 380, 180, 160],
};
const FAMILIES = ["home", "zodiac", "memories", "album", "wishes", "form-edge", "settings"];
test("§10.2.1 tokens: each theme's intro duration per section", () => {
  const html = document.documentElement;
  for (const theme of THEMES) {
    html.dataset.theme = theme;
    const css = getComputedStyle(html);
    expect(FAMILIES.map((f) => ms(css.getPropertyValue(`--dur-intro-${f}`))), theme).toEqual(INTRO[theme]);
    const read = (name: string) => css.getPropertyValue(name).trim().replace(/\s/g, "");
    expect([read("--ease-settle"), read("--ease-impact-overshoot"), read("--intro-return-ratio")], theme).toEqual(["cubic-bezier(.22,1,.36,1)", "cubic-bezier(.34,1.56,.64,1)", ".40"]);
  }
});

const sig = (family: string) => host.querySelector<HTMLElement>(`[data-sig="${family}"]`);
const signing = (family: string) => [...(sig(family)?.children ?? [])].flatMap(anims);
const endOf = (runs: Animation[]) => Math.max(...runs.map((a) => Number(a.effect!.getComputedTiming().endTime)));
const flags = () => JSON.parse(localStorage.getItem(SEEN) ?? "{}").seen ?? [];
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
// The theme's own gesture: A a glass edge resolving, B an orbit aligning, C paper settling, D a hairline extending.
const GESTURE: Record<string, RegExp> = { a_dreamy: /scale\(0\.94\)/, b_cosmic: /rotate\(-24deg\)/, c_cozy: /translateY\(-10px\)/, d_elegant: /scaleX\(0\)/ };

test.each(THEMES)("§10.2.2, %s: Memories and Home enter in the theme's own gesture over their tokens, beside the text, never over it", async (theme) => {
  await page.viewport(320, 640);
  mount({}, theme, FAN);
  serve([[memory(1)]]);
  await ready();
  await choose("Memories");
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  expect(endOf(signing("memories"))).toBe(INTRO[theme][2]);
  expect(String((signing("memories")[0].effect as KeyframeEffect).getKeyframes()[0].transform)).toMatch(GESTURE[theme]);
  expect((signing("memories")[0].effect as KeyframeEffect).getTiming().easing, "the theme's curve token").toBe(theme === "c_cozy" ? "cubic-bezier(0.34, 1.56, 0.64, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)");
  expect(document.activeElement, "focus is on the heading at once").toBe(heading());
  document.getAnimations().forEach((a) => a.finish());
  for (const text of main().querySelectorAll("h1, header p")) expect(overlaps(sig("memories")!.getBoundingClientRect(), text.getBoundingClientRect()), text.textContent!).toBe(false);
  await choose("Home");
  await expect.poll(() => signing("home").length).toBeGreaterThan(0);
  expect(endOf(signing("home"))).toBe(INTRO[theme][0]);
});

test("§10.2.2 Home: the photo group takes its places with the motif; names, counter and note never move", async () => {
  more = { home: { lang: "en", body: "[NOTE]", lang_alt: null, body_alt: null, start_date: "2020-02-29", picks: [{ id: "00000000-0000-0000-0000-000000009001", alt: "[ALT_1]", alt_alt: null, lang: "en", lang_alt: null, width: 4, height: 3 } as never] } };
  mount({}, "a_dreamy", FAN, "", "together");
  serve([[]]);
  await ready();
  await choose("Home");
  await expect.poll(() => signing("home").length).toBeGreaterThan(0);
  expect(anims(host.querySelector("#photo-stack")!).length, "the photo group").toBe(1);
  for (const el of main().querySelectorAll("h1, p")) expect(anims(el), el.textContent!).toHaveLength(0);
});

test("§10.2.1 First time only: the family is marked when it starts, the next arrival rests; direct arrival and Back play nothing", async () => {
  mount({}, "a_dreamy", FAN, "", "together");
  serve([[memory(1)]]);
  await ready();
  expect(sig("home") ?? null, "not on the page shown").toBeNull();
  await choose("Wishes");
  await expect.poll(() => signing("guestbook").length).toBeGreaterThan(0);
  expect(endOf(signing("guestbook"))).toBe(520);
  expect(flags()).toEqual(["guestbook"]);
  await choose("Memories");
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  await choose("Wishes");
  await expect.poll(() => heading()?.textContent).toBe("Wishes");
  await frame();
  expect(signing("guestbook"), "seen: at rest").toHaveLength(0);
  expect(sig("guestbook"), "the still is there").toBeTruthy();
  history.back();
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await frame();
  expect(signing("memories"), "Back restores").toHaveLength(0);
  root?.unmount();
  host.remove();
  localStorage.clear();
  mount({}, "a_dreamy", FAN, "", "memories");
  serve([[memory(1)]]);
  await ready();
  await frame();
  expect([signing("memories").length, localStorage.getItem(SEEN)], "a direct arrival").toEqual([0, null]);
});

test("§10.2.1 review: one failed write (a passing quota error) never hides the flags written after it", async () => {
  mount({}, "a_dreamy", FAN, "", "together");
  serve([[memory(1)]]);
  await ready();
  const real = Storage.prototype.setItem;
  let fail = true;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (fail && key.startsWith("vegenus:intro:")) {
      fail = false;
      throw new DOMException("full", "QuotaExceededError");
    }
    return real.call(this, key, value);
  });
  await choose("Wishes"); // its flag fails to write
  await expect.poll(() => signing("guestbook").length).toBeGreaterThan(0);
  await choose("Memories"); // this one is written
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  await choose("Wishes");
  await expect.poll(() => heading()?.textContent).toBe("Wishes");
  await choose("Memories");
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await frame();
  expect([signing("guestbook").length, signing("memories").length], "both seen in this visit").toEqual([0, 0]);
});

test("§10.2.1 Always: in full first in the visit, then 40 % of it, opacity only; Off, Static and Reduce motion play nothing", async () => {
  mount({ intro: "always" }, "c_cozy", FAN);
  serve([[memory(1)]]);
  await ready();
  await choose("Memories");
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  document.getAnimations().forEach((a) => a.finish());
  document.documentElement.style.setProperty("--intro-return-ratio", ".5"); // read from the token, not a fixed .4
  await choose("Home");
  await choose("Memories");
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  expect(endOf(signing("memories"))).toBe(520 * 0.5);
  expect(signing("memories").some((a) => Object.keys((a.effect as KeyframeEffect).getKeyframes()[0]).includes("transform")), "opacity only").toBe(false);
  // Back never replays: Home's entrance (a return here) must not come back with Memories.
  await choose("Home");
  await expect.poll(() => signing("home").length).toBeGreaterThan(0);
  history.back();
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await frame();
  expect(signing("memories"), "Back under Always").toHaveLength(0);
  for (const prefs of [{ intro: "off" }, { mode: "static" }, { motion: "reduce" }]) {
    root?.unmount();
    host.remove();
    localStorage.clear();
    mount(prefs, "a_dreamy", FAN);
    serve([[memory(1)]]);
    await expect.poll(() => menu()).toBeTruthy();
    await choose("Memories");
    await expect.poll(() => heading()?.textContent).toBe("Memories");
    await frame();
    expect(signing("memories"), JSON.stringify(prefs)).toHaveLength(0);
    expect(getComputedStyle(sig("memories")!).display, "the still shows").not.toBe("none");
  }
});

test("§10.2.1 interaction wins: a tap, a key or a hidden tab settles the signature at once and the action goes through", async () => {
  mount({ intro: "always" }, "b_cosmic", FAN);
  serve([[memory(1)]]);
  await ready();
  for (const act of ["tap", "key", "hidden"]) {
    await choose(act === "key" ? "Wishes" : act === "tap" ? "Memories" : "Home");
    const family = act === "key" ? "guestbook" : act === "tap" ? "memories" : "home";
    await expect.poll(() => signing(family).length).toBeGreaterThan(0);
    if (act === "tap") document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    if (act === "key") document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    if (act === "hidden") {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    }
    expect(signing(family), act).toHaveLength(0);
    delete (document as { hidden?: boolean }).hidden;
  }
});

test("§10.2.2 Zodiac: the guardians' frame enters over its token", async () => {
  more = { zodiac: { default_system: "western", partners: [] } };
  mount({}, "d_elegant", ["home", "zodiac"]);
  await ready();
  await choose("Zodiac");
  await expect.poll(() => signing("zodiac").length).toBeGreaterThan(0);
  expect(endOf(signing("zodiac"))).toBe(640);
  expect(flags()).toEqual(["zodiac"]);
});

test("§10.2.2 G3: opening a memory wakes the binding once for all memories; Back to the list does not replay the list", async () => {
  mount({}, "a_dreamy", FAN);
  serve([[memory(1), memory(2)]]);
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(2);
  document.getAnimations().forEach((a) => a.finish());
  cards()[0].querySelector("a")!.click();
  await expect.poll(() => signing("album").length).toBeGreaterThan(0);
  expect(endOf(signing("album"))).toBe(640);
  expect(flags()).toEqual(["memories", "album"]);
  main().querySelector<HTMLAnchorElement>("a")!.click(); // the album's Back row
  await expect.poll(() => cards().length).toBe(2);
  await frame();
  expect(signing("memories"), "Back from the album").toHaveLength(0);
  cards()[1].querySelector("a")!.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_2]");
  await frame();
  expect(signing("album"), "one family flag").toHaveLength(0);
});

test("§10.2.2 G6 and G7: the writing edge opens once by the policy and stays put on the opening focus; the seal plays on each sent wish", async () => {
  mount({}, "a_dreamy", FAN, "", "guestbook");
  serve([[]]);
  await ready();
  const leave = () => [...main().querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!;
  await expect.poll(leave).toBeTruthy();
  leave().click();
  await expect.poll(() => signing("form").length).toBeGreaterThan(0);
  expect(endOf(signing("form"))).toBe(240);
  await frame();
  expect(signing("form").length, "the sheet's own focus on the name field").toBeGreaterThan(0);
  await userEvent.type(host.querySelector("#wish-name")!, "[GUEST]");
  expect(signing("form"), "typing settles it").toHaveLength(0);
  expect(flags()).toEqual(["form"]);
  await userEvent.type(host.querySelector("#wish-body")!, "[WISH_TEXT]");
  await userEvent.click(host.querySelector("#wish-consent")!);
  [...host.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find((b) => b.textContent === "Send wish")!.click();
  await expect.poll(() => signing("sent").length).toBeGreaterThan(0);
  expect(endOf(signing("sent"))).toBe(240);
});

test("§10.2.2 G8 in Static: the still edge, no entrance and no flag", async () => {
  mount({ mode: "static" }, "d_elegant", FAN);
  await expect.poll(() => menu()).toBeTruthy();
  await choose("Settings");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  await frame();
  expect([signing("settings").length, localStorage.getItem(SEEN)]).toEqual([0, null]);
  expect(getComputedStyle(sig("settings")!).display).not.toBe("none");
});

test("§10.2.2 G8: opened from the menu its edge resolves once by the policy", async () => {
  mount({}, "d_elegant", FAN);
  await ready();
  await choose("Settings");
  await expect.poll(() => signing("settings").length).toBeGreaterThan(0);
  expect(endOf(signing("settings"))).toBe(160);
  expect(flags()).toEqual(["settings"]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull();
  await choose("Settings");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  await frame();
  expect(signing("settings"), "seen").toHaveLength(0);
});

// Review fixes (step 5).
test.each(THEMES)("§10.2.1 review, %s: nothing of the signature is painted over the heading or intro mid-entrance (320 px)", async (theme) => {
  await page.viewport(320, 640);
  more = { copy: { "memories.intro": { en: "[INTRO]" } } };
  mount({}, theme, FAN);
  serve([[memory(1)]]);
  await ready();
  await choose("Memories");
  await expect.poll(() => signing("memories").length).toBeGreaterThan(0);
  await expect.poll(() => main().querySelectorAll("h1, header p").length).toBe(2);
  const box = sig("memories")!;
  const clips = getComputedStyle(box).overflow !== "visible";
  const texts = [...main().querySelectorAll("h1, header p")].map((el) => el.getBoundingClientRect());
  for (const at of [0.05, 0.1, 0.2, 0.4]) {
    for (const a of signing("memories")) a.currentTime = Number(a.effect!.getComputedTiming().endTime) * at;
    for (const piece of box.children) {
      const r = piece.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      // What is painted: the piece, cut to the row when the row clips.
      const shown = clips ? new DOMRect(Math.max(r.left, b.left), Math.max(r.top, b.top), Math.min(r.right, b.right) - Math.max(r.left, b.left), Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) : r;
      for (const t of texts) expect(shown.width > 0 && shown.height > 0 && overlaps(shown, t), `${at}`).toBe(false);
    }
  }
});

test("§10.2.1 review: focus the guest moves (Tab to a control) settles the signature", async () => {
  mount({ intro: "always" }, "a_dreamy", FAN);
  serve([[]]);
  await ready();
  await choose("Wishes");
  await expect.poll(() => signing("guestbook").length).toBeGreaterThan(0);
  await frame();
  await frame();
  [...main().querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!.focus();
  expect(signing("guestbook")).toHaveLength(0);
});

test("§10.2.2 review: in a visit run from memory (no album history entry), the album's Back row never replays the list", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy", mode: "page", motion: "full", intro: "always" }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "webgl2" ? { getExtension: () => null } : null)) as never);
  serve([[memory(1)]]);
  history.replaceState(null, "", "/g");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: { ...SUMMARY, sections: FAN }, section: "home", cred: "[TOKEN]" }));
  await ready();
  await choose("Memories");
  await expect.poll(() => cards().length).toBe(1);
  document.getAnimations().forEach((a) => a.finish());
  cards()[0].querySelector("a")!.click();
  await expect.poll(() => heading()?.textContent).toBe("[TITLE_1]");
  main().querySelector<HTMLAnchorElement>("a")!.click(); // the Back row: no history entry here
  await expect.poll(() => cards().length).toBe(1);
  await frame();
  expect(signing("memories")).toHaveLength(0);
});
