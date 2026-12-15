import { createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { NOTICE } from "@/lib/privacy";
import { daysTogether } from "@/lib/counter";
import { noticeNow } from "../privacy/notice";
import { GuestApp, orNothing } from "./guest-app";
import { hasWebgl2 } from "./mode";
import { LimitNotice, roomItems } from "./views";
import { say } from "./copy";

// T3.1b guest shell in a real browser: theme and language, the circular menu (theme system §2), G1 Home (screens G1,
// owner UI "Guest Home states"), G2 Memories, G5 Wishes read-only and G8 Settings (guest UI §6, §7, §9). fetch answers
// each route from a queue and records the bodies sent. Placeholder data only.
const P1 = "00000000-0000-0000-0000-0000000000c1";
const P2 = "00000000-0000-0000-0000-0000000000c2";
const M1 = "00000000-0000-0000-0000-0000000000b1";
const E1 = "00000000-0000-0000-0000-0000000000e1";
const word = (en: string, vi: string) => ({ en, vi });
const SUMMARY: GuestSummary = {
  theme: "c_cozy",
  default_lang: "en",
  sections: ["home", "memories", "guestbook"],
  names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "UTC",
  languages_ready: ["en", "vi"],
  copy: {
    "home.greeting": word("Hello from {partner_a} and {partner_b}.", "Chào từ {partner_a} và {partner_b}."),
    "home.days": word("Together for {days} days.", "Bên nhau {days} ngày."),
    "home.photoHint": word("Tap a photo to see the next one.", "Chạm vào ảnh để xem ảnh tiếp theo."),
    "memories.intro": word("Moments we keep.", "Những khoảnh khắc."),
    "memories.empty": word("Our first memory is coming soon.", "Kỷ niệm đầu tiên sắp có."),
    "wishes.intro": word("Leave us a few words.", "Hãy để lại đôi lời."),
    "wishes.empty": { en: "Be the first to write to us." },
    "wishes.button": word("Leave a wish", "Gửi lời chúc"),
    "wishes.namePlaceholder": word("Your name", "Tên của bạn"),
    "wishes.messagePlaceholder": word("A few words for us", "Đôi lời cho tụi mình"),
    "wishes.sent": word("Wish sent!", "Đã gửi lời chúc"),
    "wishes.sentBody": word("Thank you! {owner} will read it soon.", "Cảm ơn bạn! {owner} sẽ đọc sớm thôi."),
    "wishes.back": word("Back to the wishes", "Quay lại lời chúc"),
  },
  home: {
    lang: "en", body: "[NOTE]", lang_alt: null, body_alt: null, start_date: "2020-02-29",
    picks: [
      { id: P1, alt: "[ALT_1]", alt_alt: null, lang: "en", lang_alt: null, width: 4, height: 3 },
      { id: P2, alt: null, alt_alt: "[ALT_2_VI]", lang: "en", lang_alt: "vi", width: 3, height: 4 },
    ],
  },
};
const memory = (n: number, more: object = {}) => ({
  id: n === 1 ? M1 : `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`, kind: "memory", lang: "en", title: `[TITLE_${n}]`,
  body: null, lang_alt: null, title_alt: null, body_alt: null, event_date: "2024-06-01", date_precision: "month", sort_order: n,
  media: [], ...more,
});

// A function is a reply held until the test releases it (a slow answer).
type Reply = { status: number; body?: unknown } | "network" | (() => Promise<Reply>);
let sent: { url: string; body: Record<string, unknown> }[] = [];
let routes: Record<string, Reply[]> = {};
function serve(more: Record<string, Reply[]> = {}) {
  sent = [];
  routes = { "/api/guest/media": [ok({ urls: {} })], ...more };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      const queue = routes[url] ?? [];
      const queued = queue.length > 1 ? queue.shift() : queue[0];
      const reply = typeof queued === "function" ? await queued() : queued;
      if (!reply || reply === "network" || typeof reply === "function") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const ok = (body: unknown): Reply => ({ status: 200, body });
const to = (url: string) => sent.filter((c) => c.url === url);

let root: Root | null = null;
let host: HTMLElement;
// Note: a saved theme wins over the suggestion, so a test that remounts with another suggestion clears the key first.
// A returning guest unless the test asks for a first visit: a saved theme means no theme prompt (Q128). The real
// setItem, so tests that make storage fail still start as returning guests.
const realSetItem = Storage.prototype.setItem;
function mount(props: Partial<Parameters<typeof GuestApp>[0]> & { firstVisit?: boolean } = {}) {
  const { firstVisit, ...rest } = props;
  if (!firstVisit) {
    const saved = JSON.parse(localStorage.getItem("vegenus_prefs") ?? "{}");
    const theme = saved.theme ?? (rest.summary === undefined ? SUMMARY.theme : rest.summary.theme) ?? "a_dreamy";
    realSetItem.call(localStorage, "vegenus_prefs", JSON.stringify({ theme, ...saved }));
  }
  props = rest;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: "home", ...props }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host?.remove(); // a test that mounts nothing (roomItems on its own) leaves no host when it runs alone
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-mode");
  vi.useRealTimers();
  delete (navigator as { onLine?: boolean }).onLine;
  delete (navigator as { languages?: readonly string[] }).languages;
  delete (navigator as { connection?: unknown }).connection;
  document.documentElement.style.removeProperty("--dur-menu");
});
const phone = (...languages: string[]) => Object.defineProperty(navigator, "languages", { configurable: true, get: () => languages });
const text = () => host.textContent ?? "";
const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
const item = (label: string) => [...host.querySelectorAll<HTMLElement>("#guest-nav a, #guest-nav button")].find((a) => a.textContent?.includes(label))!;
const heading = () => host.querySelector("h1");

test("the page takes the suggested theme, else A, and the page language, else the guest's saved choice", async () => {
  serve();
  mount();
  await expect.poll(() => document.documentElement.dataset.theme).toBe("c_cozy");
  expect(document.documentElement.lang).toBe("en");
  root?.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  mount({ summary: { ...SUMMARY, theme: null } });
  await expect.poll(() => document.documentElement.dataset.theme).toBe("a_dreamy");
  expect(document.documentElement.lang).toBe("vi");
  expect(menu().getAttribute("aria-label")).toBe("Mở menu");
});

test("G1: the couple title, the greeting, the note and the day count from the start date in the page zone", async () => {
  serve({ "/api/guest/media": [ok({ urls: { [P1]: "/one.webp", [P2]: "/two.webp" } })] });
  mount();
  await expect.poll(() => heading()?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  expect(text()).toContain("Hello from [PARTNER_A] and [PARTNER_B].");
  expect(text()).toContain("[NOTE]");
  expect(text()).toContain(`Together for ${daysTogether("2020-02-29", "UTC")} days.`);
  expect(to("/api/guest/media")[0].body).toEqual({ ids: [P1, P2], variant: "display" });
});

test("G1: the photo stack advances on tap, with each photo's alt text in the shown language, else the other one", async () => {
  serve({ "/api/guest/media": [ok({ urls: { [P1]: "/one.webp", [P2]: "/two.webp" } })] });
  mount();
  const stack = () => host.querySelector<HTMLButtonElement>("#photo-stack")!;
  await expect.poll(() => stack()?.querySelector("img")?.getAttribute("alt")).toBe("[ALT_1]");
  // Guest UI §5 test 1: the counter is announced (a polite status), next and previous wrap.
  const count = () => host.querySelector('#photo-count[role="status"]')?.textContent;
  expect(count()).toBe("Photo 1 of 2");
  await userEvent.click(stack());
  expect(stack().querySelector("img")?.getAttribute("alt")).toBe("[ALT_2_VI]");
  expect(stack().querySelector("img")?.getAttribute("lang")).toBe("vi");
  expect(count()).toBe("Photo 2 of 2");
  // T4.7: the boards have no ‹ › buttons; the pile itself steps with the arrow keys, both ways, wrapping.
  stack().focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(count()).toBe("Photo 1 of 2");
  await userEvent.keyboard("{ArrowLeft}");
  expect(count()).toBe("Photo 2 of 2");
  expect(stack().querySelector("img")?.getAttribute("alt")).toBe("[ALT_2_VI]");
});

// T4.7: the approved boards have no section shortcuts on Home; the menu is the way to the sections.
test("G1: Home shows no section shortcuts (boards); the menu lists the sections", async () => {
  serve({ "/api/guest/list": [ok({ items: [memory(1)] })] });
  mount();
  await expect.poll(() => heading()?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  expect(host.querySelector('nav[aria-label="Sections"]')).toBeNull();
  expect(host.querySelectorAll("main a")).toHaveLength(0);
});

test("G1: a published Home without photos or without a note shows the fixed notices (Q83); an unpublished one does not", async () => {
  serve();
  mount({ summary: { ...SUMMARY, home: { ...SUMMARY.home!, picks: [], body: null, body_alt: null } } });
  await expect.poll(() => text()).toContain("Photos will appear here once the owners add them.");
  expect(text()).toContain("The owners have not added a welcome note yet.");
  root?.unmount();
  host.remove();
  mount({ summary: { ...SUMMARY, home: null } });
  await expect.poll(() => heading()).toBeTruthy();
  expect(text()).not.toContain("Photos will appear");
  expect(text()).not.toContain("welcome note yet");
});

test("G1: no Home shows the title and greeting only; a future start shows no counter; no photos, no stack", async () => {
  serve();
  mount({ summary: { ...SUMMARY, home: null } });
  await expect.poll(() => heading()?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  expect(text()).toContain("Hello from");
  expect(text()).not.toContain("[NOTE]");
  expect(to("/api/guest/media")).toHaveLength(0);
  root?.unmount();
  host.remove();
  mount({ summary: { ...SUMMARY, home: { ...SUMMARY.home!, start_date: "2999-01-01", picks: [] } } });
  await expect.poll(() => text()).toContain("[NOTE]");
  expect(text()).not.toContain("Together for");
  expect(host.querySelector("#photo-stack")).toBeNull();
});

test("the menu: enabled sections and Settings, focus on the first item, the page inert, Escape returns focus", async () => {
  serve();
  mount({ summary: { ...SUMMARY, sections: ["home", "guestbook"] } });
  await expect.poll(() => menu()).toBeTruthy();
  expect(menu().getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(menu());
  expect(menu().getAttribute("aria-expanded")).toBe("true");
  expect(menu().getAttribute("aria-label")).toBe("Close menu");
  const labels = [...host.querySelectorAll("#guest-nav li")].map((li) => li.textContent);
  expect(labels).toEqual(["Home", "Wishes", "Sign in", "Settings"]); // T3.6b: the G20 entry sits before Settings
  expect(document.activeElement).toBe(item("Home"));
  expect(host.querySelector("main")?.closest("[inert]")).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  expect(menu().getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector("main")?.closest("[inert]"), "the page is usable at once (the fan folds back inert, T4.6)").toBeNull();
  expect(document.activeElement).toBe(menu());
});

test("choosing Memories closes the menu, reads the section and moves focus to its heading", async () => {
  serve({ "/api/guest/list": [ok({ items: [memory(1)] })] });
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Memories"));
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  expect(document.activeElement).toBe(heading());
  expect(menu().getAttribute("aria-expanded")).toBe("false");
  expect(to("/api/guest/list")[0].body).toEqual({ section: "memories" });
  await expect.poll(() => text()).toContain("[TITLE_1]");
  expect(text()).toContain("June 2024");
  expect(location.pathname).toBe("/g/memories");
});

test("G2: a thumbnail per memory, Load more after a full page, empty wording, and Try again after a failure", async () => {
  const full = Array.from({ length: 50 }, (_, i) => memory(i + 1, i === 0 ? { media: [{ id: P1, kind: "photo", alt: "[ALT_1]", alt_alt: null, lang: "en", lang_alt: null, width: 4, height: 3 }] } : {}));
  serve({ "/api/guest/list": [ok({ items: full }), ok({ items: [memory(51)] })], "/api/guest/media": [ok({ urls: { [P1]: "/one.webp" } })] });
  mount({ section: "memories" });
  await expect.poll(() => host.querySelectorAll("article").length).toBe(50);
  await expect.poll(() => host.querySelector("article img")?.getAttribute("src")).toBe("/one.webp");
  expect(to("/api/guest/media")[0].body).toEqual({ ids: [P1], variant: "thumb" });
  await userEvent.click([...host.querySelectorAll("button")].find((b) => b.textContent === "Load more")!);
  await expect.poll(() => host.querySelectorAll("article").length).toBe(51);
  expect(to("/api/guest/list")[1].body).toEqual({ section: "memories", after: { sort: 50, id: full[49].id } });
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Load more")).toBe(false);

  root?.unmount();
  host.remove();
  serve({ "/api/guest/list": ["network", ok({ items: [] })] });
  mount({ section: "memories" });
  await expect.poll(() => text()).toContain("Couldn’t load this. Try again.");
  await userEvent.click([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")!);
  await expect.poll(() => text()).toContain("Our first memory is coming soon.");
});

test("G5: approved wishes newest first; the empty wording falls back to the language it exists in", async () => {
  serve({ "/api/guest/wishes": [ok({ entries: [{ id: E1, display_name: "[DISPLAY_NAME]", body: "[WISH_TEXT]", lang: "vi", created_at: "2026-11-20T10:00:00Z" }] })] });
  mount({ section: "guestbook" });
  await expect.poll(() => text()).toContain("[WISH_TEXT]");
  expect(heading()?.textContent).toBe("Wishes");
  expect(host.querySelector("article [lang=vi]")?.textContent).toBe("[WISH_TEXT]");
  expect(to("/api/guest/wishes")[0].body).toEqual({});
  root?.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({ "/api/guest/wishes": [ok({ entries: [] })] });
  mount({ section: "guestbook" });
  await expect.poll(() => host.querySelector("[lang=en]")?.textContent).toBe("Be the first to write to us.");
});

test("G8: language applies at once and is saved on this device; menu corner and reduce motion too; Escape returns focus", async () => {
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  const dialog = () => host.querySelector("dialog[open]")!;
  await expect.poll(() => dialog()).toBeTruthy();
  expect(menu().hidden).toBe(true);
  expect(document.activeElement).toBe(dialog().querySelector("input[name=lang]:checked"));
  await userEvent.click(dialog().querySelector<HTMLInputElement>("#lang-vi")!);
  expect(document.documentElement.lang).toBe("vi");
  expect(dialog().textContent).toContain("Ngôn ngữ");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ lang: "vi" });
  expect(dialog().textContent).toContain("Lưu trên thiết bị này");
  await userEvent.click(dialog().querySelector<HTMLInputElement>("#corner-right")!);
  await userEvent.click(dialog().querySelector<HTMLInputElement>("#reduce-motion")!);
  expect(document.documentElement.dataset.motion).toBe("reduce");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ corner: "right", motion: "reduce" });
  await userEvent.keyboard("{Escape}");
  expect(host.querySelector("dialog[open]")).toBeNull();
  // The menu and focus come back on the dialog's close event (a queued task) and the render after it.
  await expect.poll(() => menu().hidden).toBe(false);
  expect(menu().dataset.corner).toBe("right");
  await expect.poll(() => document.activeElement).toBe(menu());
});

// T3.4 (3D approach §3.2, guest UI §9 Mode): G8's View group. Page where 3D is available, Static applies at once and is
// saved; Reduce motion or no WebGL 2 forces Static and shows Page disabled with the reason. The WebGL 2 probe is stubbed.
const webgl = (ok: boolean) =>
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "webgl2" && ok ? { getExtension: () => null } : null)) as never);
// The real WebGL 2 of the test browser with the probe's performance-caveat check relaxed (software rendering here), so
// the renderer starts: for tests where Page must stay up (since T4.3 a renderer that cannot start steps down to Static).
const working3d = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
};
async function openSettings() {
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item(document.documentElement.lang === "vi" ? "Cài đặt" : "Settings"));
  await expect.poll(() => host.querySelector("dialog[open]")).toBeTruthy();
  return host.querySelector<HTMLDialogElement>("dialog[open]")!;
}
const byId = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;

