/// <reference types="@vitest/browser-playwright" />
import "../../../themes/a_dreamy/tokens.css";
import "../../../themes/b_cosmic/tokens.css";
import "../../../themes/c_cozy/tokens.css";
import "../../../themes/d_elegant/tokens.css";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { GuestApp } from "./guest-app";

// T5.3 step 7: World's DOM chrome as on the approved boards (`.design/world/world.css`): the names pill beside the
// corner logo, the menu mark on the logo (A-C; D's ribbon has none), the station card with the display-size heading and
// its buttons (turns, door, back outside, then the accent open button, also inside a room), and the "· Home" label pills
// with the current one in accent. Software WebGL (the probe's performance-caveat check relaxed), no motion of the world's
// own after an input, the frame-rate rule off. Placeholder data only.
vi.mock("./three/monitor", async (original) => {
  const m = await original<typeof import("./three/monitor")>();
  return { ...m, IDLE_MS: 0, createSampler: () => ({ add() {}, clear() {} }) };
});

const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"] as const;
type Theme = (typeof THEMES)[number];
const memory = (n: number) => ({
  id: `00000000-0000-0000-0000-00000000a0${String(n).padStart(2, "0")}`, kind: "memory", lang: "en", title: `[MEMORY_${n}]`, body: null, lang_alt: null, title_alt: null, body_alt: null,
  event_date: null, date_precision: null, sort_order: n, media: [],
});

