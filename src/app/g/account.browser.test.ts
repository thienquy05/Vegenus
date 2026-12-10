import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { nav } from "./account";
import { GuestApp } from "./guest-app";

// T3.6b in-page account screens in a real browser (.design/member-signup, approved 2026-11-28, Q170): G20 entries in the
// menu and G8, the Account sheet, G25 sign in with its forgot step, G21 code, G22 create account and G23 check your email,
// each a sheet in the page theme. fetch answers each route from a queue and records the request; nav (reload, go) is
// watched instead of leaving the test page. Placeholder data only.
const SUMMARY: GuestSummary = {
  theme: "b_cosmic",
  default_lang: "en",
  sections: ["home", "guestbook"],
  names: ["[PARTNER_A]", "[PARTNER_B]"],
  timezone: "Asia/Ho_Chi_Minh",
  languages_ready: ["en", "vi"],
  copy: { "wishes.button": { en: "Leave a wish", vi: "Gửi lời chúc" } },
  home: null,
  account: null,
};
const MEMBER = { ...SUMMARY, account: { display_name: "[GUEST_1]", updates: false } };
const LONG = "[GUEST_NAME_THAT_IS_LONGER_THAN_24]"; // 35 characters

type Reply = { status: number; body?: unknown } | "network" | Promise<{ status: number; body?: unknown }>;
let sent: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
let routes: Record<string, Reply[]> = {};
function serve(more: Record<string, Reply[]> = {}) {
  sent = [];
  routes = { "/api/guest/media": [ok({ urls: {} })], "/api/guest/wishes": [ok({ entries: [] })], ...more };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : {} });
      const queue = routes[url] ?? [];
      const reply = await (queue.length > 1 ? queue.shift() : queue[0]);
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const ok = (body: unknown = {}): Reply => ({ status: 200, body });
const to = (url: string) => sent.filter((c) => c.url === url);
// An answer the test releases later (a late answer).
function hold() {
  let release!: (r: { status: number; body?: unknown }) => void;
  const reply = new Promise<{ status: number; body?: unknown }>((r) => (release = r));
  return { reply, release };
}

let root: Root | null = null;
let host: HTMLElement;
let reload: ReturnType<typeof vi.spyOn>;
let go: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  reload = vi.spyOn(nav, "reload").mockImplementation(() => {});
  go = vi.spyOn(nav, "go").mockImplementation(() => {});
});
function mount(props: Partial<Parameters<typeof GuestApp>[0]> = {}) {
  const saved = JSON.parse(localStorage.getItem("vegenus_prefs") ?? "{}");
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "b_cosmic", ...saved }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: "home", ...props }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-theme");
  delete (navigator as { onLine?: boolean }).onLine;
  history.replaceState(null, "", "/");
});
const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
const item = (label: string) => [...host.querySelectorAll<HTMLElement>("#guest-nav a, #guest-nav button")].find((a) => a.textContent?.includes(label))!;
const sheet = () => host.querySelector<HTMLDialogElement>("#auth-sheet");
const g8 = () => host.querySelector<HTMLDialogElement>("dialog[aria-labelledby=settings-title]")!;
const byId = <E extends HTMLElement = HTMLInputElement>(id: string) => document.querySelector<E>(`#${id}`)!;
const button = (label: string, within: ParentNode = sheet()!) => [...within.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
const status = () => sheet()!.querySelector("#auth-status")!;
const offline = () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
};
async function openFromMenu(label: string) {
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item(label));
  await expect.poll(() => sheet()?.open).toBe(true);
}
async function openSettings() {
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click(item("Settings"));
  await expect.poll(() => g8().open).toBe(true);
}
async function signInFields(email = "[EMAIL]@example.test", password = "[PASSWORD]") {
  await userEvent.fill(byId("auth-email"), email);
  await userEvent.fill(byId("auth-password"), password);
}
// Every call of these screens: same origin, the guest header, JSON, never cached (BRIEF "Server contract").
const guestCall = (c: { init: RequestInit }) => {
  expect(c.init.method).toBe("POST");
  expect(c.init.credentials).toBe("same-origin");
  expect(c.init.cache).toBe("no-store");
  expect(c.init.headers).toEqual({ "content-type": "application/json", "x-vegenus-guest": "1" });
};

// --- G20 entry points

test("G20: the menu shows Sign in before Settings, or Account once signed in; the labelled list keeps the order", async () => {
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  expect([...host.querySelectorAll("#guest-nav li")].map((li) => li.textContent)).toEqual(["Home", "Wishes", "Sign in", "Settings"]);
  await userEvent.keyboard("{Escape}");
  root!.unmount();
  host.remove();
  await page.viewport(320, 640);
  mount({ summary: MEMBER });
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await expect.poll(() => getComputedStyle(host.querySelector("#guest-nav li")!).position).not.toBe("fixed"); // the list
  expect([...host.querySelectorAll("#guest-nav li")].map((li) => li.textContent)).toEqual(["Home", "Wishes", "Account", "Settings"]);
  await page.viewport(414, 896);
});

