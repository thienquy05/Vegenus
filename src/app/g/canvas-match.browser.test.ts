/// <reference types="@vitest/browser-playwright" />
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { say } from "./copy";
import { GuestApp, type Section } from "./guest-app";
import { LimitNotice } from "./views";
import { PrivacyNotice } from "../privacy/notice";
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
function mount(theme: string, prefs: object = {}, section: Section = "home", items: object[] = [], extra: Partial<GuestSummary> = {}, item?: string) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ urls: {}, items, entries: items, item: items[0] }), { status: 200 })));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, mode: "static", ...prefs }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: { ...SUMMARY, ...extra }, section, item }));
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

// G2 boards: year chips with counts (a pressed filter), the memories grouped by year under "[year] — n kỷ niệm", in a
// two-column grid of photo cards (an empty photo slot when a memory has no photo yet), a photo-count badge.
const mem = (n: number, date: string | null, media: object[] = []) => ({
  id: `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`, kind: "memory", lang: "vi", title: `[KỶ_NIỆM_${n}]`, body: null,
  lang_alt: null, title_alt: null, body_alt: null, event_date: date, date_precision: date && "day", sort_order: n, media,
});
const photo = (n: number) => ({ id: `00000000-0000-0000-0000-0000000001${String(n).padStart(2, "0")}`, kind: "photo", alt: null, alt_alt: null, lang: "vi", lang_alt: null, width: 4, height: 5 });
test.each(THEMES)("%s: Memories are year groups of photo cards, two columns on a phone, filtered by the year chips", async (theme) => {
  await page.viewport(390, 844);
  const items = [mem(1, "2024-03-01", [photo(1), photo(2), photo(3)]), mem(2, "2024-01-09"), mem(3, "2023-05-02", [photo(4)])];
  mount(theme, { lang: "vi" }, "memories", items);
  const chips = () => [...host.querySelectorAll<HTMLButtonElement>('main [role="group"] button')];
  await expect.poll(() => chips().length).toBe(3);
  expect(host.querySelector('main [role="group"]')?.getAttribute("aria-label")).toBe("Lọc theo năm");
  expect(chips().map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Tất cả3", "true"], ["20242", "false"], ["20231", "false"]]);
  const groups = () => [...host.querySelectorAll("main section > h2")].map((h) => h.textContent);
  expect(groups()).toEqual(["20242 kỷ niệm", "20231 kỷ niệm"]);
  const cards = [...host.querySelectorAll<HTMLElement>("main section li")];
  expect(cards).toHaveLength(3);
  const [a, b] = cards.map((c) => c.getBoundingClientRect());
  expect(Math.abs(a.top - b.top), "two cards side by side").toBeLessThan(2);
  expect(b.left).toBeGreaterThan(a.right - 1);
  expect(cards[0].textContent).toContain("3 ảnh");
  expect(cards[1].querySelector("[data-slot]"), "no photo yet: the empty slot").toBeTruthy();
  chips()[2].click();
  await expect.poll(() => groups()).toEqual(["20231 kỷ niệm"]);
  expect(chips()[2].getAttribute("aria-pressed")).toBe("true");
});

// Menu boards: the items fan out on a quarter arc from the corner logo, each label outward, on a phone too. Seven items
// (five sections, Sign in, Settings; Q77 added Sign in to the boards' six) still fan, nothing touching or off screen.
test.each(THEMES)("%s: the seven-item menu opens as the fan on a 390 × 844 phone", async (theme) => {
  await page.viewport(390, 844);
  mount(theme, { mode: "page", lang: "vi" }, "home", [], { sections: ["home", "memories", "together", "guestbook", "zodiac"] }); // the longer labels
  await expect.poll(() => menu()).toBeTruthy();
  menu().click();
  const items = () => [...host.querySelectorAll<HTMLElement>("#guest-nav li")];
  await expect.poll(() => items().length).toBe(7);
  await expect.poll(() => host.querySelector("#guest-nav")?.querySelector("li") && getComputedStyle(items()[0]).position).toBe("fixed");
  const boxes = items().flatMap((li) => [...li.querySelectorAll("a > span, button > span")].map((x) => x.getBoundingClientRect()));
  expect(boxes.every((r) => r.left >= 0 && r.top >= 0 && r.right <= 390 && r.bottom <= 844), "on screen").toBe(true);
});

// G8 boards: each choice is a row of pills (the chosen one filled, side by side), the radios kept for keyboard and
// screen readers; Reduce motion is a switch.
test.each(THEMES)("%s: Settings choices are segmented pills, Reduce motion a switch", async (theme) => {
  await page.viewport(390, 844);
  mount(theme, { lang: "vi" });
  await expect.poll(() => menu()).toBeTruthy();
  menu().click();
  const settings = () => [...host.querySelectorAll<HTMLButtonElement>("#guest-nav button")].find((b) => b.textContent?.includes("Cài đặt"));
  await expect.poll(() => settings()).toBeTruthy();
  settings()!.click();
  await expect.poll(() => host.querySelector<HTMLInputElement>("#mode-static")).toBeTruthy();
  const pill = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!.closest("label")!;
  const [page_, still] = [pill("mode-page"), pill("mode-static")];
  expect(Math.abs(page_.getBoundingClientRect().top - still.getBoundingClientRect().top), "side by side").toBeLessThan(2);
  // the theme's pill shape (D's is square, as its boards)
  expect(parseFloat(getComputedStyle(still).borderTopLeftRadius)).toBe(parseFloat(getComputedStyle(still).getPropertyValue("--radius-pill")));
  expect(still.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  const chosen = getComputedStyle(still).backgroundColor;
  expect(chosen, "the chosen pill is filled").not.toBe(getComputedStyle(page_).backgroundColor);
  expect(Number(getComputedStyle(host.querySelector("#mode-static")!).opacity), "the radio itself is not drawn").toBe(0);
  const toggle = host.querySelector<HTMLInputElement>("#reduce-motion")!;
  expect(getComputedStyle(toggle).appearance).toBe("none");
  expect(toggle.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
});

// G5 boards: the intro is a card (eyebrow, headline, the owners' intro, the big write button); each wish is a quote card,
// its words first, then the name, with the wish's language as a badge.
test.each(THEMES)("%s: Wishes open with the intro card, then quote cards with a language badge", async (theme) => {
  await page.viewport(390, 844);
  const wish = { id: "00000000-0000-0000-0000-0000000000a1", display_name: "[KHÁCH_1]", body: "[LỜI_CHÚC_1]", lang: "vi", created_at: "2024-06-01T00:00:00Z" };
  mount(theme, { lang: "vi" }, "guestbook", [wish]);
  const card = () => host.querySelector<HTMLElement>("main li article");
  await expect.poll(() => card()).toBeTruthy();
  const intro = host.querySelector<HTMLElement>("main [data-wish-intro]")!;
  expect(intro.querySelector("[data-eyebrow]")?.textContent).toBe("Những lời thương gửi lại");
  expect(intro.querySelector("h2")?.textContent).toBe("Một lời chúc, một niềm vui.");
  expect(getComputedStyle(intro).backgroundColor, "a card").not.toBe("rgba(0, 0, 0, 0)");
  const write = [...intro.querySelectorAll("button")].at(-1)!;
  expect(write.getBoundingClientRect().width, "the write button spans the card").toBeGreaterThan(intro.getBoundingClientRect().width * 0.8);
  expect(card()!.querySelector("[data-lang]")?.textContent).toBe("VI");
  const [words, name] = [card()!.querySelector("p")!, card()!.querySelector("h2, h3")!];
  expect(words.getBoundingClientRect().top, "the words come first").toBeLessThan(name.getBoundingClientRect().top);
  expect(card()!.querySelector("time")?.dateTime).toBe(wish.created_at);
});

// G3 boards: the back pill sits beside the corner logo; the memory is one page card (date, title, the framed photo, the
// chapters as rows, a page number); the pager reads Trước / Trang n/m / Tiếp, Tiếp filled.
test.each(THEMES)("%s: Memory detail is a page card with chapter rows, a back pill and the board's pager", async (theme) => {
  await page.viewport(390, 844);
  const id = "00000000-0000-0000-0000-0000000000b1";
  const photo = (n: number) => ({ id: `00000000-0000-0000-0000-00000000c00${n}`, kind: "photo", width: 800, height: 600, alt: null, alt_alt: null });
  const album = { id, lang: "vi", title: "[KỶ_NIỆM]", lang_alt: null, title_alt: null, body: "[LỜI_NHẮN]", body_alt: null, event_date: "2024-06-01", date_precision: "day", sort_order: 1, media: [photo(1), photo(2), photo(3)] };
  mount(theme, { lang: "vi" }, "memories", [album], {}, id);
  const h1 = () => host.querySelector<HTMLElement>("main h1");
  await expect.poll(() => h1()?.textContent).toBe("[KỶ_NIỆM]");
  const card = host.querySelector<HTMLElement>("main [data-album-card]")!;
  expect(card?.contains(h1()), "the title is on the card").toBe(true);
  expect(getComputedStyle(card).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  const rows = [...card.querySelectorAll<HTMLButtonElement>("[data-chapters] button")].map((b) => b.textContent);
  expect(rows).toEqual(["Lời nhắn", "Ảnh · 3"]);
  const back = [...host.querySelectorAll<HTMLAnchorElement>("main a")].find((a) => a.textContent === "Về Kỷ niệm")!;
  const box = back.getBoundingClientRect();
  expect(box.top, "beside the logo").toBeLessThan(80);
  expect(box.left).toBeGreaterThanOrEqual(64);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const next = host.querySelector<HTMLButtonElement>("button[aria-label='Trang tiếp']")!;
  expect(next.textContent).toBe("Tiếp");
  expect(host.querySelector("button[aria-label='Trang trước']")?.textContent).toBe("Trước");
  expect(getComputedStyle(next).backgroundColor, "Tiếp is filled").not.toBe(getComputedStyle(host.querySelector("button[aria-label='Trang trước']")!).backgroundColor);
  rows[0] && card.querySelector<HTMLButtonElement>("[data-chapters] button")!.click();
  await expect.poll(() => host.querySelector("button[aria-controls='album-contents']")?.textContent).toBe("Trang 2/3");
});

// Board 14: the daily limit is a notice card in the middle of the screen (not a bottom sheet): centered words, the one
// full-width button, then View the wishes as a link-styled row with an arrow.
test.each(THEMES)("%s: the daily limit is a centered notice card with one full-width button", async (theme) => {
  await page.viewport(390, 844);
  document.documentElement.dataset.theme = theme;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(LimitNotice, { now: Date.UTC(2026, 0, 1, 1), wait: 3600, shared: false, lang: "vi", t: (k, v) => say(k, "vi", v), onOk() {}, onView() {} }));
  const card = () => host.querySelector<HTMLDialogElement>("dialog[open]");
  await expect.poll(() => card()).toBeTruthy();
  const box = card()!.getBoundingClientRect();
  const view_ = document.documentElement; // a modal dialog centres in the viewport less any scrollbar
  expect(Math.abs(box.top + box.height / 2 - view_.clientHeight / 2), "vertically centered").toBeLessThan(30);
  expect(Math.abs(box.left + box.width / 2 - view_.clientWidth / 2), "horizontally centered").toBeLessThan(4);
  expect(getComputedStyle(card()!.querySelector("h2")!).textAlign).toBe("center");
  const [ok, view] = [...card()!.querySelectorAll("button")];
  expect(ok.getBoundingClientRect().width, "the button spans the card").toBeGreaterThan(box.width * 0.75);
  expect(view.getBoundingClientRect().top, "View the wishes under it").toBeGreaterThan(ok.getBoundingClientRect().bottom);
  expect(getComputedStyle(view).backgroundColor, "a link-styled row").toBe("rgba(0, 0, 0, 0)");
  expect(view.querySelector("svg[aria-hidden='true']")).toBeTruthy();
});

// Board 17: the notice's contents are numbered rows (01, 02 …) divided by rules, the headings links without underline.
test.each(THEMES)("%s: the privacy notice lists its contents as numbered, ruled rows", async (theme) => {
  await page.viewport(390, 844);
  document.documentElement.dataset.theme = theme;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(PrivacyNotice, { lang: "en", level: 2 }));
  const rows = () => [...host.querySelectorAll<HTMLLIElement>("nav ol > li")];
  await expect.poll(() => rows().length).toBeGreaterThan(3);
  expect(getComputedStyle(rows()[0], "::before").content).toContain("counter");
  expect(getComputedStyle(rows()[0]).borderBottomStyle).toBe("solid");
  expect(getComputedStyle(rows()[0].querySelector("a")!).textDecorationLine).toBe("none");
  expect(rows()[0].querySelector("a")!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});