let root: Root | null = null;
let host: HTMLElement;
function softwareWebgl() {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
}
function mount(theme: Theme, section: string, { corner, at = "", lang }: { corner?: "left" | "right"; at?: string; lang?: "vi" } = {}) {
  softwareWebgl();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const list = url === "/api/guest/list" ? JSON.parse(String(init?.body ?? "{}")).section : null;
    return new Response(JSON.stringify(list ? { items: list === "memories" ? [memory(1), memory(2)] : [] } : {}), { status: 200 });
  }));
  const summary: GuestSummary = {
    theme, default_lang: "en", sections: ["home", "memories", "together", "guestbook", "zodiac"], names: ["[PARTNER_A]", "[PARTNER_B]"],
    timezone: "UTC", languages_ready: ["en", "vi"], copy: {}, home: null,
  };
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, motion: "full", mode: "world", corner, lang }));
  history.replaceState(null, "", `/g/${section}${at}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary, section: section as never }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
  history.replaceState(null, "", "/");
});

const $ = <E extends HTMLElement = HTMLElement>(q: string) => host.querySelector<E>(q);
const byId = (id: string) => $(`#${id}`)!;
const box = (el: Element | null) => el!.getBoundingClientRect();
const shown = (el: Element | null) => !!el && el.checkVisibility({ visibilityProperty: true });
const live = () => document.documentElement.dataset.scene === "live";
// A token's computed value in the current theme: a probe element styled with it.
function token(prop: string, name: string) {
  const probe = document.createElement("i");
  probe.style.setProperty(prop, `var(${name})`);
  host.append(probe);
  const value = getComputedStyle(probe).getPropertyValue(prop);
  probe.remove();
  return value;
}
const names = () => $("[data-names]");
const labels = () => [...host.querySelectorAll<HTMLButtonElement>("[data-world] [data-labels] button")];
async function atScene(theme: Theme, section: string, more: Parameters<typeof mount>[2] = {}) {
  mount(theme, section, more);
  await expect.poll(live, { timeout: 20000 }).toBe(true);
}

describe.each(THEMES)("%s", (theme) => {
  test("the names pill sits beside the corner logo on a surface; the station card's heading is display size, the open button last and in accent", async () => {
    await page.viewport(390, 844);
    await atScene(theme, "home");
    const menu = box(byId("guest-menu"));
    const pill = box(names());
    expect(names()!.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
    expect(names()!.hasAttribute("data-chrome")).toBe(true); // the in-scene labels keep clear of it
    expect(pill.left).toBeGreaterThanOrEqual(menu.right + 8);
    expect(Math.abs((pill.top + pill.bottom) / 2 - (menu.top + menu.bottom) / 2)).toBeLessThan(4);
    expect(getComputedStyle(names()!).fontFamily).toBe(token("font-family", "--font-display"));
    // the station card: the heading at the display size, the open button last and in accent
    const display = token("font-size", "--fs-display");
    expect(parseFloat(display)).toBeGreaterThan(30);
    expect(getComputedStyle(byId("world-station")).fontSize).toBe(display);
    const buttons = [...byId("world-station").parentElement!.querySelectorAll("button")].filter(shown);
    expect(buttons.at(-1)).toBe(byId("world-open"));
    const accent = token("background-color", "--menu-item-active-bg");
    expect(getComputedStyle(byId("world-open")).backgroundColor).toBe(accent);
    for (const b of buttons.slice(0, -1)) expect(getComputedStyle(b).backgroundColor).not.toBe(accent);
    expect(byId("world-open").textContent?.trim()).toBe("Open");
    for (const b of buttons) {
      expect(box(b).width).toBeGreaterThanOrEqual(44);
      expect(box(b).height).toBeGreaterThanOrEqual(44);
    }
    for (const b of buttons) expect(getComputedStyle(b).borderTopLeftRadius).toBe(token("border-top-left-radius", "--radius-pill")); // D's are square
    // the menu mark: A-C put it on the logo's bottom right, D's ribbon has none
    const mark = $("#guest-menu [data-menu-mark]");
    if (theme === "d_elegant") expect(shown(mark)).toBe(false);
    else {
      expect(shown(mark)).toBe(true);
      expect([box(mark).width, box(mark).height]).toEqual([24, 24]);
      expect(Math.abs(box(mark).right - menu.right)).toBeLessThanOrEqual(3);
      expect(Math.abs(box(mark).bottom - menu.bottom)).toBeLessThanOrEqual(3);
      expect(getComputedStyle(mark!).borderTopColor).toBe(token("border-top-color", "--accent"));
    }
  });

  test("the station labels are small pills marked with a dot, the current one in accent", async () => {
    await page.viewport(390, 844);
    await atScene(theme, "memories");
    await userEvent.keyboard("{Escape}"); // Memories opens its sheet on arrival; the labels are over the open scene
    await expect.poll(() => labels().length, { timeout: 15000 }).toBeGreaterThan(0);
    // the station's name never breaks inside a word (the boards' C phone did: "Memorie / s"); the buttons stay in the card
    const name = byId("world-station");
    const lines = document.createRange();
    lines.selectNodeContents(name);
    expect(new Set([...lines.getClientRects()].map((r) => Math.round(r.top))).size).toBe(1);
    const card = box(name.parentElement);
    const buttons = [...name.parentElement!.querySelectorAll("button")].filter(shown);
    for (const b of buttons) {
      expect(box(b).left).toBeGreaterThanOrEqual(card.left);
      expect(box(b).right).toBeLessThanOrEqual(card.right);
    }
    expect(new Set(buttons.map((b) => box(b).top)).size).toBe(1); // the buttons move as one group (boards: #actions)
    const [current, ...rest] = labels();
    expect(current.getAttribute("aria-current")).toBe("location");
    // the dot is decoration drawn by CSS, not part of the label's accessible name
    await expect.element(page.getByRole("button", { name: "Memories", exact: true })).toBe(current);
    const dot = getComputedStyle(current, "::before");
    expect([dot.width, dot.height, dot.borderTopLeftRadius]).toEqual(["3px", "3px", "50%"]);
    expect(getComputedStyle(current).fontSize).toBe(token("font-size", "--fs-xs"));
    expect(getComputedStyle(current).fontWeight).toBe("600");
    expect(getComputedStyle(current).backgroundColor).toBe(token("background-color", "--menu-item-active-bg"));
    for (const other of rest) expect(getComputedStyle(other).backgroundColor).toBe(token("background-color", "--bg"));
  });
});

test.each([[390, 844], [820, 1180], [1440, 900]])("%i × %i: the station card and the masthead sit where the boards put them", async (w, h) => {
  await page.viewport(w, h);
  await atScene("a_dreamy", "home");
  // the masthead: 16 px from the edges on the phone, 24 px from tablet width; the names 12, 16 and 20 px from the logo
  const [edge, gap] = w === 390 ? [16, 12] : w === 820 ? [24, 16] : [24, 20];
  const menu = box(byId("guest-menu"));
  expect([menu.left, menu.top]).toEqual([edge, edge]);
  expect(box(names()).left).toBe(menu.right + gap);
  expect(Math.abs((box(names()).top + box(names()).bottom) / 2 - (menu.top + 28))).toBeLessThan(1);
  await userEvent.click(byId("guest-menu")); // the fan opens from the logo
  await expect.poll(() => host.querySelector("#guest-nav li")).toBeTruthy();
  const li = getComputedStyle(host.querySelector("#guest-nav li")!);
  expect([li.top, li.left]).toEqual([`${edge}px`, `${edge + 2}px`]);
  await userEvent.keyboard("{Escape}");
  const card = box(byId("world-station").parentElement);
  if (w === 390) expect([card.left, card.right, card.bottom]).toEqual([20, 370, 844 - 28]);
  if (w === 820) expect([card.left, card.right, card.bottom]).toEqual([130, 690, 1180 - 36]);
  if (w === 1440) {
    expect([card.left, card.bottom]).toEqual([36, 900 - 40]);
    expect(card.width).toBeGreaterThanOrEqual(274);
    expect(card.width).toBeLessThan(360); // as wide as its heading and buttons
  }
});

test("phone: the names step aside while the sheet is up; the laptop keeps them; Page mode has none", async () => {
  await page.viewport(390, 844);
  await atScene("a_dreamy", "home");
  await userEvent.click(byId("world-open"));
  await expect.poll(() => shown(names())).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => shown(names())).toBe(true);
  await page.viewport(1440, 900);
  await userEvent.click(byId("world-open"));
  await expect.poll(() => shown(byId("world-close"))).toBe(true);
  expect(shown(names())).toBe(true);
  root!.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy", motion: "full", mode: "page" }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: { theme: "a_dreamy", default_lang: "en", sections: ["home"], names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC", languages_ready: ["en"], copy: {}, home: null }, section: "home" }));
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 10000 }).toBe("page"); // after the probe (on idle, up to 2 s)
  expect(names()).toBeNull();
  expect($("#guest-menu [data-menu-mark]")).toBeNull();
});