test("G20: the right-hand fan has the entry too, in Vietnamese", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ corner: "right", lang: "vi" }));
  serve();
  mount();
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  expect(item("Đăng nhập")).toBeTruthy();
  expect(menu().dataset.corner).toBe("right");
});

test("G8: signed in, an Account group with the name cut at 24 characters, Account and Sign out; no updates row", async () => {
  serve();
  mount({ summary: { ...SUMMARY, account: { display_name: LONG, updates: false } } });
  await openSettings();
  const group = byId<HTMLElement>("g8-account-group");
  expect(group.querySelector("h3")?.textContent).toBe("Account");
  expect(byId<HTMLElement>("g8-account-name").textContent).toBe(`${[...LONG].slice(0, 24).join("")}…`);
  expect(button("Account", group)).toBeTruthy();
  expect(button("Sign out", group)).toBeTruthy();
  expect(group.textContent).not.toMatch(/updates/i);
  expect(group.compareDocumentPosition(byId("corner-left")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // after the corner group
  root!.unmount();
  host.remove();
  mount({ summary: { ...SUMMARY, account: { display_name: null, updates: false } } });
  await openSettings();
  expect(byId<HTMLElement>("g8-account-name").textContent).toBe("No name");
});

test("G8: signed out, Sign in and I have an invite code; each opens its sheet and Close returns to that G8 row", async () => {
  serve();
  mount();
  await openSettings();
  const group = byId<HTMLElement>("g8-account-group");
  expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Sign in", "I have an invite code", "Get updates by email"]);
  await userEvent.click(byId("g8-invite"));
  await expect.poll(() => sheet()?.open).toBe(true);
  expect(g8().open).toBe(false); // the sheet replaces Settings
  expect(sheet()!.querySelector("h2")?.textContent).toBe("Enter your invite code");
  expect(document.activeElement).toBe(byId("auth-code"));
  await userEvent.click(button("Close"));
  await expect.poll(() => g8().open).toBe(true);
  expect(document.activeElement).toBe(byId("g8-invite"));
  await userEvent.click(byId("g8-signin"));
  await expect.poll(() => sheet()?.open).toBe(true);
  expect(sheet()!.matches(":modal")).toBe(true); // modal: the page behind is inert and focus stays inside
  expect(getComputedStyle(document.documentElement).overflow).toBe("hidden"); // the page behind does not scroll
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => g8().open).toBe(true);
  expect(document.activeElement).toBe(byId("g8-signin"));
});

// --- Account sheet and sign out

test("Account from the menu: the name and Sign out; Close returns focus to the menu button", async () => {
  serve();
  mount({ summary: MEMBER });
  await openFromMenu("Account");
  expect(sheet()!.getAttribute("aria-labelledby")).toBe("auth-title");
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Account");
  expect(document.activeElement).toBe(byId("auth-title"));
  expect(byId<HTMLElement>("auth-name").textContent).toBe("[GUEST_1]");
  await userEvent.click(button("Close"));
  await expect.poll(() => sheet()).toBeNull();
  expect(document.activeElement).toBe(menu());
});

test("Account from G8 replaces Settings, and Close restores Settings with focus on its Account row", async () => {
  serve();
  mount({ summary: MEMBER });
  await openSettings();
  await userEvent.click(byId("g8-account"));
  await expect.poll(() => sheet()?.open).toBe(true);
  expect(g8().open).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => g8().open).toBe(true);
  expect(document.activeElement).toBe(byId("g8-account"));
});

test("Sign out posts to the logout route as a guest call, then re-reads access (reload); a failure keeps the sheet", async () => {
  serve({ "/api/account/logout": [{ status: 500 }, ok()] });
  mount({ summary: MEMBER });
  await openFromMenu("Account");
  await userEvent.click(button("Sign out"));
  await expect.poll(() => status().textContent).toBe("Something went wrong. Nothing was saved. Try again.");
  expect(reload).not.toHaveBeenCalled();
  await userEvent.click(button("Sign out"));
  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
  const [call] = to("/api/account/logout");
  guestCall(call);
  expect(call.body).toEqual({});
});

test("Sign out from G8 re-reads access too; offline it says so and posts nothing", async () => {
  serve({ "/api/account/logout": [ok()] });
  mount({ summary: MEMBER });
  await openSettings();
  offline();
  await userEvent.click(byId("g8-signout"));
  expect(byId<HTMLElement>("g8-account-group").textContent).toContain("You’re offline");
  expect(to("/api/account/logout")).toHaveLength(0);
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await userEvent.click(byId("g8-signout"));
  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem("vegenus_said")).toBe("out"); // review 2: the next page says "You’re signed out."
});