test("G8 View: Page where 3D is available; Static applies at once, is saved and kept on the next visit", async () => {
  working3d();
  serve();
  mount();
  const dialog = await openSettings();
  expect(dialog.querySelector("fieldset:has(#mode-page) legend")?.textContent).toBe("View");
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  expect(byId("mode-page").checked).toBe(true);
  await userEvent.click(byId("mode-static"));
  expect(document.documentElement.dataset.mode).toBe("static");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ mode: "static" });
  root!.unmount();
  host.remove();
  delete document.documentElement.dataset.mode; // the next visit must set it again from the saved pick
  mount();
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  await openSettings();
  expect(byId("mode-static").checked).toBe(true);
});

// T5.2 (3D approach §3.2, design 5 test 1 "World offered"): G8 lists World, Page and Static in that order; the default
// stays Page until the go/no-go; a World pick applies at once and is saved.
test("G8 View lists World, Page and Static; the default stays Page; a World pick applies and is saved", async () => {
  working3d();
  serve();
  mount();
  const dialog = await openSettings();
  const group = dialog.querySelector("fieldset:has(#mode-world)")!;
  expect([...group.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["World", "Page", "Static"]);
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  expect(byId("mode-world").checked).toBe(false);
  await userEvent.click(byId("mode-world"));
  expect(document.documentElement.dataset.mode).toBe("world");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ mode: "world" });
});

test("G8 View in Vietnamese names World Thế giới", async () => {
  working3d();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve();
  mount();
  await openSettings();
  expect(byId("mode-world").closest("label")?.textContent).toBe("Thế giới");
});

// §3.3: a World → Page step is remembered as a Page cap; G8 selects Page with all three enabled; a pick clears it.
test("a remembered Page cap holds a World pick at Page; G8 selects Page with World enabled; a World pick clears it", async () => {
  working3d();
  realSetItem.call(localStorage, "vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, mode: "world", downgraded: "page" }));
  serve();
  mount();
  await openSettings();
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  expect(byId("mode-page").checked).toBe(true);
  expect([byId("mode-world"), byId("mode-page"), byId("mode-static")].map((x) => x.disabled)).toEqual([false, false, false]);
  await userEvent.click(byId("mode-world"));
  expect(document.documentElement.dataset.mode).toBe("world");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).not.toHaveProperty("downgraded");
});

test("a remembered downgrade caps the next visit at Static; a newer G8 pick of Page clears it (3D approach §3.2 cap)", async () => {
  working3d();
  realSetItem.call(localStorage, "vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, mode: "page", downgraded: true }));
  serve();
  mount();
  await new Promise((r) => setTimeout(r, 600)); // the probe has had its idle moment
  expect(document.documentElement.dataset.mode).toBe("static");
  await openSettings();
  expect(byId("mode-page").disabled).toBe(false); // a cap is not a hard rule: the guest may try again
  expect(byId("mode-static").checked).toBe(true);
  await userEvent.click(byId("mode-page"));
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).not.toHaveProperty("downgraded");
});

test("G8 View: Reduce motion forces Static and disables Page with its reason; turning it off brings the pick back", async () => {
  working3d();
  // Data saver on: without the kept pick this device would get Static, so Page afterwards proves the pick came back.
  Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ saveData: true }) });
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page"); // the probe has run
  const dialog = await openSettings();
  await userEvent.click(byId("reduce-motion"));
  expect(document.documentElement.dataset.mode).toBe("static");
  expect(byId("mode-static").checked).toBe(true);
  expect(byId("mode-page").disabled).toBe(true);
  expect(byId("mode-world").disabled).toBe(true);
  const group = dialog.querySelector("fieldset:has(#mode-page)")!;
  expect(document.getElementById(group.getAttribute("aria-describedby")!)?.textContent).toBe("Turn off Reduce motion to use 3D.");
  expect(JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ mode: "page" }); // the pick is kept
  await userEvent.click(byId("reduce-motion"));
  expect(document.documentElement.dataset.mode).toBe("page");
  expect(byId("mode-page").disabled).toBe(false);
  expect(group.hasAttribute("aria-describedby")).toBe(false);
});

test("G8 View: without WebGL 2 the view is Static and Page is disabled with its reason, in Vietnamese too", async () => {
  webgl(false);
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", lang: "vi" }));
  serve();
  mount();
  const dialog = await openSettings();
  expect(document.documentElement.dataset.mode).toBe("static");
  expect(byId("mode-page").disabled).toBe(true);
  expect(byId("mode-world").disabled).toBe(true);
  expect(byId("mode-static").checked).toBe(true);
  const group = dialog.querySelector("fieldset:has(#mode-page)")!;
  expect(group.querySelector("legend")?.textContent).toBe("Chế độ xem");
  expect(group.textContent).toContain("Trang");
  expect(group.textContent).toContain("Tĩnh");
  expect(document.getElementById(group.getAttribute("aria-describedby")!)?.textContent).toBe("Thiết bị này không hỗ trợ 3D.");
});

// T4.2 (3D approach §3.2, §4.2): the 3D layer is mounted only in Page mode, as one canvas hidden from assistive
// technology; leaving Page removes it. The probe gets a real context without the performance-caveat check, since the
// test browser renders WebGL in software.
const realWebgl = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
};
test("Page mode mounts one canvas, hidden from assistive technology; a G8 pick of Static removes it", async () => {
  realWebgl();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => host.querySelectorAll("canvas").length, { timeout: 10_000 }).toBe(1);
  expect(host.querySelector("canvas")!.closest("[aria-hidden='true']")).toBeTruthy();
  await openSettings();
  await userEvent.click(byId("mode-static"));
  await expect.poll(() => host.querySelectorAll("canvas").length).toBe(0);
});

test("the WebGL probe, and so the 3D chunk, waits until the browser is idle after first content (§6.1)", async () => {
  realWebgl();
  const idle: (() => void)[] = [];
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  await new Promise((r) => setTimeout(r, 500));
  expect(document.documentElement.dataset.mode).toBe("static");
  expect(host.querySelectorAll("canvas")).toHaveLength(0);
  expect(idle.length).toBeGreaterThan(0);
  idle.splice(0).forEach((cb) => cb());
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  await expect.poll(() => host.querySelectorAll("canvas").length, { timeout: 10_000 }).toBe(1);
});

test("G8 opened before the idle probe runs it at once: Page is offered, not \"3D isn't available\"", async () => {
  realWebgl();
  vi.stubGlobal("requestIdleCallback", () => 0); // the browser never gets idle
  serve();
  mount();
  const dialog = await openSettings();
  await expect.poll(() => byId("mode-page").disabled).toBe(false);
  expect(dialog.querySelector("fieldset:has(#mode-page)")!.hasAttribute("aria-describedby")).toBe(false);
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
});

test("one WebGL probe per visit, also under StrictMode, where React runs state updaters twice", async () => {
  const real = HTMLCanvasElement.prototype.getContext;
  let probes = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: { failIfMajorPerformanceCaveat?: boolean }) {
    if (kind === "webgl2" && options?.failIfMajorPerformanceCaveat) probes++; // only the probe asks for this check
    return real.call(this, kind as "webgl2", options);
  } as never);
  realSetItem.call(localStorage, "vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, mode: "static" }));
  serve();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(StrictMode, null, createElement(GuestApp, { summary: SUMMARY, section: "home" })));
  await expect.poll(() => probes, { timeout: 5000 }).toBeGreaterThan(0);
  await openSettings();
  await new Promise((r) => setTimeout(r, 300));
  expect(probes).toBe(1);
});

test("without requestIdleCallback (Safari) the probe still runs, after a short delay instead", async () => {
  realWebgl();
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("cancelIdleCallback", undefined);
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  await expect.poll(() => host.querySelectorAll("canvas").length, { timeout: 10_000 }).toBe(1);
});

test("test 10: Page mode adds nothing to the content: the main region reads the same as in Static", async () => {
  realWebgl();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "static" }));
  serve();
  mount();
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  await new Promise((r) => setTimeout(r, 300));
  const still = host.querySelector("main")!.innerText;
  root!.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: SUMMARY.theme, mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => host.querySelectorAll("canvas").length, { timeout: 10_000 }).toBe(1);
  expect(host.querySelector("main")!.innerText).toBe(still);
  expect(host.querySelector("main")!.contains(host.querySelector("canvas"))).toBe(false);
});

test("Static never mounts the 3D layer", async () => {
  realWebgl();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "static" }));
  serve();
  mount();
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  await expect.poll(() => host.querySelector("h1")?.textContent).toBeTruthy();
  await new Promise((r) => setTimeout(r, 1000));
  expect(host.querySelectorAll("canvas")).toHaveLength(0);
});

test("a renderer that cannot start takes the 3D layer away, never the content (E17)", async () => {
  webgl(true); // the probe passes, but the renderer gets a context that does not work
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => logged.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => host.querySelectorAll("canvas").length).toBe(0);
  expect(host.querySelector("h1")?.textContent).toBe("[PARTNER_A] & [PARTNER_B]");
  expect(menu()).toBeTruthy();
  // Review (T4.3): a failed start is a 3D failure like any other (§3.3): remembered, so the next visit does not download
  // the chunk again, and announced once.
  await expect.poll(() => JSON.parse(localStorage.getItem("vegenus_prefs")!)).toMatchObject({ downgraded: "static" });
  expect(document.documentElement.dataset.mode).toBe("static");
  await expect.poll(() => host.querySelector("#guest-said")?.textContent).toBe("Switched to a lighter view.");
});

// Review (T4.3): a 3D chunk that cannot load (offline, a slow or blocked network) is a network problem, not this device
// failing at 3D: the loader settles on a layer that draws nothing, so the error boundary, which stores the downgrade,
// never sees it, and the 2D art stays (guest UI §14). That `Stage` loads through it, still as its own chunk, is checked
// on the built app by e2e/mode.spec.ts (design 5 tests 2 and 3: the chunk's budget, and a blocked chunk).
test("a 3D chunk that fails to load gives an empty layer, never an error that would store a downgrade", async () => {
  const failed = () => Promise.reject<{ default: (props: object) => null }>(new Error("Failed to fetch dynamically imported module"));
  const { default: Layer } = await orNothing(failed)();
  expect((Layer as (props: object) => null)({})).toBeNull();
  const ok = () => null;
  expect((await orNothing(async () => ({ default: ok }))()).default).toBe(ok);
});

test("a second downgrade in the visit is announced again: a G8 mode pick clears the first announcement", async () => {
  webgl(true); // the renderer cannot start with the stubbed context, so every Page attempt fails
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  await expect.poll(() => host.querySelector("#guest-said")?.textContent, { timeout: 10_000 }).toBe("Switched to a lighter view.");
  await openSettings();
  await userEvent.click(byId("mode-page"));
  await expect.poll(() => host.querySelector("#guest-said")?.textContent ?? "").toBe(""); // the old notice is gone
  await expect.poll(() => host.querySelector("#guest-said")?.textContent, { timeout: 10_000 }).toBe("Switched to a lighter view.");
  expect(document.documentElement.dataset.mode).toBe("static");
});