test("logo on the right: the names pill sits to its left", async () => {
  await page.viewport(390, 844);
  await atScene("a_dreamy", "home", { corner: "right" });
  expect(box(names()).right).toBeLessThanOrEqual(box(byId("guest-menu")).left - 8);
});

test("inside a room the card keeps Back outside and the accent open button, last", async () => {
  await page.viewport(390, 844);
  await atScene("c_cozy", "memories", { at: "#inside" }); // C's wide name puts the buttons on their own row
  await expect.poll(() => $("[data-world]")?.dataset.room, { timeout: 20000 }).toBe("in");
  const buttons = [...byId("world-station").parentElement!.querySelectorAll("button")].filter(shown);
  expect(buttons).toEqual([byId("world-exit"), byId("world-open")]);
  expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Back outside", "Open"]);
  expect(box(buttons[0]).top).toBe(box(buttons[1]).top);
});

test("Vietnamese room actions fit a narrow phone at increased text size", async () => {
  await page.viewport(320, 760);
  await atScene("c_cozy", "memories", { at: "#inside", lang: "vi" });
  await expect.poll(() => $("[data-world]")?.dataset.room, { timeout: 20000 }).toBe("in");
  const html = document.documentElement;
  const size = html.style.fontSize;
  html.style.fontSize = "200%";
  try {
    const card = box(byId("world-station").parentElement);
    for (const [id, label] of [["world-exit", "Ra ngoài"], ["world-open", "Mở"]]) {
      const button = byId(id);
      expect(button.textContent?.trim()).toBe(label);
      const bounds = box(button);
      expect(bounds.left).toBeGreaterThanOrEqual(card.left);
      expect(bounds.right).toBeLessThanOrEqual(card.right);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
  } finally {
    html.style.fontSize = size;
  }
});

// Boards: the station labels step aside while the menu is open (`#menu-list:not([hidden]) + #pins`), so the fan reads
// on its own and Tab does not reach a label under it.
test("the station labels hide while the menu is open and come back when it closes", async () => {
  await page.viewport(390, 844);
  await atScene("a_dreamy", "home");
  await expect.poll(() => labels().length, { timeout: 15000 }).toBeGreaterThan(0);
  expect(labels().every(shown)).toBe(true);
  await userEvent.click(byId("guest-menu"));
  await expect.poll(() => labels().some(shown)).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => labels().every(shown)).toBe(true);
});