test("G8 Sign out sends once for two presses (review 10)", async () => {
  const late = hold();
  serve({ "/api/account/logout": [late.reply] });
  mount({ summary: MEMBER });
  await openSettings();
  await userEvent.click(byId("g8-signout"));
  byId<HTMLButtonElement>("g8-signout").click();
  expect(to("/api/account/logout")).toHaveLength(1);
  late.release({ status: 200, body: {} });
  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
});

test("A sign-in or a sign-out leaves a one-shot line that the next page says once in its status region (review 2)", async () => {
  serve({ "/api/account/login": [ok()], "/api/account/logout": [ok()] });
  mount();
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(button("Sign in"));
  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem("vegenus_said")).toBe("in");
  const again = (summary: GuestSummary, lang?: string) => {
    root!.unmount();
    host.remove();
    if (lang) localStorage.setItem("vegenus_prefs", JSON.stringify({ lang }));
    mount({ summary });
  };
  again(MEMBER); // the reloaded page, signed in
  const said = () => byId<HTMLElement>("guest-said");
  await expect.poll(() => said()?.textContent).toBe("You’re signed in.");
  expect(said().getAttribute("role")).toBe("status");
  expect(sessionStorage.getItem("vegenus_said")).toBeNull();
  again(MEMBER); // only once
  await expect.poll(() => host.querySelector("#guest-nav, #guest-menu")).toBeTruthy();
  expect(said()).toBeNull();
  await openFromMenu("Account");
  await userEvent.click(button("Sign out"));
  await expect.poll(() => reload).toHaveBeenCalledTimes(2);
  expect(sessionStorage.getItem("vegenus_said")).toBe("out");
  again(SUMMARY, "vi");
  await expect.poll(() => said()?.textContent).toBe("Bạn đã đăng xuất.");
});

test("A sign-in line waits for the first-visit theme prompt to close, so it is not lost behind the modal (re-review 3)", async () => {
  serve();
  sessionStorage.setItem("vegenus_said", "in");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: MEMBER, section: "home" })); // no saved prefs: the theme prompt opens
  const prompt = () => host.querySelector<HTMLDialogElement>("dialog[aria-labelledby=theme-title]");
  await expect.poll(() => prompt()?.open).toBe(true);
  const said = () => host.querySelector<HTMLElement>("#guest-said");
  expect(said()?.textContent ?? "").toBe("");
  await userEvent.click([...prompt()!.querySelectorAll("button")].find((b) => b.textContent === "Not now")!);
  await expect.poll(() => prompt()).toBeNull();
  await expect.poll(() => said()?.textContent).toBe("You’re signed in.");
});