// Review (T4.3): the Home boards put the greeting, names and note beside the motif, the photos below it (tablet) or in
// the third column (laptop), with photos and with the "no photos yet" line alike.
test.each([
  [820, 1180, "with photos"],
  [820, 1180, "without photos"],
  [1440, 900, "with photos"],
  [1440, 900, "without photos"],
])("Home at %i×%i, %s: the note sits beside the motif, the photos after it", async (width, height, photos) => {
  await page.viewport(width, height);
  try {
    localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "static", motion: "full" }));
    serve();
    mount(photos === "with photos" ? {} : { summary: { ...SUMMARY, home: { ...SUMMARY.home!, picks: [] } } });
    await expect.poll(() => host.querySelector("main [data-motif]")).toBeTruthy();
    const rect = (el: Element | null | undefined) => el!.getBoundingClientRect();
    const hero = rect(host.querySelector("main [data-motif]"));
    const note = rect([...host.querySelectorAll("main section")].find((x) => x.textContent?.includes("[NOTE]")));
    const shown = host.querySelector("main figure") ?? [...host.querySelectorAll("main p")].find((x) => x.textContent?.startsWith("Photos will appear"));
    const pics = rect(shown);
    expect(note.top, "the note starts beside the motif").toBeLessThan(hero.bottom);
    expect(note.right).toBeLessThanOrEqual(hero.left + 1);
    if (width < 1200) expect(pics.top, "photos below the motif").toBeGreaterThanOrEqual(hero.bottom - 1);
    else expect(pics.left, "photos in the third column").toBeGreaterThanOrEqual(hero.right - 1);
  } finally {
    await page.viewport(414, 896);
  }
});

test("Static (guest motion: 0 ms) turns off transitions like Reduce motion, without changing layout", async () => {
  working3d();
  document.documentElement.style.setProperty("--dur-menu", "300ms"); // pinned, so the check does not depend on the theme
  const stepBack = () => getComputedStyle(host.querySelector("main")!.parentElement!).transitionDuration;
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "page", motion: "full" }));
  serve();
  mount();
  // A real (software) context can take over a second to start while the whole suite runs.
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 5000 }).toBe("page");
  expect(stepBack()).toContain("0.3s"); // Page keeps the motion
  root!.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ mode: "static", motion: "full" }));
  mount();
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  expect(document.documentElement.dataset.motion).toBeUndefined();
  expect(stepBack()).toBe("0s");
  expect(menu().getBoundingClientRect().height).toBe(56);
});

// Review (T3.4): the probe releases its context and never throws; it runs after the first content is shown (3D approach
// principle 1, content first), not inside the first render.
test("the WebGL 2 probe releases its context, and a throwing getContext means no WebGL", () => {
  const loseContext = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ getExtension: () => ({ loseContext }) } as never);
  expect(hasWebgl2()).toBe(true);
  expect(loseContext).toHaveBeenCalledOnce();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(hasWebgl2()).toBe(false);
});

// Every mode the page shows, in order: these tests are about when the probe runs, and the stubbed context cannot start
// a renderer, so Page is followed by the (remembered) step down to Static.
function modesSeen() {
  const seen: (string | null)[] = [];
  // One callback may carry several changes: each record's old value is the value before it, the last is the current one.
  const watch = new MutationObserver((records) => {
    for (const value of [...records.slice(1).map((x) => x.oldValue), document.documentElement.getAttribute("data-mode")])
      if (seen.at(-1) !== value) seen.push(value);
  });
  watch.observe(document.documentElement, { attributes: true, attributeOldValue: true, attributeFilter: ["data-mode"] });
  onTestFinished(() => watch.disconnect());
  return seen;
}

test("the WebGL 2 probe runs after the page's content is on screen", async () => {
  const contentShown: boolean[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => {
    if (kind === "webgl2") contentShown.push(!!host.querySelector("h1"));
    return kind === "webgl2" ? { getExtension: () => null } : null;
  }) as never);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const seen = modesSeen();
  serve();
  mount();
  await expect.poll(() => seen, { timeout: 3000 }).toContain("page"); // the probe waits up to 2 s for idle; a loaded run outlasts 1 s
  expect(contentShown.length).toBeGreaterThan(0);
  expect(contentShown.every(Boolean)).toBe(true);
});

test("the WebGL 2 probe waits for the first frame to be painted, and Static holds until then", async () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  // A busy browser (a loaded CI runner) never goes idle, so the idle callback only fires at its 2 s timeout.
  vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback, options?: IdleRequestOptions) =>
    window.setTimeout(() => cb({ didTimeout: true, timeRemaining: () => 0 }), options?.timeout ?? 0));
  const probe = webgl(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const seen = modesSeen();
  serve();
  mount();
  await expect.poll(() => heading()).toBeTruthy();
  await expect.poll(() => document.documentElement.dataset.mode).toBe("static");
  expect(probe.mock.calls.filter(([kind]) => kind === "webgl2")).toHaveLength(0);
  expect(seen).not.toContain("page");
  // Under load the frame request may come after this point: paint every frame asked for until the probe has run. The
  // probe then waits for an idle browser, up to 2 s, so the poll waits longer than that.
  await expect
    .poll(
      () => {
        frames.splice(0).forEach((cb) => cb(performance.now()));
        return seen;
      },
      { timeout: 5000 },
    )
    .toContain("page");
});

// T3.3 (editable copy §4 "Language availability", E54): the saved choice, else the phone language, used only when the
// page offers it (all its wording published), else the page default; G8 shows the other option disabled with a notice.
test("first visit: the phone language when the page offers it, else the page default", async () => {
  serve();
  phone("fr-FR", "vi-VN");
  mount();
  await expect.poll(() => menu()?.getAttribute("aria-label")).toBe("Mở menu");
  expect(document.documentElement.lang).toBe("vi");
  root?.unmount();
  host.remove();
  mount({ summary: { ...SUMMARY, languages_ready: ["en"] } });
  await expect.poll(() => menu()?.getAttribute("aria-label")).toBe("Open menu");
  expect(document.documentElement.lang).toBe("en");
});

test("a saved language the page no longer offers falls back to the page default", async () => {
  serve();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "en" }));
  mount({ summary: { ...SUMMARY, default_lang: "vi", languages_ready: ["vi"] } });
  await expect.poll(() => text()).toContain("Chào từ [PARTNER_A] và [PARTNER_B].");
  expect(document.documentElement.lang).toBe("vi");
});

test("G8: a language the owner has not set up is shown disabled with its notice; the choice cannot move to it", async () => {
  serve();
  mount({ summary: { ...SUMMARY, languages_ready: ["en"] } });
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  const dialog = () => host.querySelector("dialog[open]")!;
  await expect.poll(() => dialog()).toBeTruthy();
  const vi_ = dialog().querySelector<HTMLInputElement>("#lang-vi")!;
  expect(vi_.disabled).toBe(true);
  expect(vi_.closest("label")?.textContent).toBe("Tiếng Việt · not set up");
  const group = vi_.closest("fieldset")!;
  const notice = document.getElementById(group.getAttribute("aria-describedby") ?? "");
  expect(notice?.textContent).toBe("Vietnamese hasn't been set up by the owner yet.");
  expect(dialog().querySelector<HTMLInputElement>("#lang-en")!.checked).toBe(true);
  // Both offered: no notice, nothing disabled.
  await userEvent.keyboard("{Escape}");
  root?.unmount();
  host.remove();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  await expect.poll(() => dialog()).toBeTruthy();
  expect(dialog().querySelector<HTMLInputElement>("#lang-vi")!.disabled).toBe(false);
  expect(dialog().querySelector("#lang-vi")!.closest("fieldset")?.hasAttribute("aria-describedby")).toBe(false);
});

test("G8: when the device cannot store settings they apply to this visit only", async () => {
  serve();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  await userEvent.click(host.querySelector<HTMLInputElement>("dialog[open] #lang-vi")!);
  expect(document.documentElement.lang).toBe("vi");
  expect(host.querySelector("dialog[open]")?.textContent).toContain("Chỉ áp dụng trong lần truy cập này");
});

test("a visit run from memory (cookies blocked) sends the token with every read and never changes the address", async () => {
  const token = "T".repeat(43);
  serve({ "/api/guest/list": [ok({ items: [] })] });
  history.replaceState(null, "", "/g");
  mount({ cred: token });
  await expect.poll(() => to("/api/guest/media")).toHaveLength(1);
  expect(to("/api/guest/media")[0].body.token).toBe(token);
  await userEvent.click(menu());
  await userEvent.click(item("Memories"));
  await expect.poll(() => to("/api/guest/list")).toHaveLength(1);
  expect(to("/api/guest/list")[0].body).toEqual({ section: "memories", token });
  expect(location.pathname).toBe("/g");
});

// Review fixes (T3.1b reviewer, 2026-11-26).
const photoMemory = (n: number) => memory(n, { media: [{ id: `00000000-0000-0000-0000-${String(1000 + n).padStart(12, "0")}`, kind: "photo", alt: null, alt_alt: null, lang: "en", lang_alt: null, width: 4, height: 3 }] });
const buttonNamed = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);

test("reduce motion changes no layout: the menu button stays 56 px", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ motion: "reduce" }));
  serve();
  mount();
  await expect.poll(() => document.documentElement.dataset.motion).toBe("reduce");
  expect(menu().getBoundingClientRect().height).toBe(56);
});

test("Load more signs thumbnails only for the new rows, never over the route's 100-id limit", async () => {
  const first = Array.from({ length: 50 }, (_, i) => photoMemory(i + 1));
  const second = Array.from({ length: 50 }, (_, i) => photoMemory(i + 51));
  serve({ "/api/guest/list": [ok({ items: first }), ok({ items: second })] });
  mount({ section: "memories" });
  await expect.poll(() => to("/api/guest/media")).toHaveLength(1);
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => to("/api/guest/media")).toHaveLength(2);
  expect(to("/api/guest/media")[1].body.ids).toEqual(second.map((_, i) => `00000000-0000-0000-0000-${String(1051 + i).padStart(12, "0")}`));
});

test("Load more keeps focus on its button; the last page moves focus to its first new card", async () => {
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => memory(from + i));
  serve({ "/api/guest/list": [ok({ items: page(1, 50) }), ok({ items: page(51, 50) }), ok({ items: page(101, 1) })] });
  mount({ section: "memories" });
  await expect.poll(() => buttonNamed("Load more")).toBeTruthy();
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => host.querySelectorAll("article").length).toBe(100);
  expect(document.activeElement).toBe(buttonNamed("Load more"));
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => host.querySelectorAll("article").length).toBe(101);
  // A memory card is a link to its album (G3), so focus goes to that link.
  expect(document.activeElement).toBe(host.querySelectorAll("article")[100].closest("a"));
});

test("a read answered not-available means access is gone: the content goes and a neutral notice stays", async () => {
  serve({ "/api/guest/list": [{ status: 404, body: { error: "not_available" } }] });
  mount({ section: "memories" });
  await expect.poll(() => text()).toContain("Access is no longer available.");
  expect(text()).not.toContain("[PARTNER_A]");
  expect(menu()).toBeNull();
  // Focus does not fall to the page: the notice's heading takes it, so a screen reader speaks it.
  await expect.poll(() => document.activeElement).toBe(heading());
});

test("Home photos are signed again when a shown URL has expired (5 minutes, Q29)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  serve({ "/api/guest/media": [ok({ urls: { [P1]: "/one.webp", [P2]: "/two.webp" } }), ok({ urls: { [P1]: "/one-b.webp", [P2]: "/two-b.webp" } })] });
  mount();
  const img = () => host.querySelector<HTMLImageElement>("#photo-stack img");
  await expect.poll(() => img()?.getAttribute("src")).toBe("/one.webp");
  vi.setSystemTime(Date.now() + 301_000);
  img()!.dispatchEvent(new Event("error"));
  await expect.poll(() => img()?.getAttribute("src")).toBe("/one-b.webp");
});

test("the open menu never overlaps two items: five items (with Sign in, T3.6b) fan out at 390 px, the list at 320 px", async () => {
  await page.viewport(390, 844);
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await expect.poll(() => host.querySelectorAll("#guest-nav li").length).toBe(5);
  await Promise.all(host.querySelector("#guest-nav")!.getAnimations({ subtree: true }).map((a) => a.finished)); // in place (T4.6)
  const parts = [...host.querySelectorAll("#guest-nav li")].map((li) => [...li.querySelectorAll("span")].map((x) => x.getBoundingClientRect()));
  const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const overlaps = parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => a.some((x) => b.some((y) => hit(x, y)))));
  expect(overlaps).toEqual([]);
  expect(getComputedStyle(host.querySelector("#guest-nav li")!).position).toBe("fixed"); // the fan, not the list
  await userEvent.keyboard("{Escape}");
  await page.viewport(320, 640);
  await userEvent.click(menu());
  await expect.poll(() => host.querySelector("#guest-nav li")).toBeTruthy();
  expect(getComputedStyle(host.querySelector("#guest-nav li")!).position).not.toBe("fixed");
});

test("Home photos whose signing failed are asked again when the device is back online", async () => {
  serve({ "/api/guest/media": ["network", ok({ urls: { [P1]: "/one.webp", [P2]: "/two.webp" } })] });
  mount();
  await expect.poll(() => to("/api/guest/media")).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 50));
  dispatchEvent(new Event("online"));
  await expect.poll(() => host.querySelector<HTMLImageElement>("#photo-stack img")?.getAttribute("src")).toBe("/one.webp");
});

test("offline: a notice, and a failed read says offline rather than read failure", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  serve({ "/api/guest/list": ["network"] });
  mount({ section: "memories" });
  await expect.poll(() => text()).toContain("You’re offline. Reconnect to continue.");
  expect(text()).not.toContain("Couldn’t load this");
});