// The orrery round (owner, 2026-12-12: the pop-up menu "looks not too good"): the fan sat over the names pill and the
// station card stayed focusable under it. While the menu is open both step aside, the scene dims under a scrim, and
// keyboard focus rings the round bubble rather than a square around the item.
test("while the menu is open the names pill and the station card step aside over a scrim, and focus rings the bubble", async () => {
  await page.viewport(390, 844);
  await atScene("a_dreamy", "home");
  await expect.poll(() => shown(byId("world-open")), { timeout: 15000 }).toBe(true);
  const card = () => byId("world-open").closest("footer")!;
  expect([shown(names()), getComputedStyle(card()).visibility]).toEqual([true, "visible"]);
  byId("guest-menu").focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => [getComputedStyle(names()!).visibility, getComputedStyle(card()).visibility]).toEqual(["hidden", "hidden"]);
  const scrim = [...host.querySelectorAll<HTMLElement>("div[aria-hidden='true']")].find((x) => getComputedStyle(x).position === "fixed" && getComputedStyle(x).zIndex === "20");
  expect(getComputedStyle(scrim!).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  await userEvent.keyboard("{Tab}");
  const item = document.activeElement!.closest("li a, li button") as HTMLElement;
  expect(getComputedStyle(item).outlineStyle).toBe("none");
  expect(getComputedStyle(item.querySelector("span")!).outlineStyle).toBe("solid");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => [getComputedStyle(names()!).visibility, getComputedStyle(card()).visibility]).toEqual(["visible", "visible"]);
});

test("no names, no pill (an empty bordered box would still count as chrome)", async () => {
  await page.viewport(390, 844);
  softwareWebgl(); // else a GPU with the performance caveat (CI's) falls back to the still
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy", motion: "full", mode: "world" }));
  history.replaceState(null, "", "/g/home");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: { theme: "a_dreamy", default_lang: "en", sections: ["home"], names: [null, null], timezone: "UTC", languages_ready: ["en"], copy: {}, home: null }, section: "home" }));
  await expect.poll(() => document.documentElement.dataset.mode).toBe("world");
  expect(names()).toBeNull();
});

// Whole-unit review: the room hint sits above the station card, whatever the card's height (a name and its buttons on
// two rows, a larger tablet card).
test.each([["c_cozy", 390, 844], ["a_dreamy", 820, 1180], ["a_dreamy", 1440, 900]] as const)("%s %i × %i: the room hint is clear of the station card", async (theme, w, h) => {
  await page.viewport(w, h);
  await atScene(theme, "memories");
  if (shown(byId("world-close"))) await userEvent.click(byId("world-close")); // the phone and tablet open on the sheet
  await expect.poll(() => shown(byId("world-enter")), { timeout: 15000 }).toBe(true);
  await userEvent.click(byId("world-enter")); // the hint comes on arrival through the door
  const hint = () => $("[data-world] [data-hint]");
  await expect.poll(() => !!hint(), { timeout: 20000 }).toBe(true);
  const [a, b] = [box(hint()), box(byId("world-station").parentElement)];
  expect(a.right < b.left || a.left > b.right || a.bottom <= b.top - 8, `hint ${JSON.stringify(a)} card ${JSON.stringify(b)}`).toBe(true);
});

// Whole-unit review: theme D's ribbon reaches below the masthead (92 px) and the status card starts at 84 px; as on the
// board (D phone offline) the card lies over the ribbon's tip while the menu is closed.
test("d_elegant phone: the offline card lies over the ribbon's tip", async () => {
  await page.viewport(390, 844);
  await atScene("d_elegant", "home");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  const card = $("#guest-said")!.parentElement!;
  await expect.poll(() => box(card).height).toBeGreaterThan(0);
  const ribbon = box($("#guest-menu svg"));
  const tip = document.elementFromPoint((ribbon.left + ribbon.right) / 2, (box(card).top + ribbon.bottom) / 2);
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  expect(ribbon.bottom).toBeGreaterThan(box(card).top); // the overlap the board has
  expect(card.contains(tip)).toBe(true);
});