test("G25 in a visit run from memory (cookies blocked, E30): the reason comes before the form, Sign in is held and nothing is sent (T3.7)", async () => {
  serve({ "/api/account/login": [ok()] });
  mount({ cred: "T".repeat(43), memoryOnly: true });
  await openFromMenu("Sign in");
  const blocked = byId<HTMLElement>("auth-blocked");
  expect(blocked.textContent).toBe("Signing in needs cookies, which this browser blocks. You can keep reading without signing in.");
  // Review: a screen-reader user hears why first: focus starts on the reason, and the held Sign in names it.
  await expect.poll(() => document.activeElement).toBe(blocked);
  expect(blocked.tabIndex).toBe(-1);
  expect((button("Sign in").getAttribute("aria-describedby") ?? "").split(" ")).toContain("auth-blocked");
  expect(blocked.compareDocumentPosition(byId("auth-email")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(button("Sign in").getAttribute("aria-disabled")).toBe("true");
  expect([byId("auth-email").readOnly, byId("auth-password").readOnly]).toEqual([true, true]);
  button("Sign in").click();
  expect(to("/api/account/login")).toHaveLength(0); // no session, no session_keep row nothing could use
  expect(reload).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  expect(sheet()?.open).toBe(true);
  // Forgot password and the invite code still work without a cookie.
  expect(button("Forgot password?").getAttribute("aria-disabled")).toBeNull();
});

test("Sign out offline in the Account sheet keeps the sheet and posts nothing", async () => {
  serve({ "/api/account/logout": [ok()] });
  mount({ summary: MEMBER });
  await openFromMenu("Account");
  offline();
  await expect.poll(() => status().textContent).toBe("You’re offline");
  expect(button("Sign out").getAttribute("aria-disabled")).toBe("true");
  button("Sign out").click();
  expect(to("/api/account/logout")).toHaveLength(0);
});

// --- G25 sign in

test("G25: focus on the email field, Keep me signed in unticked with its help, the password never autofocused", async () => {
  serve();
  mount();
  await openFromMenu("Sign in");
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Sign in");
  expect(document.activeElement).toBe(byId("auth-email"));
  expect(byId("auth-email").autocomplete).toBe("email");
  expect(byId("auth-password").autocomplete).toBe("current-password");
  expect(byId("auth-keep").checked).toBe(false);
  expect(byId("auth-keep").getAttribute("aria-describedby")).toBe("auth-keep-help");
  expect(byId<HTMLElement>("auth-keep-help").textContent).toBe("Stays signed in on this device for 30 days.");
  const keepAt = byId("auth-keep").compareDocumentPosition(byId("auth-password"));
  expect(keepAt & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // between the password and Sign in
  expect(byId("auth-keep").compareDocumentPosition(sheet()!.querySelector("[type=submit]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("G25: Show password is a real button with a pressed state", async () => {
  serve();
  mount();
  await openFromMenu("Sign in");
  const show = byId<HTMLButtonElement>("auth-password-show");
  expect(show.textContent).toBe("Show password");
  expect(show.getAttribute("aria-pressed")).toBe("false");
  expect(show.getAttribute("aria-controls")).toBe("auth-password");
  await userEvent.click(show);
  expect(show.getAttribute("aria-pressed")).toBe("true");
  expect(byId("auth-password").type).toBe("text");
  await userEvent.click(show);
  expect(byId("auth-password").type).toBe("password");
});

test("G25: an empty or invalid email is refused inline with focus; then the password; nothing is posted", async () => {
  serve();
  mount();
  await openFromMenu("Sign in");
  await userEvent.click(button("Sign in"));
  expect(byId<HTMLElement>("auth-email-error").textContent).toBe("Enter a valid email address.");
  expect(byId("auth-email").getAttribute("aria-invalid")).toBe("true");
  expect(byId("auth-email").getAttribute("aria-describedby")).toContain("auth-email-error");
  expect(document.activeElement).toBe(byId("auth-email"));
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Sign in"));
  expect(byId<HTMLElement>("auth-password-error").textContent).toBe("Enter your password.");
  expect(document.activeElement).toBe(byId("auth-password"));
  expect(to("/api/account/login")).toHaveLength(0);
});

test("G25: wrong details give one message in the sheet's live region; the typed values stay", async () => {
  serve({ "/api/account/login": [{ status: 400, body: { error: "wrong" } }] });
  mount();
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(button("Sign in"));
  await expect.poll(() => status().textContent).toBe("Email or password isn’t right.");
  expect(status().getAttribute("role")).toBe("status");
  expect(sheet()!.contains(status())).toBe(true);
  expect(byId("auth-email").value).toBe("[EMAIL]@example.test");
  expect(byId("auth-password").value).toBe("[PASSWORD]");
  expect(reload).not.toHaveBeenCalled();
});

test("G25: sending shows Sending…, read-only fields, one request for two presses; then the exact body and a reload", async () => {
  const late = hold();
  serve({ "/api/account/login": [late.reply] });
  mount();
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(byId("auth-keep"));
  await userEvent.click(button("Sign in"));
  await expect.poll(() => sheet()!.querySelector("[type=submit]")?.textContent).toBe("Sending…");
  expect(byId("auth-email").readOnly).toBe(true);
  expect(byId("auth-password").readOnly).toBe(true);
  (sheet()!.querySelector("[type=submit]") as HTMLButtonElement).click();
  expect(to("/api/account/login")).toHaveLength(1);
  late.release({ status: 200, body: {} });
  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
  const [call] = to("/api/account/login");
  guestCall(call);
  expect(call.body).toEqual({ email: "[EMAIL]@example.test", password: "[PASSWORD]", keep: true });
});

test("G25 on a Published page (/p/<name>) goes to the Member's page under /g after signing in", async () => {
  serve({ "/api/account/login": [ok()] });
  mount({ cred: { page: "our-page" } });
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(button("Sign in"));
  await expect.poll(() => go).toHaveBeenCalledWith("/g/home");
  expect(to("/api/account/login")[0].body.keep).toBe(false);
  expect(sessionStorage.getItem("vegenus_said")).toBe("in");
});

test("A sheet the browser closes on its own (a repeated Esc) while something is typed opens again and asks (review 11)", async () => {
  serve();
  mount();
  await openFromMenu("Sign in");
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.click(byId("auth-password")); // the field the guest was in
  sheet()!.close();
  const discard = () => host.querySelector<HTMLDialogElement>("#auth-discard");
  await expect.poll(() => discard()?.open).toBe(true);
  expect(sheet()?.open).toBe(true);
  await userEvent.click(button("Keep editing", discard()!));
  await expect.poll(() => discard()).toBeNull();
  expect(byId("auth-email").value).toBe("[EMAIL]@example.test");
  await expect.poll(() => document.activeElement).toBe(byId("auth-password")); // re-review 5
});

// WCAG relative luminance, for the held-button check.
const lum = (color: string) => {
  const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test.each(["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"])("A held primary button looks held in %s: no accent fill, a not-allowed cursor, its text still 4.5:1 (review 9)", async (theme) => {
  serve({ "/api/account/login": [{ status: 429, body: { error: "rate_limited" } }] });
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme }));
  mount();
  await openFromMenu("Sign in");
  expect(document.documentElement.dataset.theme).toBe(theme);
  const submit = () => sheet()!.querySelector<HTMLElement>("[type=submit]")!;
  const live = getComputedStyle(submit()).backgroundColor;
  await signInFields();
  await userEvent.click(submit());
  await expect.poll(() => submit().getAttribute("aria-disabled")).toBe("true");
  const css = getComputedStyle(submit());
  expect(css.backgroundColor).not.toBe(live);
  expect(css.cursor).toBe("not-allowed");
  expect(contrast(css.color, getComputedStyle(sheet()!).backgroundColor)).toBeGreaterThanOrEqual(4.5);
});

test("G25: too many tries disables the form without a count; offline keeps the fields and the ticked box", async () => {
  serve({ "/api/account/login": [{ status: 429, body: { error: "rate_limited" } }] });
  mount();
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(button("Sign in"));
  await expect.poll(() => status().textContent).toBe("Too many tries. Please try again later.");
  expect(button("Sign in").getAttribute("aria-disabled")).toBe("true");
  button("Sign in").click();
  expect(to("/api/account/login")).toHaveLength(1);
  root!.unmount();
  host.remove();
  serve({ "/api/account/login": [ok()] });
  mount();
  await openFromMenu("Sign in");
  await signInFields();
  await userEvent.click(byId("auth-keep"));
  offline();
  await expect.poll(() => status().textContent).toBe("You’re offline");
  expect(button("Sign in").getAttribute("aria-disabled")).toBe("true");
  button("Sign in").click();
  expect(to("/api/account/login")).toHaveLength(0);
  expect([byId("auth-email").value, byId("auth-password").value, byId("auth-keep").checked]).toEqual(["[EMAIL]@example.test", "[PASSWORD]", true]);
});

test("G25: no answer at all says something went wrong and nothing was saved; the password never reaches storage or the address", async () => {
  serve({ "/api/account/login": ["network"] });
  mount();
  await openFromMenu("Sign in");
  await signInFields("[EMAIL]@example.test", "[SECRET_PASSWORD]");
  await userEvent.click(button("Sign in"));
  await expect.poll(() => status().textContent).toBe("Something went wrong. Nothing was saved. Try again.");
  const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state);
  expect(stored).not.toContain("[SECRET_PASSWORD]");
});

test("Esc with typed text asks first: Keep editing returns to the field with the text; Discard clears and closes", async () => {
  serve();
  mount();
  await openFromMenu("Sign in");
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.keyboard("{Escape}");
  const discard = () => host.querySelector<HTMLDialogElement>("#auth-discard");
  await expect.poll(() => discard()?.open).toBe(true);
  expect(discard()!.textContent).toContain("Discard what you typed?");
  expect(document.activeElement).toBe(button("Keep editing", discard()!));
  await userEvent.click(button("Keep editing", discard()!));
  await expect.poll(() => discard()).toBeNull();
  expect(document.activeElement).toBe(byId("auth-email"));
  expect(byId("auth-email").value).toBe("[EMAIL]@example.test");
  await userEvent.click(button("Close"));
  await expect.poll(() => discard()?.open).toBe(true);
  await userEvent.click(button("Discard", discard()!));
  await expect.poll(() => sheet()).toBeNull();
  expect(document.activeElement).toBe(menu());
  await userEvent.click(menu());
  await userEvent.click(item("Sign in"));
  await expect.poll(() => sheet()?.open).toBe(true);
  expect(byId("auth-email").value).toBe("");
  await userEvent.keyboard("{Escape}"); // nothing typed: closes at once
  await expect.poll(() => sheet()).toBeNull();
});

// --- Forgot password inside G25

test("Forgot: the email step inside the sheet; Back returns to G25 with its draft and focus on Forgot password?", async () => {
  serve({ "/api/account/reset": [ok()] });
  mount();
  await openFromMenu("Sign in");
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Forgot password?"));
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Forgot password?");
  expect(document.activeElement).toBe(byId("auth-forgot-email"));
  await userEvent.click(button("Back"));
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Sign in");
  expect(document.activeElement).toBe(button("Forgot password?"));
  expect(byId("auth-email").value).toBe("[EMAIL]@example.test");
});

test("Forgot: email and language; the same answer for every address; limit, mail unavailable, server error and offline", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({
    "/api/account/reset": [ok(), { status: 429, body: { error: "rate_limited" } }],
  });
  mount();
  await openFromMenu("Đăng nhập");
  await userEvent.click(button("Quên mật khẩu?"));
  await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Gửi liên kết"));
  await expect.poll(() => status().textContent).toBe("Nếu địa chỉ này có tài khoản, chúng tôi đã gửi liên kết.");
  const [call] = to("/api/account/reset");
  guestCall(call);
  expect(call.body).toEqual({ email: "[EMAIL]@example.test", lang: "vi" });
  await userEvent.click(button("Gửi liên kết"));
  await expect.poll(() => status().textContent).toBe("Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.");
  for (const [reply, message] of [
    [{ status: 503, body: { error: "email_unavailable" } }, "Email chưa khả dụng nên chưa thể gửi liên kết đặt lại mật khẩu."],
    [{ status: 500 }, "Đã xảy ra lỗi. Chưa lưu gì cả. Hãy thử lại."],
  ] as const) {
    root!.unmount();
    host.remove();
    serve({ "/api/account/reset": [reply] });
    mount();
    await openFromMenu("Đăng nhập");
    await userEvent.click(button("Quên mật khẩu?"));
    await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
    await userEvent.click(button("Gửi liên kết"));
    await expect.poll(() => status().textContent).toBe(message);
  }
  offline();
  await expect.poll(() => status().textContent).toBe("Bạn đang ngoại tuyến");
  expect(byId("auth-forgot-email").value).toBe("[EMAIL]@example.test");
  expect(button("Gửi liên kết").getAttribute("aria-disabled")).toBe("true");
});

test("Forgot: a late answer after Back changes nothing on G25", async () => {
  const late = hold();
  serve({ "/api/account/reset": [late.reply] });
  mount();
  await openFromMenu("Sign in");
  await userEvent.click(button("Forgot password?"));
  await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Send a link"));
  await userEvent.click(button("Back"));
  late.release({ status: 503, body: { error: "email_unavailable" } });
  await new Promise((r) => setTimeout(r, 50));
  expect(status().textContent).toBe("");
  expect(button("Sign in").getAttribute("aria-disabled")).toBeNull();
});

// --- G21, G22, G23

async function toCode(more: Record<string, Reply[]> = {}) {
  serve(more);
  mount();
  await openFromMenu("Sign in");
  await userEvent.click(button("I have an invite code"));
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Enter your invite code");
  expect(document.activeElement).toBe(byId("auth-code"));
}

test("G21: the code field and its help; one message for any unusable code, with focus; Back returns to G25", async () => {
  await toCode({ "/api/join/code": [{ status: 400, body: { error: "code_invalid" } }] });
  const code = byId("auth-code");
  expect([code.autocomplete, code.getAttribute("autocapitalize"), code.spellcheck]).toEqual(["off", "characters", false]);
  expect(byId<HTMLElement>("auth-code-help").textContent).toBe("Each code works once. Ask the couple if you need one.");
  await userEvent.fill(code, "[CODE]");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-code-error")?.textContent).toBe("That code can’t be used. Check it, or ask the couple for a new one.");
  expect(document.activeElement).toBe(code);
  const [call] = to("/api/join/code");
  guestCall(call);
  expect(call.body).toEqual({ code: "[CODE]" });
  await userEvent.click(button("Back"));
  expect(document.activeElement).toBe(button("I have an invite code"));
});

test("G21: too many tries disables it without a count", async () => {
  await toCode({ "/api/join/code": [{ status: 429, body: { error: "rate_limited" } }] });
  await userEvent.fill(byId("auth-code"), "[CODE]");
  await userEvent.click(button("Continue"));
  await expect.poll(() => status().textContent).toBe("Too many tries. Please try again later.");
  expect(button("Continue").getAttribute("aria-disabled")).toBe("true");
});

test("G21 to G22 while email is not available: the code checks, then the paused state with the form disabled", async () => {
  await toCode({ "/api/join/code": [ok({ ok: true, email_ready: false })] });
  await userEvent.fill(byId("auth-code"), "[CODE]");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Create your account");
  expect(status().textContent).toBe("Email isn’t available yet, so sign-up and updates are paused.");
  expect(button("Continue").getAttribute("aria-disabled")).toBe("true");
});

async function toCreate(more: Record<string, Reply[]> = {}) {
  await toCode({ "/api/join/code": [ok({ ok: true, email_ready: true })], ...more });
  await userEvent.fill(byId("auth-code"), "[CODE]");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Create your account");
  expect(document.activeElement).toBe(byId("auth-reg-email"));
}
const UNTIL = "2026-11-28T10:30:00Z"; // 17:30 in the page's zone (UTC+7)

test("G22: code, email, optional name and language; an invalid field answer is shown on that field with focus", async () => {
  await toCreate({ "/api/join/register": [{ status: 400, body: { error: "invalid", field: "email" } }, ok({ expires_at: UNTIL })] });
  expect(byId("auth-reg-email").autocomplete).toBe("email");
  expect(byId<HTMLElement>("auth-reg-name-label").textContent).toBe("Display name (optional)");
  await userEvent.fill(byId("auth-reg-email"), "nope");
  await userEvent.click(button("Continue"));
  expect(byId<HTMLElement>("auth-reg-email-error").textContent).toBe("Enter a valid email address.");
  expect(to("/api/join/register")).toHaveLength(0);
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-reg-email-error")?.textContent).toBe("Enter a valid email address.");
  expect(document.activeElement).toBe(byId("auth-reg-email"));
  await userEvent.fill(byId("auth-reg-name"), "  [GUEST_1]  ");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  const [first, second] = to("/api/join/register");
  guestCall(first);
  expect(first.body).toEqual({ code: "[CODE]", email: "[EMAIL]@example.test", display_name: null, lang: "en" });
  expect(second.body).toEqual({ code: "[CODE]", email: "[EMAIL]@example.test", display_name: "[GUEST_1]", lang: "en" });
});

test("G22: a code refused now (reserved for another address, expired) goes back to G21 with the one code message", async () => {
  await toCreate({ "/api/join/register": [{ status: 400, body: { error: "code_invalid" } }] });
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Enter your invite code");
  expect(byId<HTMLElement>("auth-code-error").textContent).toBe("That code can’t be used. Check it, or ask the couple for a new one.");
  expect(document.activeElement).toBe(byId("auth-code"));
});

test("G22: email not available, too many tries and a server error each say so; the typed values stay", async () => {
  for (const [reply, message] of [
    [{ status: 503, body: { error: "email_unavailable" } }, "Email isn’t available yet, so sign-up and updates are paused."],
    [{ status: 429, body: { error: "rate_limited" } }, "Too many tries. Please try again later."],
    [{ status: 502 }, "Something went wrong. Nothing was saved. Try again."],
  ] as const) {
    await toCreate({ "/api/join/register": [reply] });
    await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
    await userEvent.click(button("Continue"));
    await expect.poll(() => status().textContent).toBe(message);
    expect(byId("auth-reg-email").value).toBe("[EMAIL]@example.test");
    root!.unmount();
    host.remove();
  }
});

test("G23: the address and the original time in the page's zone; a plain cooldown; Send again repeats the request", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL }), ok({ expires_at: "2026-11-28T10:59:00Z" })] });
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  expect(document.activeElement).toBe(byId("auth-title"));
  expect(byId<HTMLElement>("auth-sent").textContent).toBe("We sent a link to [EMAIL]@example.test. It works until 17:30.");
  expect(byId<HTMLElement>("auth-change").textContent).toBe("You can change the address after 17:30.");
  expect(button("Use a different email")).toBeUndefined(); // only after the original time
  expect(button("Send again").getAttribute("aria-disabled")).toBe("true");
  expect(byId<HTMLElement>("auth-hint").textContent).toBe("Please wait before sending again.");
  expect(byId<HTMLElement>("auth-hint").textContent).not.toMatch(/\d/); // no seconds, no countdown
  button("Send again").click();
  expect(to("/api/join/register")).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(60_000);
  await expect.poll(() => button("Send again").getAttribute("aria-disabled")).toBeNull();
  await userEvent.click(button("Send again"));
  await expect.poll(() => to("/api/join/register")).toHaveLength(2);
  expect(to("/api/join/register")[1].body).toEqual(to("/api/join/register")[0].body);
  // A resend never extends the time; the cooldown starts again.
  await expect.poll(() => button("Send again").getAttribute("aria-disabled")).toBe("true");
  expect(byId<HTMLElement>("auth-sent").textContent).toContain("17:30");
});