test("choosing the section already shown keeps focus: it moves to the heading", async () => {
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Home"));
  expect(document.activeElement).toBe(heading());
});

test("G8 says from the start when this device cannot store settings; unknown saved values are ignored", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "fr", corner: "middle" }));
  serve();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
  expect(menu().dataset.corner).toBe("left");
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  expect(host.querySelector("dialog[open]")?.textContent).toContain("Applies to this visit only");
});

// Q128 theme choice (owner, 2026-11-26: the prompt wears the suggested theme, over Home, with "Not now"; boards in
// .design/guest-theme). Continue saves the chosen theme; Not now, Close and Escape save the suggestion, else A.
const prompt = () => host.querySelector<HTMLDialogElement>("dialog[open]");
const radio = (id: string) => host.querySelector<HTMLInputElement>(`dialog[open] input[value="${id}"]`)!;
const saved = () => JSON.parse(localStorage.getItem("vegenus_prefs") ?? "{}");
const button = (label: string) => [...(prompt()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label)!;

test("first visit: the theme prompt over Home, the suggestion checked, focused and badged, the menu hidden", async () => {
  serve();
  mount({ firstVisit: true });
  await expect.poll(() => prompt()?.querySelector("h2")?.textContent).toBe("Choose a theme");
  expect(heading()?.textContent).toBe("[PARTNER_A] & [PARTNER_B]"); // Home behind it
  expect(document.documentElement.dataset.theme).toBe("c_cozy");
  expect(prompt()!.querySelector("legend")?.textContent).toBe("Theme");
  expect([...prompt()!.querySelectorAll<HTMLInputElement>("input[type=radio]")].map((r) => r.value)).toEqual(["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"]);
  expect(radio("c_cozy").checked).toBe(true);
  expect(document.activeElement).toBe(radio("c_cozy"));
  expect(radio("c_cozy").closest("label")?.textContent).toContain("Suggested");
  expect(radio("a_dreamy").closest("label")?.textContent).not.toContain("Suggested");
  expect(radio("b_cosmic").closest("label")?.textContent).toContain("B Cosmic");
  expect(radio("d_elegant").closest("label")?.getAttribute("data-theme")).toBe("d_elegant"); // each card in its own look
  expect(menu().hidden).toBe(true);
});

test("choosing previews at once; Continue saves it and focus goes to Home's heading", async () => {
  serve();
  mount({ firstVisit: true });
  await expect.poll(() => prompt()).toBeTruthy();
  await userEvent.click(radio("b_cosmic"));
  expect(document.documentElement.dataset.theme).toBe("b_cosmic");
  expect(saved().theme).toBeUndefined();
  await userEvent.click(button("Continue"));
  expect(prompt()).toBeNull();
  expect(saved().theme).toBe("b_cosmic");
  await expect.poll(() => document.activeElement).toBe(heading());
  expect(menu().hidden).toBe(false);
});

test("Not now and Escape keep the suggestion (else A) and do not ask again", async () => {
  serve();
  mount({ firstVisit: true });
  await expect.poll(() => prompt()).toBeTruthy();
  await userEvent.click(radio("d_elegant"));
  await userEvent.click(button("Not now"));
  expect(prompt()).toBeNull();
  expect(document.documentElement.dataset.theme).toBe("c_cozy");
  expect(saved().theme).toBe("c_cozy");
  await expect.poll(() => document.activeElement).toBe(heading());
  root?.unmount();
  host.remove();
  mount({ firstVisit: true });
  await expect.poll(() => heading()).toBeTruthy();
  expect(prompt()).toBeNull();

  root?.unmount();
  host.remove();
  localStorage.clear();
  mount({ firstVisit: true, summary: { ...SUMMARY, theme: null } });
  await expect.poll(() => prompt()).toBeTruthy();
  expect(radio("a_dreamy").checked).toBe(true);
  expect(prompt()!.textContent).not.toContain("Suggested");
  await userEvent.keyboard("{Escape}");
  expect(prompt()).toBeNull();
  expect(saved().theme).toBe("a_dreamy");
});

test("the prompt in Vietnamese, and with storage blocked it still applies and says so", async () => {
  serve();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  phone("fr-FR"); // neither of ours: the page default (T3.3)
  mount({ firstVisit: true, summary: { ...SUMMARY, default_lang: "vi" } });
  await expect.poll(() => prompt()).toBeTruthy();
  expect(prompt()!.textContent).toContain("Chọn giao diện");
  expect(radio("b_cosmic").closest("label")?.textContent).toContain("B Vũ trụ");
  // The live region is there from the start and speaks when a choice cannot be kept (polite announcement on select).
  const status = prompt()!.querySelector('[role="status"]')!;
  expect(status.textContent).toBe("");
  await userEvent.click(radio("b_cosmic"));
  expect(status.textContent).toBe("Chỉ áp dụng trong lần truy cập này");
  await userEvent.click(button("Tiếp tục"));
  expect(document.documentElement.dataset.theme).toBe("b_cosmic");
});

test("G8: the Theme group follows Language, applies and saves at once, and the suggestion keeps its badge", async () => {
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  expect([...prompt()!.querySelectorAll("legend")].map((l) => l.textContent)).toEqual(["Language", "Theme", "View", "Reduce motion", "Intro animations", "Menu corner"]);
  expect(radio("c_cozy").checked).toBe(true);
  await userEvent.click(radio("a_dreamy"));
  expect(document.documentElement.dataset.theme).toBe("a_dreamy");
  expect(saved().theme).toBe("a_dreamy");
  expect(radio("c_cozy").closest("label")?.textContent).toContain("Suggested");
});

// Theme-choice review: a saved choice beats a new suggestion, an unknown saved theme asks again, Close is a skip,
// new copy is at least 16 px, and the check mark is visual only.
test("a saved theme beats a later suggestion; an unknown saved theme asks again; Close keeps the suggestion", async () => {
  serve();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "d_elegant" }));
  mount({ firstVisit: true });
  await expect.poll(() => heading()).toBeTruthy();
  expect(prompt()).toBeNull();
  expect(document.documentElement.dataset.theme).toBe("d_elegant");
  root?.unmount();
  host.remove();
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "bogus" }));
  mount({ firstVisit: true });
  await expect.poll(() => prompt()).toBeTruthy();
  await userEvent.click(radio("a_dreamy"));
  await userEvent.click(button("Close"));
  expect(prompt()).toBeNull();
  expect(saved().theme).toBe("c_cozy");
});

test("the prompt's badge, help and status text are at least 16 px; the check mark adds nothing to the name", async () => {
  serve();
  mount({ firstVisit: true });
  await expect.poll(() => prompt()).toBeTruthy();
  const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
  const badge = radio("c_cozy").closest("label")!.querySelector("span:last-of-type")!;
  expect(badge.textContent).toBe("Suggested");
  expect(size(badge)).toBeGreaterThanOrEqual(16);
  const help = [...prompt()!.querySelectorAll("p")].find((p) => p.textContent?.startsWith("You can change"))!;
  expect(size(help)).toBeGreaterThanOrEqual(16);
  expect(size(prompt()!.querySelector('[role="status"]')!)).toBeGreaterThanOrEqual(16);
  const mark = getComputedStyle(radio("c_cozy").closest("label")!, "::after").content;
  expect(mark).toMatch(/^"✓"\s*\/\s*""$/);
});

// T3.1c G4 Together in Phase 3 (Q150): the place count, a search, milestones and anniversaries as place cards that open a
// sheet (guest UI §5 test 3 without pins: focus to the sheet heading, Escape and Close return it, previous and next wrap).
const WITH_TOGETHER: GuestSummary = { ...SUMMARY, sections: ["home", "memories", "together", "guestbook"] };
const place = (n: number, title: string, more: object = {}) => memory(n, { kind: "milestone", title, body: `[NOTE_${n}]`, ...more });

test("G4: Together in the menu between Memories and Wishes, its own address", async () => {
  serve({ "/api/guest/list": [ok({ items: [] })] });
  mount({ summary: WITH_TOGETHER });
  await expect.poll(() => heading()).toBeTruthy();
  await userEvent.click(menu());
  expect([...host.querySelectorAll("#guest-nav li")].map((li) => li.textContent)).toEqual(["Home", "Memories", "Together", "Wishes", "Sign in", "Settings"]); // T3.6b: Sign in before Settings
  await userEvent.click(item("Together"));
  await expect.poll(() => heading()?.textContent).toBe("Together");
  expect(location.pathname).toBe("/g/together");
  expect(to("/api/guest/list")[0].body).toEqual({ section: "together" });
  history.replaceState(null, "", "/");
});

