/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { GuestApp } from "./guest-app";
import { LOGO_ART, MOTIF_ART } from "./theme-art";

// T4.7 (match the canvas): the shared parts every guest board draws the same way in its theme, the corner logo that
// opens the menu, the motif picture and the painted ground. Placeholder data only.
const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"];
const word = (en: string, vi: string) => ({ en, vi });
const SUMMARY: GuestSummary = {
  theme: "a_dreamy",
  default_lang: "vi",
  sections: ["home", "memories", "guestbook"],
  names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "UTC",
  languages_ready: ["en", "vi"],
  copy: { "home.greeting": word("Hello.", "Xin chào."), "home.days": word("Together for {days} days and counting.", "Bên nhau {days} ngày và còn tiếp.") },
  home: { lang: "vi", body: "[NOTE]", lang_alt: null, body_alt: null, start_date: "2020-02-29", picks: [] },
};

let root: Root | null = null;
let host: HTMLElement;
function mount(theme: string, prefs: object = {}, section = "home") {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ urls: {}, items: [], wishes: [] }), { status: 200 })));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, mode: "static", ...prefs }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section }));
}
afterEach(async () => {
  await page.viewport(414, 896);
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  for (const key of ["theme", "motion", "mode"]) delete document.documentElement.dataset[key];
});
const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
const shown = (el: Element | null) => !!el && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none" && Number(getComputedStyle(el).opacity) > 0;

test.each(THEMES)("%s: the corner logo is the menu button (a 44 px target at least); open, it turns into the close mark", async (theme) => {
  await page.viewport(390, 844);
  mount(theme);
  await expect.poll(() => menu()).toBeTruthy();
  const box = menu().getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const art = menu().querySelector("[data-fab='art']")!;
  const mark = menu().querySelector("[data-fab='close']")!;
  if (LOGO_ART[theme]) expect(art.querySelector("img")?.getAttribute("src")).toBe(LOGO_ART[theme]);
  else expect(art.querySelector("svg text")?.textContent).toBe("&"); // D: the ribbon with its ampersand
  expect(art.closest("[aria-hidden='true']"), "decor, the label names the button").toBeTruthy();
  expect(shown(art)).toBe(true);
  expect(shown(mark)).toBe(false);
  menu().click();
  await expect.poll(() => menu().getAttribute("aria-expanded")).toBe("true");
  await expect.poll(() => shown(mark)).toBe(true);
  expect(shown(art)).toBe(false);
});

test.each(THEMES)("%s: Home's motif is the board's picture, also in Static", async (theme) => {
  await page.viewport(390, 844);
  mount(theme);
  const img = () => host.querySelector<HTMLImageElement>("main [data-motif] img");
  await expect.poll(() => img()?.getAttribute("src")).toBe(MOTIF_ART[theme]);
  expect(img()!.alt).toBe("");
  await expect.poll(() => img()!.getBoundingClientRect().height).toBeGreaterThanOrEqual(200);
});

test.each(THEMES)("%s: the ground is the theme's painting, tall on phones and tablets, wide on laptops", async (theme) => {
  const ground = () => host.querySelector<HTMLElement>("[data-ground]")!;
  await page.viewport(390, 844);
  mount(theme);
  await expect.poll(() => getComputedStyle(ground()).backgroundImage).toContain(`theme-art/${theme}/ground-tall`);
  await page.viewport(1440, 900);
  await expect.poll(() => getComputedStyle(ground()).backgroundImage).toContain(`theme-art/${theme}/ground-wide`);
});

// G2/G5 boards: next to the corner logo a small "Vegenus" line in the theme's display face over the section title,
// 28 px on a phone and 40 px from the tablet up; the line is decor (the title is the heading).
test.each(THEMES)("%s: a section's header is the brand line over the title, beside the corner logo", async (theme) => {
  for (const [w, h, size] of [[390, 844, 28], [820, 1180, 40]] as const) {
    await page.viewport(w, h);
    mount(theme, { lang: "vi" }, "memories");
    const title = () => host.querySelector<HTMLElement>("main h1");
    await expect.poll(() => title()?.textContent).toBe("Kỷ niệm");
    const kicker = title()!.parentElement!.querySelector("[data-kicker]")!;
    expect(kicker?.textContent).toBe("Vegenus");
    expect(kicker.getAttribute("aria-hidden")).toBe("true");
    expect(kicker.compareDocumentPosition(title()!) & Node.DOCUMENT_POSITION_FOLLOWING, "the line sits above the title").toBeTruthy();
    expect(getComputedStyle(kicker).fontFamily).toBe(getComputedStyle(title()!).fontFamily);
    expect(parseFloat(getComputedStyle(title()!).fontSize), `${w} px`).toBe(size);
    const logo = menu().getBoundingClientRect();
    const head = title()!.getBoundingClientRect();
    expect(head.left, "beside the logo").toBeGreaterThanOrEqual(logo.right);
    expect(head.top, "in the logo's row").toBeLessThan(logo.bottom + 40);
    root?.unmount();
    host.remove();
  }
});