test("G23: after three sends again the local limit; at the original time Start again and Use a different email take over", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL })] });
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(60_000);
    await userEvent.click(button("Send again"));
    await expect.poll(() => to("/api/join/register")).toHaveLength(i + 2);
  }
  await vi.advanceTimersByTimeAsync(60_000);
  expect(button("Send again").getAttribute("aria-disabled")).toBe("true");
  expect(byId<HTMLElement>("auth-hint").textContent).toBe("You’ve reached the resend attempt limit on this screen.");
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  await expect.poll(() => button("Send again")).toBeUndefined();
  expect(byId("auth-change")).toBeNull();
  // Review 7: the different-email path only while the invite still works, checked with the code route.
  await expect.poll(() => button("Use a different email")).toBeTruthy();
  expect(to("/api/join/code").map((c) => c.body)).toEqual([{ code: "[CODE]" }, { code: "[CODE]" }]);
  await userEvent.click(button("Use a different email"));
  expect(byId<HTMLElement>("auth-title").textContent).toBe("Create your account");
  expect(byId("auth-reg-email").value).toBe("");
  expect(document.activeElement).toBe(byId("auth-reg-email"));
});

test("G23 at the original time with an invite that no longer works: only Start again with your code (review 7)", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL })] });
  routes["/api/join/code"] = [{ status: 400, body: { error: "code_invalid" } }];
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  await expect.poll(() => button("Start again with your code")).toBeTruthy();
  await expect.poll(() => to("/api/join/code")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(button("Use a different email")).toBeUndefined();
});