test("G4: place cards open a sheet; previous and next wrap; Escape and Close return focus to the card", async () => {
  serve({ "/api/guest/list": [ok({ items: [place(1, "[PLACE_ONE]"), place(2, "[PLACE_TWO]")] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => text()).toContain("2 places");
  const card = (title: string) => [...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent?.includes(title))!;
  const sheet = () => host.querySelector<HTMLDialogElement>("dialog[open]");
  await userEvent.click(card("[PLACE_ONE]"));
  expect(sheet()?.querySelector("h2")?.textContent).toBe("[PLACE_ONE]");
  expect(document.activeElement).toBe(sheet()!.querySelector("h2"));
  expect(sheet()!.textContent).toContain("[NOTE_1]");
  const control = (label: string) => [...sheet()!.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;
  await userEvent.click(control("Next place"));
  expect(sheet()!.querySelector("h2")?.textContent).toBe("[PLACE_TWO]");
  await userEvent.click(control("Next place"));
  expect(sheet()!.querySelector("h2")?.textContent).toBe("[PLACE_ONE]");
  await userEvent.click(control("Previous place"));
  expect(sheet()!.querySelector("h2")?.textContent).toBe("[PLACE_TWO]");
  await userEvent.keyboard("{Escape}");
  expect(sheet()).toBeNull();
  // Focus returns on the dialog's close event (a queued task), as in G8.
  await expect.poll(() => document.activeElement).toBe(card("[PLACE_TWO]"));
  await userEvent.click(card("[PLACE_ONE]"));
  await userEvent.click(control("Close"));
  expect(sheet()).toBeNull();
  await expect.poll(() => document.activeElement).toBe(card("[PLACE_ONE]"));
});

test("G4 (Q67, T3.3): a place in the other language shows its own text, marked, with the note; an own-language one has none", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({ "/api/guest/list": [ok({ items: [place(1, "[PLACE_ONE]"), place(2, "[PLACE_TWO]", { title_alt: "[NƠI_HAI]", body_alt: "[GHI_CHÚ]", lang_alt: "vi" })] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  const card = (title: string) => [...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent?.includes(title))!;
  const sheet = () => host.querySelector<HTMLDialogElement>("dialog[open]");
  await expect.poll(() => card("[PLACE_ONE]")).toBeTruthy();
  await userEvent.click(card("[PLACE_ONE]"));
  expect(sheet()!.querySelector("h2")?.getAttribute("lang")).toBe("en");
  expect(sheet()!.textContent).toContain("Đang hiển thị ngôn ngữ gốc.");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(card("[NƠI_HAI]"));
  expect(sheet()!.querySelector("h2")?.textContent).toBe("[NƠI_HAI]");
  expect(sheet()!.textContent).not.toContain("Đang hiển thị ngôn ngữ gốc.");
});

test("G4: search finds places by name in either language, without accents; no match says so", async () => {
  serve({ "/api/guest/list": [ok({ items: [place(1, "Quán cà phê"), place(2, "[PLACE_TWO]", { title_alt: "Bãi biển", lang_alt: "vi" })] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  const search = () => host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await expect.poll(() => search()).toBeTruthy();
  expect(search().labels?.[0]?.textContent ?? search().getAttribute("aria-label")).toBe("Find one of our places");
  await userEvent.type(search(), "ca phe");
  expect(host.querySelectorAll("main li")).toHaveLength(1);
  await userEvent.clear(search());
  await userEvent.type(search(), "bien");
  expect(host.querySelectorAll("main li")).toHaveLength(1);
  await userEvent.clear(search());
  await userEvent.type(search(), "nowhere");
  expect(host.querySelectorAll("main li")).toHaveLength(0);
  expect(text()).toContain("No place with that name.");
});

// T4.5 step 3 (MAP.md "Storage and reads"): G4 reads its loaded places again on reconnect, on the return to the tab
// (visible again, or a restore from the back-forward cache), on Load more and on Try again. A place missing from the
// refreshed window is withdrawn only when its Together lookup says not_found; one that still opens stays, in cursor order.
const placeCard = (title: string) => [...host.querySelectorAll<HTMLButtonElement>("main li button")].find((b) => b.textContent?.includes(title));
const placeSheet = () => host.querySelector<HTMLDialogElement>("dialog[open]");
const titles = () => [...host.querySelectorAll("main li button span:first-of-type")].map((s) => s.textContent);
const visible = () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  onTestFinished(() => void delete (document as { visibilityState?: string }).visibilityState);
  document.dispatchEvent(new Event("visibilitychange"));
};

test("G4 (T4.5): reconnect and the return to the tab read the places again; the open sheet takes the new text, focus kept", async () => {
  const p2 = (title: string) => place(2, title, { map: { x: 1200, y: 3400 } });
  serve({ "/api/guest/list": [ok({ items: [place(1, "[PLACE_ONE]"), p2("[PLACE_TWO]")] }), ok({ items: [place(1, "[PLACE_ONE]"), p2("[RENAMED]")] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => placeCard("[PLACE_TWO]")).toBeTruthy();
  await userEvent.click(placeCard("[PLACE_TWO]")!);
  const next = [...placeSheet()!.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Next place")!;
  next.focus();
  dispatchEvent(new Event("online"));
  await expect.poll(() => placeSheet()?.querySelector("h2")?.textContent).toBe("[RENAMED]");
  expect(document.activeElement).toBe(next);
  expect(to("/api/guest/list").map((c) => c.body)).toEqual([{ section: "together" }, { section: "together" }]);
  expect(to("/api/guest/place")).toHaveLength(0);
  visible();
  await expect.poll(() => to("/api/guest/list")).toHaveLength(3);
  dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
  dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  await expect.poll(() => to("/api/guest/list")).toHaveLength(4);
  await new Promise((r) => setTimeout(r, 50));
  expect(to("/api/guest/list")).toHaveLength(4); // a fresh page load is the entry read, not a second one
  expect(placeSheet()?.querySelector("h2")?.textContent).toBe("[RENAMED]");
});

test("G4 (T4.5): a place gone from the window is withdrawn when its lookup says not_found; its open sheet closes onto the heading", async () => {
  const rows = [place(1, "[PLACE_ONE]"), place(2, "[PLACE_TWO]"), place(3, "[PLACE_THREE]")];
  serve({
    "/api/guest/list": [ok({ items: rows }), ok({ items: [rows[0], rows[2]] })],
    "/api/guest/place": [{ status: 404, body: { error: "not_found" } }],
  });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => placeCard("[PLACE_TWO]")).toBeTruthy();
  await userEvent.click(placeCard("[PLACE_TWO]")!);
  dispatchEvent(new Event("online"));
  await expect.poll(() => placeSheet()).toBeNull();
  expect(titles()).toEqual(["[PLACE_ONE]", "[PLACE_THREE]"]);
  expect(text()).toContain("2 places");
  expect(to("/api/guest/place").map((c) => c.body)).toEqual([{ id: rows[1].id }]);
  await expect.poll(() => document.activeElement).toBe(heading());
});

test("G4 (T4.5): a place that left the window but still opens stays in cursor order with its sheet; a failed lookup keeps it", async () => {
  const rows = [place(1, "[PLACE_ONE]"), place(2, "[PLACE_TWO]"), place(3, "[PLACE_THREE]")];
  serve({
    "/api/guest/list": [ok({ items: rows }), ok({ items: [rows[0], rows[2]] })],
    "/api/guest/place": [ok({ item: { ...rows[1], sort_order: 99 } }), "network"],
  });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => placeCard("[PLACE_TWO]")).toBeTruthy();
  await userEvent.click(placeCard("[PLACE_TWO]")!);
  dispatchEvent(new Event("online"));
  await expect.poll(() => titles()).toEqual(["[PLACE_ONE]", "[PLACE_THREE]", "[PLACE_TWO]"]);
  expect(placeSheet()?.querySelector("h2")?.textContent).toBe("[PLACE_TWO]");
  dispatchEvent(new Event("online"));
  await expect.poll(() => to("/api/guest/place")).toHaveLength(2);
  await new Promise((r) => setTimeout(r, 50));
  expect(titles()).toEqual(["[PLACE_ONE]", "[PLACE_THREE]", "[PLACE_TWO]"]); // a failed lookup proves nothing
  expect(placeSheet()?.querySelector("h2")?.textContent).toBe("[PLACE_TWO]");
});

test("G4 (T4.5): a lookup answered not_available is the gone flow", async () => {
  const rows = [place(1, "[PLACE_ONE]"), place(2, "[PLACE_TWO]")];
  serve({ "/api/guest/list": [ok({ items: rows }), ok({ items: [rows[0]] })], "/api/guest/place": [{ status: 404, body: { error: "not_available" } }] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => placeCard("[PLACE_TWO]")).toBeTruthy();
  dispatchEvent(new Event("online"));
  await expect.poll(() => text()).toContain("Access is no longer available.");
  expect(text()).not.toContain("[PLACE_ONE]");
});

test("G4 (T4.5): Load more, and again after a failure, reads the loaded range again, then the page after the refreshed window", async () => {
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => place(from + i, `[PLACE_${from + i}]`));
  const first = page(1, 50);
  serve({ "/api/guest/list": [ok({ items: first }), "network", ok({ items: first }), ok({ items: page(51, 1) })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => buttonNamed("Load more")).toBeTruthy();
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  expect(titles()).toHaveLength(50); // a failed read keeps what is loaded
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => titles()).toHaveLength(51);
  expect(to("/api/guest/list").map((c) => c.body)).toEqual([
    { section: "together" },
    { section: "together" },
    { section: "together" },
    { section: "together", after: { sort: 50, id: first[49].id } },
  ]);
  await expect.poll(() => document.activeElement).toBe(placeCard("[PLACE_51]"));
});

// T4.5 step 4a (MAP.md, CHECKS "Carried to build" 2): G4's 2D map, the Static map and Page's still. The theme's v5.2
// face with one marker per loaded place that has a pin, at (x / 10000 × 480, y / 10000 × 560); decorative (the list is
// the control); search narrows the list, not the map; the open place draws last with the route through its neighbours.
const pins = () => [...host.querySelectorAll<SVGGElement>("[data-map] [data-pin]")];
test("G4 (T4.5): the 2D map draws one marker per pinned place at its drawing position; list-only places have none", async () => {
  serve({
    "/api/guest/list": [
      ok({ items: [place(1, "[PLACE_ONE]", { map: { x: 2200, y: 3850 } }), place(2, "[LIST_ONLY]", { map: null }), place(3, "[PLACE_THREE]", { map: { x: 7800, y: 6150 } })] }),
    ],
  });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => pins()).toHaveLength(2);
  const map = host.querySelector("[data-map]")!;
  expect(map.getAttribute("aria-hidden")).toBe("true");
  expect(map.querySelectorAll("button, a, [tabindex]")).toHaveLength(0);
  expect(map.getAttribute("data-theme")).toBe("c_cozy");
  expect(map.querySelector("[data-art]")?.getAttribute("data-art")).toBe("C");
  // The frame holds the whole 480 × 560 drawing (C and D draw from y 14): no art is cut off.
  const box = map.querySelector("svg")!.viewBox.baseVal;
  expect([box.x <= 0, box.y <= 0, box.x + box.width >= 480, box.y + box.height >= 560]).toEqual([true, true, true, true]);
  expect(pins().map((p) => [p.dataset.pin, p.getAttribute("transform")])).toEqual([
    [place(1, "").id, "translate(105.6 215.6)"],
    [place(3, "").id, "translate(374.4 344.4)"],
  ]);
  expect(pins().map((p) => p.querySelector("[data-head]")?.getAttribute("transform"))).toEqual(["scale(1)", "scale(1)"]);
  expect(host.querySelector("[data-route]")?.getAttribute("d") ?? "").toBe("");
  await userEvent.type(host.querySelector<HTMLInputElement>('input[type="search"]')!, "nowhere");
  expect(host.querySelectorAll("main li")).toHaveLength(0);
  expect(pins()).toHaveLength(2); // search narrows the list, not the map
  await userEvent.clear(host.querySelector<HTMLInputElement>('input[type="search"]')!);
  await userEvent.click(placeCard("[PLACE_ONE]")!);
  expect(pins().at(-1)?.dataset.pin).toBe(place(1, "").id); // the open place draws last
  expect(pins().at(-1)?.hasAttribute("data-selected")).toBe(true);
  expect(host.querySelector("[data-route]")?.getAttribute("d")).toMatch(/^M374\.4 344\.4 Q/);
  expect(sent.map((c) => c.url).filter((url) => url !== "/api/guest/list")).toEqual([]); // no map images, no photo here
});

test("G4 (T4.5): marker heads shrink with density (1 to 4, 5 to 12, 13 to 40) and back to front by depth", async () => {
  const pinned = (n: number) => Array.from({ length: n }, (_, i) => place(i + 1, `[PLACE_${i + 1}]`, { map: { x: 2200 + i * 100, y: 7300 - i * 100 } }));
  for (const [n, scale] of [[4, "scale(1)"], [5, "scale(0.68)"], [13, "scale(0.42)"]] as const) {
    serve({ "/api/guest/list": [ok({ items: pinned(n) })] });
    mount({ summary: WITH_TOGETHER, section: "together" });
    await expect.poll(() => pins()).toHaveLength(n);
    expect(new Set(pins().map((p) => p.querySelector("[data-head]")?.getAttribute("transform")))).toEqual(new Set([scale]));
    const ys = pins().map((p) => Number(p.getAttribute("transform")!.split(" ")[1].slice(0, -1)));
    expect(ys).toEqual(ys.toSorted((a, b) => a - b));
    root?.unmount();
    host.remove();
  }
});

test("G4 (T4.5): Page and Static show the same map markers for the same loaded places", async () => {
  const rows = [place(1, "[PLACE_ONE]", { map: { x: 2200, y: 3850 } }), place(2, "[PLACE_TWO]", { map: { x: 3800, y: 6150 } })];
  const seen: (string | null)[][] = [];
  for (const mode of ["static", "page"]) {
    if (mode === "page") working3d();
    else webgl(false);
    serve({ "/api/guest/list": [ok({ items: rows })] });
    mount({ summary: WITH_TOGETHER, section: "together" });
    // Page waits for the idle-time WebGL probe, which may take its full 2 s timeout on a busy runner (CI, PR #125).
    await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe(mode);
    await expect.poll(() => pins()).toHaveLength(2);
    seen.push(pins().map((p) => `${p.dataset.pin} ${p.getAttribute("transform")}`));
    root?.unmount();
    host.remove();
    vi.restoreAllMocks();
  }
  expect(seen[1]).toEqual(seen[0]);
});

test("G4 (T4.5): a withdrawn place's marker goes in the same update as its card", async () => {
  const rows = [place(1, "[PLACE_ONE]", { map: { x: 2200, y: 3850 } }), place(2, "[PLACE_TWO]", { map: { x: 3800, y: 6150 } })];
  serve({ "/api/guest/list": [ok({ items: rows }), ok({ items: [rows[0]] })], "/api/guest/place": [{ status: 404, body: { error: "not_found" } }] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => pins()).toHaveLength(2);
  dispatchEvent(new Event("online"));
  await expect.poll(() => titles()).toEqual(["[PLACE_ONE]"]);
  expect(pins().map((p) => p.dataset.pin)).toEqual([rows[0].id]);
});

// Review fix round 1: two loaded pages are read again in full; a place withdrawn from the second page is looked up alone,
// the others stay, and Load more continues after the refreshed window's own end.
const places = (from: number, n: number, skip?: number) => Array.from({ length: n + (skip ? 1 : 0) }, (_, i) => from + i).filter((n) => n !== skip).map((n) => place(n, `[PLACE_${n}]`));
// Phase 5 security review: World reads every place for its room, so the read has a ceiling and ends when the station is left.
test("World's Together read stops after 20 server pages and as soon as its station is left", async () => {
  serve({ "/api/guest/list": Array.from({ length: 25 }, (_, i) => ok({ items: places(i * 50 + 1, 50) })) });
  expect((await roomItems("together", "en")).length).toBe(1000);
  expect(to("/api/guest/list").length).toBe(20);
  let release = () => {};
  const held = () => new Promise<Reply>((done) => (release = () => done(ok({ items: places(51, 50) }))));
  serve({ "/api/guest/list": [ok({ items: places(1, 50) }), held, ok({ items: places(101, 50) })] });
  const stop = new AbortController();
  const read = roomItems("together", "en", undefined, stop.signal);
  await expect.poll(() => to("/api/guest/list").length).toBe(2);
  stop.abort();
  release();
  await expect(read).rejects.toThrow();
  expect(to("/api/guest/list").length).toBe(2);
});
test("G4 (T4.5): a re-read covers every loaded page; a place withdrawn from page two goes alone; Load more continues after the window", async () => {
  const [p1, p2, p2b] = [places(1, 50), places(51, 50), places(51, 50, 75)];
  serve({
    "/api/guest/list": [ok({ items: p1 }), ok({ items: p1 }), ok({ items: p2 }), ok({ items: p1 }), ok({ items: p2b }), ok({ items: p1 }), ok({ items: p2b }), ok({ items: places(102, 1) })],
    "/api/guest/place": [{ status: 404, body: { error: "not_found" } }],
  });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => buttonNamed("Load more")).toBeTruthy();
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => titles()).toHaveLength(100);
  dispatchEvent(new Event("online"));
  await expect.poll(() => titles().includes("[PLACE_101]")).toBe(true);
  expect(titles()).toHaveLength(100);
  expect(titles()).not.toContain("[PLACE_75]");
  expect(titles()).toContain("[PLACE_76]");
  expect(to("/api/guest/place").map((c) => c.body)).toEqual([{ id: p2[24].id }]);
  expect(to("/api/guest/list")[4].body).toEqual({ section: "together", after: { sort: 50, id: p1[49].id } });
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => titles()).toHaveLength(101);
  expect(to("/api/guest/list").at(-1)!.body).toEqual({ section: "together", after: { sort: 101, id: p2b[49].id } });
});

test("G4 (T4.5): a background re-read answered after a newer Load more changes nothing", async () => {
  const p1 = places(1, 50);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  serve({ "/api/guest/list": [ok({ items: p1 }), () => held.then(() => ok({ items: p1 })), ok({ items: p1 }), ok({ items: places(51, 1) })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => buttonNamed("Load more")).toBeTruthy();
  dispatchEvent(new Event("online"));
  await expect.poll(() => to("/api/guest/list")).toHaveLength(2);
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => titles()).toHaveLength(51);
  release();
  await new Promise((r) => setTimeout(r, 100));
  expect(titles()).toHaveLength(51);
  expect(document.activeElement).toBe(placeCard("[PLACE_51]"));
});

test("G4 (T4.5): reconnecting after a failed read reads again and clears the failure; an empty list picks up a new place", async () => {
  serve({ "/api/guest/list": ["network", ok({ items: [place(1, "[PLACE_ONE]")] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  dispatchEvent(new Event("online"));
  await expect.poll(() => titles()).toEqual(["[PLACE_ONE]"]);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  root?.unmount();
  host.remove();
  serve({ "/api/guest/list": [ok({ items: [] }), ok({ items: [place(1, "[PLACE_ONE]")] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => to("/api/guest/list")).toHaveLength(1);
  visible();
  await expect.poll(() => titles()).toEqual(["[PLACE_ONE]"]);
});

// Fix re-review: a re-read that removes the focused Try again moves focus on, as a retry that worked does.
test("G4 (T4.5): a reconnect that removes the focused Try again moves focus to the first new card", async () => {
  serve({ "/api/guest/list": ["network", ok({ items: [place(1, "[PLACE_ONE]")] })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => buttonNamed("Try again")).toBeTruthy();
  buttonNamed("Try again")!.focus();
  dispatchEvent(new Event("online"));
  await expect.poll(() => buttonNamed("Try again")).toBeUndefined();
  await expect.poll(() => document.activeElement).toBe(placeCard("[PLACE_ONE]"));
});

test("G4 (T4.5): a failed Load more, then a reconnect that reads: the failure notice goes and Load more stays", async () => {
  const p1 = places(1, 50);
  serve({ "/api/guest/list": [ok({ items: p1 }), "network", ok({ items: p1 })] });
  mount({ summary: WITH_TOGETHER, section: "together" });
  await expect.poll(() => buttonNamed("Load more")).toBeTruthy();
  await userEvent.click(buttonNamed("Load more")!);
  await expect.poll(() => host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  dispatchEvent(new Event("online"));
  await expect.poll(() => host.querySelector('[role="alert"]')).toBeNull();
  expect(buttonNamed("Load more")).toBeTruthy();
  expect(titles()).toHaveLength(50);
});

// T3.1c G3 memory album (screens G3; editable copy §3.3; Q67, Q68): an opening page with the cover and contents, the
// message (with its voice note), photo pages of four, a video page; previous and next, a contents list, a photo viewer;
// video and voice are signed only when played. Own address /g/memories/<id>.
const media = (n: number, kind: string, more: object = {}) => ({
  id: `00000000-0000-0000-0000-${String(2000 + n).padStart(12, "0")}`, kind, width: 4, height: 3, duration_ms: null, alt: `[ALT_${n}]`, alt_alt: null, ...more,
});
const ALBUM = memory(1, {
  title: "[TRIP]", body: "[MESSAGE]",
  media: [1, 2, 3, 4, 5, 6].map((n) => media(n, "photo")).concat([media(7, "video", { duration_ms: 24000 }), media(8, "audio", { alt: "[TRANSCRIPT]" })]),
});
const button2 = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;
const pageLabel = () => host.querySelector<HTMLButtonElement>("button[aria-controls='album-contents']")?.textContent;

test("G3: a memory card opens the album at its own address; pages turn; the contents list jumps", async () => {
  serve({ "/api/guest/list": [ok({ items: [ALBUM] })], "/api/guest/item": [ok({ item: ALBUM })] });
  mount({ section: "memories" });
  await expect.poll(() => host.querySelector(`a[href="/g/memories/${M1}"]`)).toBeTruthy();
  await userEvent.click(host.querySelector(`a[href="/g/memories/${M1}"]`)!);
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  await expect.poll(() => document.activeElement).toBe(heading()); // focus moves in an effect after the heading renders
  expect(location.pathname).toBe(`/g/memories/${M1}`);
  expect(to("/api/guest/item")[0].body).toEqual({ id: M1 });
  // Opening, Message, Photos 2-5, Photo 6, Video.
  expect(pageLabel()).toBe("Page 1 of 5");
  await userEvent.click(button2("Next page"));
  expect(pageLabel()).toBe("Page 2 of 5");
  expect(text()).toContain("[MESSAGE]");
  expect(document.activeElement).toBe(button2("Next page"));
  await userEvent.click(button2("Next page"));
  expect(host.querySelectorAll("main .album-photo")).toHaveLength(4);
  await userEvent.click(button2("Previous page"));
  expect(pageLabel()).toBe("Page 2 of 5");
  await userEvent.click(host.querySelector<HTMLButtonElement>("button[aria-controls='album-contents']")!);
  const chapters = [...host.querySelectorAll<HTMLButtonElement>("#album-contents button")];
  expect(chapters.map((c) => c.textContent)).toEqual(["Opening", "Message", "Photos", "Video"]);
  await userEvent.click(chapters[3]);
  expect(pageLabel()).toBe("Page 5 of 5");
  expect(button2("Next page").getAttribute("aria-disabled")).toBe("true");
  history.replaceState(null, "", "/");
});

test("G3: the message falls back to the original language with a note (Q67); the voice note signs only on play", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({ "/api/guest/item": [ok({ item: ALBUM })], "/api/guest/media": [ok({ urls: {} }), ok({ urls: { [media(8, "audio").id]: "/voice.m4a" } })] });
  mount({ section: "memories", item: M1 });
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  // The title fell back too: the note sits under it on the opening page (guest UI §6 "Missing translation").
  expect(heading()?.getAttribute("lang")).toBe("en");
  expect(host.querySelector("main header")?.textContent).toContain("Đang hiển thị ngôn ngữ gốc.");
  await userEvent.click(button2("Trang tiếp"));
  // One note per screen: the header's already covers the message (T3.3 review).
  expect(host.querySelector("main")?.textContent?.split("Đang hiển thị ngôn ngữ gốc.").length).toBe(2);
  expect([...host.querySelectorAll("main p")].find((p) => p.textContent === "[MESSAGE]")?.getAttribute("lang")).toBe("en");
  expect(text()).toContain("[TRANSCRIPT]");
  expect(to("/api/guest/media").some((c) => c.body.variant === "audio")).toBe(false);
  await userEvent.click(button2("Nghe lời nhắn"));
  await expect.poll(() => host.querySelector("main audio")?.getAttribute("src")).toBe("/voice.m4a");
  expect(to("/api/guest/media").at(-1)!.body).toMatchObject({ ids: [media(8, "audio").id], variant: "audio" });
});

test("G3: the photo viewer opens on a photo, wraps, and Escape returns focus to it; video signs only on play", async () => {
  serve({ "/api/guest/item": [ok({ item: ALBUM })] });
  mount({ section: "memories", item: M1 });
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  await userEvent.click(button2("Next page"));
  await userEvent.click(button2("Next page"));
  const photo = host.querySelectorAll<HTMLButtonElement>("main .album-photo")[3];
  await userEvent.click(photo);
  const viewer = () => host.querySelector<HTMLDialogElement>("dialog[open]");
  expect(viewer()?.textContent).toContain("Photo 5 of 6");
  const control = (label: string) => [...viewer()!.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label)!;
  await userEvent.click(control("Next photo"));
  expect(viewer()?.textContent).toContain("Photo 6 of 6");
  await userEvent.click(control("Next photo"));
  expect(viewer()?.textContent).toContain("Photo 1 of 6");
  await userEvent.keyboard("{Escape}");
  expect(viewer()).toBeNull();
  await expect.poll(() => document.activeElement).toBe(photo); // focus returns on the next frame (a busy host delays it)
  await userEvent.click(button2("Next page"));
  await userEvent.click(button2("Next page"));
  expect(host.querySelector("main video")).toBeNull();
  expect(to("/api/guest/media").some((c) => c.body.variant === "video")).toBe(false);
  await userEvent.click(button2("Play video"));
  await expect.poll(() => to("/api/guest/media").some((c) => c.body.variant === "video")).toBe(true);
});

test("G3: a memory that is gone says so, with a way back to Memories", async () => {
  serve({ "/api/guest/item": [{ status: 404, body: { error: "not_found" } }], "/api/guest/list": [ok({ items: [] })] });
  mount({ section: "memories", item: M1 });
  await expect.poll(() => text()).toContain("This memory is no longer available.");
  await userEvent.click([...host.querySelectorAll("main a")].find((a) => a.textContent === "Back to Memories")!);
  await expect.poll(() => heading()?.textContent).toBe("Memories");
});

test("G2: a memory card is a link named by its card (title and date), for screen readers", async () => {
  serve({ "/api/guest/list": [ok({ items: [memory(1, { title: "[CARD]" })] })] });
  mount({ section: "memories" });
  await expect.element(page.getByRole("link", { name: /\[CARD\].*2024/ })).toBeInTheDocument();
});

// T3.1c review fixes.
test("G3 review: a photo without alt text, or not loaded yet, is a button named by its place", async () => {
  const bare = memory(1, { title: "[T]", media: [media(1, "photo", { alt: null }), media(2, "photo", { alt: null })] });
  serve({ "/api/guest/item": [ok({ item: bare })] });
  mount({ section: "memories", item: M1 });
  await expect.element(page.getByRole("button", { name: "Photo 1 of 2" })).toBeInTheDocument();
});

test("G3 review: an album photo whose URL expired is signed again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const id = media(1, "photo").id;
  serve({ "/api/guest/item": [ok({ item: ALBUM })], "/api/guest/media": [ok({ urls: { [id]: "/a.webp" } }), ok({ urls: { [id]: "/a2.webp" } })] });
  mount({ section: "memories", item: M1 });
  const img = () => host.querySelector<HTMLImageElement>("main .album-photo img");
  await expect.poll(() => img()?.getAttribute("src")).toBe("/a.webp");
  vi.setSystemTime(Date.now() + 301_000);
  img()!.dispatchEvent(new Event("error"));
  await expect.poll(() => img()?.getAttribute("src")).toBe("/a2.webp");
});

test("G3 review: Play video can be tried again after its signing failed", async () => {
  const film = memory(1, { title: "[T]", media: [media(7, "video", { duration_ms: 24000 })] });
  const vid = media(7, "video").id;
  serve({ "/api/guest/item": [ok({ item: film })], "/api/guest/media": [ok({ urls: {} }), { status: 503, body: { error: "unavailable" } }, ok({ urls: { [vid]: "/v.mp4" } })] });
  mount({ section: "memories", item: M1 });
  await expect.poll(() => heading()?.textContent).toBe("[T]");
  await userEvent.click(button2("Next page"));
  await userEvent.click(button2("Play video"));
  await expect.poll(() => to("/api/guest/media").filter((c) => c.body.variant === "video")).toHaveLength(1);
  await userEvent.click(button2("Play video"));
  await expect.poll(() => host.querySelector("main video")?.getAttribute("src")).toBe("/v.mp4");
});

// T4.6 step 3 (guest motion §4): Back from an album restores the card that opened it (it was the list heading before).
test("G3 review: Back to Memories goes back through history; the browser Back from an album focuses the card that opened it", async () => {
  serve({ "/api/guest/list": [ok({ items: [ALBUM] })], "/api/guest/item": [ok({ item: ALBUM })] });
  mount({ section: "memories" });
  const push = vi.spyOn(history, "pushState");
  await expect.poll(() => host.querySelector(`a[href="/g/memories/${M1}"]`)).toBeTruthy();
  await userEvent.click(host.querySelector(`a[href="/g/memories/${M1}"]`)!);
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  await userEvent.click([...host.querySelectorAll("main a")].find((a) => a.textContent === "Back to Memories")!);
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  expect(push).toHaveBeenCalledTimes(1);
  await expect.poll(() => host.querySelector(`a[href="/g/memories/${M1}"]`)).toBeTruthy(); // the list reads its cards again
  await expect.poll(() => document.activeElement).toBe(host.querySelector(`a[href="/g/memories/${M1}"]`));
  await userEvent.click(host.querySelector(`a[href="/g/memories/${M1}"]`)!);
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  history.back();
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  await expect.poll(() => document.activeElement).toBe(host.querySelector(`a[href="/g/memories/${M1}"]`));
  push.mockRestore();
  history.replaceState(null, "", "/");
});

test("G4 review: the no-match notice is a live region present before searching; one place has no previous or next", async () => {
  serve({ "/api/guest/list": [ok({ items: [place(1, "[ONLY]")] })] });
  mount({ section: "together" });
  await expect.poll(() => host.querySelector("main li button")).toBeTruthy();
  const regions = [...host.querySelectorAll("main [role='status']")];
  await userEvent.type(host.querySelector<HTMLInputElement>("input[type='search']")!, "nowhere");
  expect(regions.some((r) => r.isConnected && r.textContent === "No place with that name.")).toBe(true);
  await userEvent.clear(host.querySelector<HTMLInputElement>("input[type='search']")!);
  await userEvent.click(host.querySelector<HTMLButtonElement>("main li button")!);
  await expect.poll(() => host.querySelector("dialog[open] h2")?.textContent).toBe("[ONLY]");
  expect([...host.querySelectorAll("dialog[open] button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Close"]);
});

test("G1 review: the photo stack is named by its place while its photo is not loaded, even with alt text", async () => {
  serve();
  mount();
  await expect.element(page.getByRole("button", { name: "Photo 1 of 2" })).toBeInTheDocument();
});

test("G2 review: a list thumbnail whose URL expired is signed again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const id = media(1, "photo").id;
  serve({ "/api/guest/list": [ok({ items: [memory(1, { media: [media(1, "photo")] })] })], "/api/guest/media": [ok({ urls: { [id]: "/t.webp" } }), ok({ urls: { [id]: "/t2.webp" } })] });
  mount({ section: "memories" });
  const img = () => host.querySelector<HTMLImageElement>("main li img");
  await expect.poll(() => img()?.getAttribute("src")).toBe("/t.webp");
  vi.setSystemTime(Date.now() + 301_000);
  img()!.dispatchEvent(new Event("error"));
  await expect.poll(() => img()?.getAttribute("src")).toBe("/t2.webp");
});

// T3.1pc (Q155): the same views for a visitor at /p/<name>: every read names the page instead of sending a token, and
// the addresses follow /p/<name>, with the browser's Back as for /g.
test("a visitor at /p/<name>: reads name the page, menu, cards and Back follow /p/<name>", async () => {
  serve({ "/api/guest/list": [ok({ items: [ALBUM] })], "/api/guest/item": [ok({ item: ALBUM })] });
  history.replaceState(null, "", "/p/our-page");
  mount({ cred: { page: "our-page" } });
  await expect.poll(() => to("/api/guest/media").length).toBeGreaterThan(0);
  expect(to("/api/guest/media")[0].body).toMatchObject({ page: "our-page" });
  expect(to("/api/guest/media")[0].body).not.toHaveProperty("token");
  await userEvent.click(menu());
  expect(item("Memories").getAttribute("href")).toBe("/p/our-page/memories");
  await userEvent.click(item("Memories"));
  expect(location.pathname).toBe("/p/our-page/memories");
  expect(to("/api/guest/list")[0].body).toEqual({ section: "memories", page: "our-page" });
  await expect.poll(() => host.querySelector(`a[href="/p/our-page/memories/${M1}"]`)).toBeTruthy();
  await userEvent.click(host.querySelector(`a[href="/p/our-page/memories/${M1}"]`)!);
  expect(location.pathname).toBe(`/p/our-page/memories/${M1}`);
  await expect.poll(() => heading()?.textContent).toBe("[TRIP]");
  expect(to("/api/guest/item")[0].body).toEqual({ id: M1, page: "our-page" });
  history.back();
  await expect.poll(() => heading()?.textContent).toBe("Memories");
  history.replaceState(null, "", "/");
});

// T3.2b: G6 Leave a wish and G7 sent (guest UI §8; Q73, Q75, Q78), with the daily-limit notice (canvas page 14).
const SENT = ok({ status: "sent" });
const wishButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!;
const sheet = () => host.querySelector<HTMLDialogElement>("dialog[open]");
const field = (id: "wish-name" | "wish-body") => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
const inSheet = (label: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
const consent = () => host.querySelector<HTMLInputElement>("#wish-consent")!;
// T3.2c: each wish needs the consent box ticked (never remembered); Send itself is unchanged.
async function send() {
  if (consent() && !consent().checked) await userEvent.click(consent());
  await userEvent.click(inSheet("Send wish"));
}
async function openForm(more: Record<string, Reply[]> = {}, props: Partial<Parameters<typeof GuestApp>[0]> = {}) {
  serve({ "/api/guest/wishes": [ok({ entries: [] })], "/api/guest/wish": [SENT], ...more });
  mount({ section: "guestbook", ...props });
  await expect.poll(() => wishButton()).toBeTruthy();
  await userEvent.click(wishButton());
  await expect.poll(() => sheet()?.getAttribute("aria-labelledby")).toBeTruthy();
}

test("G6: Send checks the fields and focuses the first problem; a sent wish shows G7; Back returns to the button", async () => {
  await openForm();
  expect(sheet()!.querySelector("h2")?.textContent).toBe("Leave a wish");
  expect(document.activeElement).toBe(field("wish-name"));
  expect(field("wish-name").placeholder).toBe("Your name");
  expect(field("wish-body").placeholder).toBe("A few words for us");
  expect(sheet()!.textContent).toContain("To stop spam, we keep a scrambled code made from your network address for 24 hours, never the address itself.");
  await send();
  expect(sheet()!.textContent).toContain("Enter a display name.");
  expect(sheet()!.textContent).toContain("Write a wish.");
  expect(field("wish-name").getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(field("wish-name"));
  expect(to("/api/guest/wish")).toHaveLength(0);

  await userEvent.fill(field("wish-name"), "  [GUEST]  ");
  await send();
  expect(document.activeElement).toBe(field("wish-body"));
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("Wish sent!");
  const [post] = to("/api/guest/wish");
  expect(post.body).toEqual({ submission_id: expect.stringMatching(/^[0-9a-f-]{36}$/), display_name: "  [GUEST]  ", body: "[WISH_TEXT]", lang: "en", consent: noticeNow().version });
  await expect.poll(() => document.activeElement).toBe(sheet()!.querySelector("h2")); // focus follows the render
  expect(sheet()!.textContent).toContain("Thank you! [PARTNER_A] & [PARTNER_B] will read it soon.");
  expect(sheet()!.textContent).not.toContain("[WISH_TEXT]");
  expect(text()).not.toContain("[WISH_TEXT]"); // never a public pending card (Q34d)
  await userEvent.click(inSheet("Back to the wishes"));
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(wishButton());

  // A new wish starts empty with a new submission id.
  await userEvent.click(wishButton());
  expect(field("wish-name").value).toBe("");
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(2);
  expect(to("/api/guest/wish")[1].body.submission_id).not.toBe(post.body.submission_id);
});

test("G6: counters are always visible and count what a person sees; over a cap explains and keeps the text", async () => {
  await openForm();
  expect(sheet()!.textContent).toContain("0/40");
  expect(sheet()!.textContent).toContain("0/500");
  await userEvent.fill(field("wish-name"), "n".repeat(31));
  expect(sheet()!.textContent).toContain("31/40");
  await userEvent.fill(field("wish-name"), "ế".normalize("NFD").repeat(32));
  expect(sheet()!.textContent).toContain("32/40");
  await userEvent.fill(field("wish-name"), "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}".repeat(41));
  expect(sheet()!.textContent).toContain("41/40");
  await userEvent.fill(field("wish-body"), "m".repeat(501));
  expect(sheet()!.textContent).toContain("501/500");
  await send();
  expect(sheet()!.textContent).toContain("Display name must be 40 characters or fewer.");
  expect(sheet()!.textContent).toContain("Wish must be 500 characters or fewer.");
  expect(field("wish-body").value).toHaveLength(501);
  expect(to("/api/guest/wish")).toHaveLength(0);
  // The counter is described to its field, not announced on every keystroke.
  expect(field("wish-body").getAttribute("aria-describedby")).toContain("wish-body-count");
  expect(host.querySelector("#wish-body-count")?.getAttribute("aria-live")).toBeNull();
});

test("G6: the daily limit opens the notice with the come-back time; I understand returns to the kept draft", async () => {
  await openForm({ "/api/guest/wish": [{ status: 429, body: { error: "rate_limited", retry_after: 3600, shared: true } }] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  const notice = () => host.querySelector<HTMLElement>("[role=alertdialog]");
  await expect.poll(() => notice()?.querySelector("h2")?.textContent).toBe("Thank you for your kind wishes");
  await expect.poll(() => (notice() as HTMLDialogElement).open).toBe(true); // showModal (and its focus) runs in an effect
  expect(notice()!.textContent).toMatch(/Come back at \d{2}:\d{2}/);
  expect(notice()!.textContent).toContain("In 1 h 0 min");
  expect(notice()!.textContent).toContain("People on the same Wi-Fi may share this limit.");
  // No rule numbers (Q75); on a shared network it never claims the guest's wishes are waiting.
  expect(notice()!.querySelector("#limit-description")?.textContent).toBe("This wish wasn’t sent. Come back after this pause to leave a little more kindness.");
  expect(notice()!.contains(document.activeElement)).toBe(true);
  await userEvent.click([...notice()!.querySelectorAll("button")].find((b) => b.textContent === "I understand")!);
  expect(notice()).toBeNull();
  expect(field("wish-body").value).toBe("[WISH_TEXT]");
  expect(document.activeElement).toBe(inSheet("Send wish"));
});

test("G6: an uncertain answer keeps the draft and the submission id; sending again reuses it; an edit gets a new one", async () => {
  await openForm({ "/api/guest/wish": ["network", { status: 503 }, SENT] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => sheet()!.textContent).toContain("We couldn’t confirm whether it was sent.");
  expect(to("/api/guest/wish")).toHaveLength(1); // no automatic resend
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(2);
  expect(to("/api/guest/wish")[1].body.submission_id).toBe(to("/api/guest/wish")[0].body.submission_id);
  await userEvent.fill(field("wish-body"), "[WISH_TEXT_2]");
  await send();
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("Wish sent!");
  expect(to("/api/guest/wish")[2].body.submission_id).not.toBe(to("/api/guest/wish")[0].body.submission_id);
});

test("G6: text the server refuses is not sent and the draft stays; while sending, Send does not send twice", async () => {
  let release = () => {};
  serve({ "/api/guest/wishes": [ok({ entries: [] })], "/api/guest/wish": [{ status: 400, body: { error: "invalid" } }] });
  mount({ section: "guestbook" });
  await expect.poll(() => wishButton()).toBeTruthy();
  await userEvent.click(wishButton());
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => sheet()!.textContent).toContain("Not sent. Your draft is still here.");
  vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(new Response(JSON.stringify({ status: "sent" }))))));
  await send();
  expect(inSheet("Sending…").getAttribute("aria-disabled")).toBe("true");
  inSheet("Sending…").click(); // a DOM click: Playwright will not click an aria-disabled button
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/guest/wish")).toHaveLength(2);
  release();
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("Wish sent!");
});

test("G6: offline disables sending with the reason; closing a written wish asks first; Escape too", async () => {
  await openForm();
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  await expect.poll(() => sheet()!.textContent).toContain("You are offline. Reconnect to continue; your draft is still here.");
  await userEvent.fill(field("wish-name"), "[GUEST]");
  expect(inSheet("Send wish").getAttribute("aria-disabled")).toBe("true");
  inSheet("Send wish").click();
  expect(to("/api/guest/wish")).toHaveLength(0);

  await userEvent.click(inSheet("Close"));
  expect(sheet()!.textContent).toContain("Discard this unsent draft? Its content will not be saved.");
  expect(document.activeElement).toBe(inSheet("Keep writing"));
  await userEvent.click(inSheet("Keep writing"));
  expect(field("wish-body").value).toBe("[WISH_TEXT]");
  await userEvent.keyboard("{Escape}");
  expect(sheet()).not.toBeNull();
  await userEvent.click(inSheet("Discard"));
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(wishButton());
  await userEvent.click(wishButton());
  expect(field("wish-body").value).toBe("");
  await userEvent.keyboard("{Escape}"); // an empty form closes at once
  expect(sheet()).toBeNull();
});

test("G6: a visitor posts by the page's name in the language chosen in G8; access gone closes everything", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({ "/api/guest/wishes": [ok({ entries: [] })], "/api/guest/wish": [{ status: 404, body: { error: "not_available" } }] });
  mount({ section: "guestbook", cred: { page: "our-page" } });
  const vi_ = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Gửi lời chúc")!;
  await expect.poll(() => vi_()).toBeTruthy();
  await userEvent.click(vi_());
  await userEvent.fill(field("wish-name"), "[KHÁCH]");
  await userEvent.fill(field("wish-body"), "[LỜI_CHÚC]");
  await userEvent.click(consent());
  await userEvent.click([...sheet()!.querySelectorAll("button")].find((b) => b.textContent === "Gửi lời chúc")!);
  await expect.poll(() => text()).toContain("Quyền truy cập không còn hiệu lực.");
  expect(to("/api/guest/wish")[0].body).toMatchObject({ lang: "vi", page: "our-page" });
  expect(sheet()).toBeNull();
});

// T3.2b review fixes (fresh-context review of G6/G7 and the notice).
async function hitLimit(body: object) {
  await openForm({ "/api/guest/wish": [{ status: 429, body }] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
}
const notice = () => host.querySelector<HTMLElement>("[role=alertdialog]");

test("G6 review: Escape in the notice closes the notice only, back to the kept draft with focus on Send", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: false });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true); // open, not only mounted: showModal runs in an effect
  expect(notice()!.textContent).not.toContain("Wi-Fi");
  expect(notice()!.querySelector("#limit-description")?.textContent).toBe("Your wishes are waiting for approval; come back after this pause to leave a little more kindness.");
  await userEvent.keyboard("{Escape}");
  expect(notice()).toBeNull();
  expect(sheet()!.textContent).not.toContain("Discard this unsent draft?");
  expect(document.activeElement).toBe(inSheet("Send wish"));
});

test("G6 review: a sheet or notice the browser closes itself (a back gesture) leaves the app able to open it again", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: false });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true); // open, not only mounted: showModal runs in an effect
  (notice() as HTMLDialogElement).close();
  await expect.poll(() => notice()).toBeNull();
  expect(sheet()).not.toBeNull();
  sheet()!.close();
  await expect.poll(() => sheet()).toBeNull();
  await userEvent.click(wishButton());
  expect(field("wish-body").value).toBe("[WISH_TEXT]"); // the draft was kept, not stuck out of reach
});

test("G6 review: View the wishes keeps the draft and its submission id for the next try", async () => {
  await openForm({ "/api/guest/wish": [{ status: 429, body: { error: "rate_limited", retry_after: 600, shared: false } }, SENT] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true); // open, not only mounted: showModal runs in an effect
  await userEvent.click([...notice()!.querySelectorAll("button")].find((b) => b.textContent === "View the wishes")!);
  expect(sheet()).toBeNull();
  await userEvent.click(wishButton());
  expect(field("wish-name").value).toBe("[GUEST]");
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(2);
  expect(to("/api/guest/wish")[1].body.submission_id).toBe(to("/api/guest/wish")[0].body.submission_id);
});

test("G6 review: on a shared network the notice never says your wishes are waiting", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: true });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true); // open, not only mounted: showModal runs in an effect
  expect(notice()!.querySelector("#limit-description")?.textContent).toBe("This wish wasn’t sent. Come back after this pause to leave a little more kindness.");
  expect(notice()!.textContent).toContain("People on the same Wi-Fi may share this limit.");
});

test("G6 review: the come-back time rounds up to the minute, and says next day past midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 27, 10, 0, 30));
  await hitLimit({ error: "rate_limited", retry_after: 3599, shared: false });
  await expect.poll(() => notice()?.querySelector("#limit-return")?.textContent).toBe("Come back at 11:01.");
  root?.unmount();
  host.remove();
  vi.setSystemTime(new Date(2026, 10, 27, 23, 29, 30));
  await hitLimit({ error: "rate_limited", retry_after: 3600, shared: false });
  await expect.poll(() => notice()?.querySelector("#limit-return")?.textContent).toBe("Come back at 00:30 · next day.");
});

// T6.3 (Q190, `.design/page-full`, option 1): a refusal because the page's day is full (page: true) is told as such,
// true for someone who sent nothing; the Wi-Fi line keeps its own wording beside it; no numbers.
test("T6.3 page full: the page wording, never the guest's own wishes, no Wi-Fi line", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: false, page: true });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true);
  expect(notice()!.querySelector("h2")?.textContent).toBe("Today’s wish limit");
  expect(notice()!.querySelector("#limit-description")?.textContent).toBe("This page has reached a daily limit for wishes. Your wish wasn’t sent, but your draft is still here.");
  expect(notice()!.textContent).not.toContain("waiting for approval");
  expect(notice()!.textContent).not.toContain("Wi-Fi");
  expect(notice()!.querySelector("h2")!.textContent + notice()!.querySelector("#limit-description")!.textContent).not.toMatch(/\d/); // no limit numbers
  await userEvent.keyboard("{Escape}");
  expect(notice()).toBeNull();
  expect(document.activeElement).toBe(inSheet("Send wish"));
  expect(field("wish-body").value).toBe("[WISH_TEXT]");
});

test("T6.3 page full on a shared network: the page wording with its own Wi-Fi line", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: true, page: true });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true);
  expect(notice()!.querySelector("#limit-description")?.textContent).toBe("This page has reached a daily limit for wishes. Your wish wasn’t sent, but your draft is still here.");
  expect(notice()!.textContent).toContain("A shared Wi-Fi limit may also apply.");
  expect(notice()!.textContent).not.toContain("People on the same Wi-Fi may share this limit.");
});

test("T6.3 page full: offline while the notice is open shortens the text and says so once; reconnecting restores it", async () => {
  await hitLimit({ error: "rate_limited", retry_after: 600, shared: false, page: true });
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true);
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
  await expect.poll(() => notice()!.querySelector("#limit-description")?.textContent).toBe("This page has reached a daily limit for wishes. Your wish wasn’t sent.");
  expect(notice()!.textContent.split("You are offline. Reconnect to continue; your draft is still here.")).toHaveLength(2);
  // Announced: the form's own offline line sits behind the modal, so it is inert (review, T6.3).
  expect(notice()!.querySelector("[role=status]")?.textContent).toBe("You are offline. Reconnect to continue; your draft is still here.");
  expect(notice()!.textContent).toMatch(/Come back at \d{2}:\d{2}/);
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(() => notice()!.querySelector("#limit-description")?.textContent).toBe("This page has reached a daily limit for wishes. Your wish wasn’t sent, but your draft is still here.");
  expect(notice()!.textContent).not.toContain("You are offline.");
});

test("T6.3: a come-back time beyond tomorrow names its date", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 27, 23, 59, 30));
  await hitLimit({ error: "rate_limited", retry_after: 24 * 3600 + 600, shared: false, page: true });
  await expect.poll(() => notice()?.querySelector("#limit-return")?.textContent).toBe("Come back on 29 November at 00:10.");
});

test("T6.3: in Vietnamese a page-full notice beyond tomorrow names its date", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 27, 23, 59, 30));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(LimitNotice, { now: Date.now(), wait: 24 * 3600 + 600, shared: false, page: true, lang: "vi", t: (k, v) => say(k, "vi", v), onOk() {}, onView() {} }));
  await expect.poll(() => notice()?.querySelector("h2")?.textContent).toBe("Tạm nghỉ gửi lời chúc nhé");
  expect(notice()!.querySelector("#limit-return")?.textContent).toBe("Mời bạn trở lại ngày 29 tháng 11 lúc 00:10.");
});