test("G23 at the original time: a failed invite check (too many tries) runs again once the device is back online (re-review 7)", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL })] });
  routes["/api/join/code"] = [{ status: 429, body: { error: "rate_limited" } }];
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  await expect.poll(() => to("/api/join/code")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(button("Use a different email")).toBeUndefined();
  routes["/api/join/code"] = [ok({ ok: true, email_ready: true })];
  offline();
  await expect.poll(() => status().textContent).toBe("You’re offline");
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(() => to("/api/join/code")).toHaveLength(3);
  await expect.poll(() => button("Use a different email")).toBeTruthy();
});

test("G23 at the original time: an older failed invite check that answers after a newer clear one changes nothing (T3.6b final check)", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL })] });
  const first = hold();
  routes["/api/join/code"] = [first.reply, ok({ ok: true, email_ready: true })];
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  await expect.poll(() => to("/api/join/code")).toHaveLength(2); // the expiry check, still on its way
  offline();
  await expect.poll(() => status().textContent).toBe("You’re offline");
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
  await expect.poll(() => to("/api/join/code")).toHaveLength(3);
  await expect.poll(() => button("Use a different email")).toBeTruthy();
  first.release({ status: 503, body: { error: "unavailable" } });
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
  expect(button("Use a different email")).toBeTruthy();
});

test("G23: Start again with your code returns to G21; a code refused on resend does too", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-28T10:00:00Z") });
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL }), { status: 400, body: { error: "code_invalid" } }] });
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  await vi.advanceTimersByTimeAsync(60_000);
  await userEvent.click(button("Send again"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Enter your invite code");
  expect(byId<HTMLElement>("auth-code-error").textContent).toBe("That code can’t be used. Check it, or ask the couple for a new one.");
});

test("G21-G23: the code and the address never reach storage, the address bar or history", async () => {
  await toCreate({ "/api/join/register": [ok({ expires_at: UNTIL })] });
  await userEvent.fill(byId("auth-reg-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Continue"));
  await expect.poll(() => byId<HTMLElement>("auth-title").textContent).toBe("Check your email");
  const kept = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state);
  expect(kept).not.toContain("[CODE]");
  expect(kept).not.toContain("[EMAIL]");
});

// --- G6 for a Member

test("G6: a signed-in Member's display name is filled in, closing untouched asks nothing, and consent is still asked", async () => {
  serve({ "/api/guest/wish": [ok({ status: "sent" })] });
  mount({ summary: MEMBER, section: "guestbook" });
  const leave = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!;
  await expect.poll(() => leave()).toBeTruthy();
  await userEvent.click(leave());
  const wish = () => host.querySelector<HTMLDialogElement>("dialog[open]")!;
  expect(byId("wish-name").value).toBe("[GUEST_1]");
  expect(byId("wish-consent").checked).toBe(false);
  const box = byId("wish-consent").getBoundingClientRect(); // re-review 9: the field rule must not stretch the checkbox
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([24, 24]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => host.querySelector("dialog[open]")).toBeNull(); // no discard question for the filled-in name
  await userEvent.click(leave());
  await userEvent.fill(byId("wish-body"), "[WISH_TEXT]");
  await userEvent.click([...wish().querySelectorAll("button")].find((b) => b.textContent === "Send wish")!);
  expect(wish().textContent).toContain("Tick the box to send your wish.");
  await userEvent.click(byId("wish-consent"));
  await userEvent.click([...wish().querySelectorAll("button")].find((b) => b.textContent === "Send wish")!);
  await expect.poll(() => to("/api/guest/wish")).toHaveLength(1);
  expect(to("/api/guest/wish")[0].body).toMatchObject({ display_name: "[GUEST_1]", body: "[WISH_TEXT]" });
});