test("G6 review: a 429 without a wait, a 403, or a 200 that is not 'sent' never shows the notice or G7", async () => {
  await openForm({ "/api/guest/wish": [{ status: 429 }, { status: 403 }, ok({})] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => sheet()!.textContent).toContain("Not sent. Your draft is still here.");
  expect(notice()).toBeNull();
  await userEvent.fill(field("wish-body"), "[WISH_TEXT_2]");
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(2);
  await expect.poll(() => sheet()!.textContent).toContain("Not sent. Your draft is still here.");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT_3]");
  await send();
  await expect.poll(() => sheet()!.textContent).toContain("We couldn’t confirm whether it was sent.");
  expect(sheet()!.querySelector("h2")?.textContent).toBe("Leave a wish");
});

test("G6 review: characters the server refuses are explained on the field and never sent; both fields are required", async () => {
  await openForm();
  expect(field("wish-name").getAttribute("aria-required")).toBe("true");
  expect(field("wish-body").getAttribute("aria-required")).toBe("true");
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH]\t[TEXT]");
  await send();
  expect(sheet()!.textContent).toContain("This has a character that can’t be sent, such as a tab or a hidden mark.");
  expect(document.activeElement).toBe(field("wish-body"));
  expect(to("/api/guest/wish")).toHaveLength(0);
  // A line break is fine in the wish; a bidi control is not, in either field.
  await userEvent.fill(field("wish-body"), "[WISH]\n[TEXT]");
  await userEvent.fill(field("wish-name"), "\u202e[GUEST]");
  await send();
  expect(document.activeElement).toBe(field("wish-name"));
  expect(to("/api/guest/wish")).toHaveLength(0);
});

test("G6 review: while sending the text is read-only, and a late answer never wipes a draft started after it", async () => {
  let release = () => {};
  await openForm();
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(new Response(JSON.stringify({ status: "sent" }))))));
  await send();
  expect(field("wish-body").readOnly).toBe(true);
  await userEvent.click(inSheet("Close"));
  await userEvent.click(inSheet("Discard"));
  await userEvent.click(wishButton());
  await userEvent.fill(field("wish-body"), "[NEW_DRAFT]");
  release();
  await new Promise((r) => setTimeout(r, 50));
  expect(field("wish-body").value).toBe("[NEW_DRAFT]");
});

test("G6 review: white space the server trims (a trailing tab) is not refused", async () => {
  await openForm({ "/api/guest/wish": [SENT] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]\t");
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(1);
});

test("G6 review: a limit answer that arrives on the discard question returns focus to the sheet, not the page", async () => {
  let release = () => {};
  await openForm();
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(new Response(JSON.stringify({ error: "rate_limited", retry_after: 600, shared: false }), { status: 429 })))));
  await send();
  await userEvent.click(inSheet("Close"));
  expect(sheet()!.textContent).toContain("Discard this unsent draft?");
  release();
  await expect.poll(() => (notice() as HTMLDialogElement | null)?.open).toBe(true); // open, not only mounted: showModal runs in an effect
  await userEvent.click([...notice()!.querySelectorAll("button")].find((b) => b.textContent === "I understand")!);
  expect(sheet()!.contains(document.activeElement)).toBe(true);
});

test("G6 review: the edges trimmed are the same set on both sides, so a trailing line separator is not refused", async () => {
  await openForm({ "/api/guest/wish": [SENT] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]\u2028");
  await send();
  await expect.poll(() => to("/api/guest/wish").length).toBe(1);
});

// T3.2c (privacy design §4.1, §3; tests 2, 4, 6): consent with each wish, and the notice stacked over G6.
const privacy = () => host.querySelector<HTMLDialogElement>("dialog[open][aria-labelledby='privacy-title']");
const noticeLink = () => sheet()!.querySelector<HTMLAnchorElement>("a[href='/privacy']")!;

test("G6 consent: unticked by default; Send says so after the field errors and focuses the box; the wish carries the notice version", async () => {
  await openForm();
  expect(consent().checked).toBe(false);
  const label = consent().closest("label")!;
  expect(label.textContent).toContain("I agree that my name and wish are stored and shown on this page after approval by [PARTNER_A] & [PARTNER_B].");
  expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(noticeLink().getBoundingClientRect().height).toBeGreaterThanOrEqual(44); // a near miss must not tick the box
  await userEvent.click(inSheet("Send wish"));
  expect(document.activeElement).toBe(field("wish-name")); // the field errors come first
  expect(sheet()!.textContent).toContain("Tick the box to send your wish.");
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await userEvent.click(inSheet("Send wish"));
  expect(document.activeElement).toBe(consent());
  expect(consent().getAttribute("aria-invalid")).toBe("true");
  expect(to("/api/guest/wish")).toHaveLength(0);
  await userEvent.click(label.querySelector("span")!); // the whole label ticks it
  expect(consent().checked).toBe(true);
  expect(sheet()!.textContent).not.toContain("Tick the box to send your wish.");
  await userEvent.click(inSheet("Send wish"));
  await expect.poll(() => to("/api/guest/wish").length).toBe(1);
  expect(to("/api/guest/wish")[0].body.consent).toBe(noticeNow().version);
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("Wish sent!");
  await userEvent.click(inSheet("Back to the wishes"));
  await userEvent.click(wishButton());
  expect(consent().checked).toBe(false); // each wish is its own consent
});

test("G6 consent: an updated notice (409) unticks the box, asks again, keeps the draft; Send waits for the newer notice, read without a reload; a fresh tick sends it", async () => {
  const shown = noticeNow().version;
  // The same text with a newer version and date: the adopted notice stays for later tests in this file (module state).
  const fresh = { version: shown + 1, updated: "[DATE_NEW]", notice: NOTICE };
  await openForm({ "/api/guest/wish": [{ status: 409, body: { error: "needs_consent" } }, SENT], "/api/privacy/notice": [ok(fresh)] });
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.fill(field("wish-body"), "[WISH_TEXT]");
  await send();
  await expect.poll(() => sheet()!.textContent).toContain("We've updated the privacy notice. Please tick again.");
  expect(consent().checked).toBe(false);
  await expect.poll(() => document.activeElement).toBe(consent()); // focus moves after the notice draws
  expect(field("wish-body").value).toBe("[WISH_TEXT]");
  expect(host.querySelector("#wish-gate-status")?.textContent).toBe("Load the current privacy notice before sending your wish.");
  await userEvent.click(consent());
  inSheet("Send wish").click();
  expect(inSheet("Send wish").getAttribute("aria-disabled")).toBe("true");
  expect(to("/api/guest/wish")).toHaveLength(1);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#wish-gate-reload")!);
  await expect.poll(() => host.querySelector("#wish-gate-status")?.textContent).toBe("The current privacy notice is available.");
  expect(consent().checked).toBe(false); // a fresh tick is needed
  expect(field("wish-body").value).toBe("[WISH_TEXT]");
  await userEvent.click(noticeLink());
  await expect.poll(() => privacy()?.textContent).toContain("Last updated [DATE_NEW]");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => privacy()).toBeNull();
  await send();
  await expect.poll(() => sheet()?.querySelector("h2")?.textContent).toBe("Wish sent!");
  expect(to("/api/guest/wish")[1].body.consent).toBe(shown + 1);
});

test("P1 from G6: the link opens the notice over the form without ticking; Back and Escape return with the draft and box kept", async () => {
  await openForm();
  await userEvent.fill(field("wish-name"), "[GUEST]");
  await userEvent.click(consent());
  await userEvent.click(noticeLink());
  await expect.poll(() => privacy()).not.toBeNull();
  expect(consent().checked).toBe(true); // the link inside the label does not toggle the box
  expect(privacy()!.querySelector("#privacy-title")?.textContent).toBe("Privacy & cookies");
  expect(privacy()!.textContent).toContain(`Last updated ${noticeNow().updated}`); // the notice this tab shows (another test may read a newer one)
  expect(privacy()!.textContent).not.toMatch(/PARTNER/); // never says whose page it is (§3.3)
  expect(privacy()!.querySelector("table caption")?.textContent).toBe("Cookies and browser storage");
  expect(privacy()!.querySelectorAll("tbody th[scope=row]").length).toBeGreaterThan(0);
  expect(privacy()!.textContent).toContain("vegenus_prefs");
  const toc = [...privacy()!.querySelectorAll<HTMLAnchorElement>("nav a")];
  expect(toc).toHaveLength(9);
  await userEvent.click(toc[5]);
  expect(document.activeElement?.textContent).toContain("How long");
  expect(location.hash).toBe(""); // the guest address keeps its own fragment
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => privacy()).toBeNull();
  expect(sheet()).not.toBeNull();
  expect(field("wish-name").value).toBe("[GUEST]");
  expect(consent().checked).toBe(true);
  expect(document.activeElement).toBe(noticeLink());
  await userEvent.click(noticeLink());
  await expect.poll(() => privacy()).not.toBeNull();
  expect([...privacy()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Close"]); // one way out (owner)
  await userEvent.click([...privacy()!.querySelectorAll("button")].find((b) => b.textContent === "Close")!);
  await expect.poll(() => privacy()).toBeNull();
  expect(sheet()).not.toBeNull();
  expect(consent().checked).toBe(true);
  expect(document.activeElement).toBe(noticeLink());
});
