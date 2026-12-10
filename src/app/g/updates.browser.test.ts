import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { NOTICE, PRIVACY } from "@/lib/privacy";
import { noticeNow } from "../privacy/notice";
import { nav, visitDismissed } from "./account";
import { GuestApp } from "./guest-app";

// T3.7 email updates in a real browser (.design/subscribers, approved 2026-11-29; CHECKS "Approved-board deltas" and
// "Carried to build"): G26 in the G7 receipt above the after-wish sign-in card, G26 as a sheet from the G8 row, the
// Member's Email me updates in the Account sheet and the versioned notice read. fetch answers each route from a queue
// and records the request. Placeholder data only.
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
const EMAIL = "[EMAIL]@example.test";
const SENT = { status: 200, body: { status: "sent" } };

type R = { status: number; body?: unknown };
type Reply = R | "network" | Promise<R>;
let sent: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
let routes: Record<string, Reply[]> = {};
function serve(more: Record<string, Reply[]> = {}) {
  sent = [];
  routes = { "/api/guest/media": [ok({ urls: {} })], "/api/guest/wishes": [ok({ entries: [] })], "/api/guest/wish": [SENT], ...more };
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
function hold() {
  let release!: (r: R | "network") => void;
  const reply = new Promise<R>((resolve, reject) => (release = (r) => (r === "network" ? reject(new TypeError("network")) : resolve(r))));
  return { reply, release };
}

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.spyOn(nav, "reload").mockImplementation(() => {});
  vi.spyOn(nav, "go").mockImplementation(() => {});
});
function mount(props: Partial<Parameters<typeof GuestApp>[0]> = {}) {
  const saved = JSON.parse(localStorage.getItem("vegenus_prefs") ?? "{}");
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "b_cosmic", ...saved }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: SUMMARY, section: "guestbook", ...props }));
}
afterEach(async () => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  visitDismissed.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.fontSize = "";
  delete (navigator as { onLine?: boolean }).onLine;
  history.replaceState(null, "", "/");
  await page.viewport(414, 896);
});
const byId = <E extends HTMLElement = HTMLInputElement>(id: string) => document.querySelector<E>(`#${id}`)!;
const has = (id: string) => !!document.querySelector(`#${id}`);
const text = (id: string) => document.querySelector(`#${id}`)?.textContent ?? "";
const top = () => [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1)!;
const button = (label: string, within: ParentNode = top()) => [...within.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
const held = (el: Element) => el.getAttribute("aria-disabled") === "true";
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => text(d)).join(" ");
const offline = () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
};
const online = () => {
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
};
// Every call of these screens: same origin, the guest header, JSON, never cached (BRIEF "Server contract").
const guestCall = (c: { init: RequestInit }) => {
  expect([c.init.method, c.init.credentials, c.init.cache]).toEqual(["POST", "same-origin", "no-store"]);
  expect(c.init.headers).toEqual({ "content-type": "application/json", "x-vegenus-guest": "1" });
};

// Leave a wish and land on G7.
async function receipt(props: Partial<Parameters<typeof GuestApp>[0]> = {}) {
  mount(props);
  const leave = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!;
  await expect.poll(() => leave()).toBeTruthy();
  await userEvent.click(leave());
  await userEvent.fill(byId("wish-name"), "[GUEST]");
  await userEvent.fill(byId("wish-body"), "[WISH_TEXT]");
  await userEvent.click(byId("wish-consent"));
  await userEvent.click(button("Send wish"));
  await expect.poll(() => top().textContent).toContain("Back to wishes");
}
async function fill(email = EMAIL) {
  await userEvent.fill(byId("updates-email"), email);
  if (!byId("updates-consent").checked) await userEvent.click(byId("updates-consent"));
}
const send = async () => byId("updates-send").click(); // a DOM click: Playwright refuses to press a held (aria-disabled) button

// --- G26 in the G7 receipt

test("G7: G26 first with its question, then the sign-in card; each Not now names what it declines; a Member sees neither", async () => {
  serve();
  await receipt();
  const cards = [...top().querySelectorAll("section")].map((x) => x.id);
  expect(cards).toEqual(["updates-card", "receipt-account"]);
  expect(text("updates-question")).toBe("Want to hear when we add new memories?");
  expect(byId<HTMLLabelElement>("updates-email-label").textContent).toBe("Email");
  expect(byId("updates-consent").closest("label")!.textContent).toBe("Send me an email when new memories are added. I can unsubscribe at any time.");
  expect(byId("updates-consent").checked).toBe(false);
  expect(byId<HTMLAnchorElement>("updates-notice").closest("p")!.textContent).toBe("See the privacy notice.");
  expect(byId("updates-send").textContent).toBe("Send me a confirmation");
  expect([byId("updates-dismiss").textContent, byId("updates-dismiss").getAttribute("aria-label")]).toEqual(["Not now", "Not now, no email updates"]);
  expect(text("receipt-account-title")).toBe("Account");
  expect([...byId("receipt-account").querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Sign in", "I have an invite code", "Not now, no sign-in"]);
  const targets = [...top().querySelectorAll("button, input[type=email]"), byId("updates-consent").closest("label")!, byId("updates-notice")];
  for (const el of targets) expect(el.getBoundingClientRect().height, el.id || el.textContent!).toBeGreaterThanOrEqual(44);
  expect(byId("updates-status").getAttribute("role")).toBe("status"); // mounted before any write
  root!.unmount();
  host.remove();
  await receipt({ summary: MEMBER });
  expect(has("updates-card")).toBe(false);
  expect(has("receipt-account")).toBe(false);
});

test("G7: each Not now is remembered on this device on its own; focus moves to the other card, then to Back to wishes", async () => {
  serve();
  await receipt();
  await userEvent.click(byId("updates-dismiss"));
  await expect.poll(() => has("updates-card")).toBe(false);
  expect(document.activeElement).toBe(byId("receipt-signin"));
  expect(localStorage.getItem("vegenus_updates_dismissed")).toBe("1");
  expect(localStorage.getItem("vegenus_invite_dismissed")).toBeNull();
  await userEvent.click(byId("receipt-dismiss"));
  await expect.poll(() => has("receipt-account")).toBe(false);
  expect(document.activeElement?.textContent).toBe("Back to wishes");
  expect(localStorage.getItem("vegenus_invite_dismissed")).toBe("1");
  root!.unmount();
  host.remove();
  visitDismissed.clear();
  localStorage.removeItem("vegenus_updates_dismissed");
  await receipt(); // a later visit on this device: only the sign-in card stays dismissed
  expect(has("updates-card")).toBe(true);
  expect(has("receipt-account")).toBe(false);
  await userEvent.click(byId("updates-dismiss"));
  await expect.poll(() => document.activeElement?.textContent).toBe("Back to wishes");
});

test("G7: with storage blocked a Not now lasts for this visit only; the email draft is never stored", async () => {
  serve();
  await receipt();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  await userEvent.fill(byId("updates-email"), EMAIL);
  await userEvent.click(byId("receipt-dismiss"));
  await expect.poll(() => has("receipt-account")).toBe(false);
  expect(document.activeElement).toBe(byId("updates-email"));
  expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href).not.toContain("[EMAIL]");
  await userEvent.click(button("Back to wishes"));
  await expect.poll(() => document.querySelector("dialog[open]")).toBeNull();
  await userEvent.click([...host.querySelectorAll("button")].find((b) => b.textContent === "Leave a wish")!);
  await userEvent.fill(byId("wish-name"), "[GUEST]");
  await userEvent.fill(byId("wish-body"), "[WISH_TEXT]");
  await userEvent.click(byId("wish-consent"));
  await userEvent.click(button("Send wish"));
  await expect.poll(() => has("updates-card")).toBe(true);
  expect(has("receipt-account")).toBe(false); // still dismissed for this visit
});

test("G26 posts the address, consent, the shown notice version, language and source wish as a guest call; 200 is one pending line without the address", async () => {
  serve({ "/api/subscribe": [ok()] });
  await receipt({ cred: { page: "[PAGE_NAME]" } });
  await fill(`  ${EMAIL} `);
  await send();
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
  const [call] = to("/api/subscribe");
  guestCall(call);
  expect(call.body).toEqual({ email: EMAIL, consent: true, consent_version: noticeNow().version, lang: "en", source: "wish", page: "[PAGE_NAME]" });
  expect(document.activeElement).toBe(byId("updates-status"));
  expect(has("updates-email")).toBe(false);
  expect(top().textContent).not.toContain("[EMAIL]");
  expect(has("receipt-account")).toBe(true);
});

test("G26: an invalid address, then an unticked box, are refused on their field with focus; the server's invalid answer too", async () => {
  serve({ "/api/subscribe": [{ status: 400, body: { error: "invalid", field: "email" } }] });
  await receipt();
  await send();
  expect(document.activeElement).toBe(byId("updates-email"));
  expect(byId("updates-email").getAttribute("aria-invalid")).toBe("true");
  expect(described("updates-email")).toBe("Enter a valid email address.");
  await userEvent.fill(byId("updates-email"), EMAIL);
  await send();
  expect(document.activeElement).toBe(byId("updates-consent"));
  expect(described("updates-consent")).toBe("Tick the box to get updates.");
  expect(to("/api/subscribe")).toHaveLength(0);
  await userEvent.click(byId("updates-consent"));
  await send();
  await expect.poll(() => document.activeElement).toBe(byId("updates-email"));
  expect(described("updates-email")).toBe("Enter a valid email address.");
  expect(byId("updates-email").value).toBe(EMAIL);
});

test("G26 sending: Sending… in the button and the region, focus kept, one request for two presses, the sign-in card, both Not now and Back held", async () => {
  const late = hold();
  serve({ "/api/subscribe": [late.reply] });
  await receipt();
  await fill();
  await userEvent.click(byId("updates-send")); // a real press: focus is on Send
  await expect.poll(() => byId("updates-send").textContent).toBe("Sending…");
  expect(text("updates-status")).toBe("Sending…");
  expect(document.activeElement).toBe(byId("updates-send"));
  expect(byId("updates-email").readOnly).toBe(true);
  for (const id of ["updates-send", "updates-dismiss", "receipt-signin", "receipt-invite", "receipt-dismiss"]) expect(held(byId(id)), id).toBe(true);
  byId("updates-send").click();
  byId("receipt-dismiss").click();
  byId("receipt-signin").click();
  button("Back to wishes").click();
  await userEvent.keyboard("{Escape}");
  expect(to("/api/subscribe")).toHaveLength(1);
  expect(has("receipt-account")).toBe(true);
  expect(document.querySelector("#auth-sheet")).toBeNull();
  expect(top().textContent).toContain("Back to wishes");
  late.release({ status: 200, body: {} });
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
  expect(held(byId("receipt-signin"))).toBe(false);
});

test("G26: too many tries holds Send with the line and no timer; email unavailable disables the form and says why; a server error keeps the draft for a retry", async () => {
  serve({ "/api/subscribe": [{ status: 429, body: { error: "rate_limited" } }] });
  await receipt();
  await fill();
  await send();
  await expect.poll(() => text("updates-status")).toBe("Too many tries. Please try again later.");
  expect(text("updates-status")).not.toMatch(/\d/);
  expect(held(byId("updates-send"))).toBe(true);
  await send();
  expect(to("/api/subscribe")).toHaveLength(1);
  routes["/api/subscribe"] = [{ status: 503, body: { error: "email_unavailable" } }];
  root!.unmount();
  host.remove();
  await receipt();
  await fill();
  await send();
  await expect.poll(() => text("updates-status")).toBe("Email isn’t available yet, so sign-up and updates are paused.");
  expect(byId("updates-email").disabled).toBe(true);
  expect(byId("updates-consent").disabled).toBe(true);
  expect(held(byId("updates-send"))).toBe(true);
  routes["/api/subscribe"] = [{ status: 500, body: null }, ok()];
  root!.unmount();
  host.remove();
  await receipt();
  await fill();
  await send();
  await expect.poll(() => text("updates-status")).toBe("Something went wrong. Nothing was saved. Try again.");
  expect([byId("updates-email").value, byId("updates-consent").checked, held(byId("updates-send"))]).toEqual([EMAIL, true, false]);
  await send();
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
});

test("G26 offline, reconnecting after the offline reply: the draft stays, back online is said, and only an explicit retry posts", async () => {
  const late = hold();
  serve({ "/api/subscribe": [late.reply, ok()] });
  await receipt();
  await fill();
  await send();
  offline();
  late.release("network");
  await expect.poll(() => text("updates-status")).toBe("You’re offline");
  expect(held(byId("updates-send"))).toBe(true);
  await send();
  online();
  await expect.poll(() => text("updates-status")).toBe("You’re back online. You can try again.");
  expect(document.activeElement).toBe(byId("updates-send"));
  expect([byId("updates-email").value, byId("updates-consent").checked, held(byId("updates-send"))]).toEqual([EMAIL, true, false]);
  await new Promise((r) => setTimeout(r, 50));
  expect(to("/api/subscribe")).toHaveLength(1); // nothing resent by itself
  await send();
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
  expect(to("/api/subscribe")).toHaveLength(2);
});

test("G26 offline, reconnecting before the offline reply arrives: the same back-online line and an explicit retry", async () => {
  const late = hold();
  serve({ "/api/subscribe": [late.reply, ok()] });
  await receipt();
  await fill();
  await send();
  offline();
  online();
  late.release("network");
  await expect.poll(() => text("updates-status")).toBe("You’re back online. You can try again.");
  expect([byId("updates-email").value, byId("updates-consent").checked, held(byId("updates-send"))]).toEqual([EMAIL, true, false]);
  await new Promise((r) => setTimeout(r, 50));
  expect(to("/api/subscribe")).toHaveLength(1);
  await send();
  await expect.poll(() => to("/api/subscribe")).toHaveLength(2);
});

test("G26 needs consent: the box clears, the address stays, the G6 line on the focused box; Send waits for the newer notice, which P1 then shows; a fresh tick posts it", async () => {
  const shown = noticeNow().version;
  const fresh = { version: shown + 1, updated: "[DATE_NEW]", notice: { ...NOTICE, sections: [{ heading: ["[NEW_HEADING]", "[NEW_HEADING_VI]"], table: false, blocks: [["[NEW_TEXT]", "[NEW_TEXT_VI]"]] }, ...NOTICE.sections] } };
  serve({ "/api/subscribe": [{ status: 400, body: { error: "needs_consent" } }, ok()], "/api/privacy/notice": [ok({ version: shown, updated: PRIVACY.updated, notice: NOTICE }), ok(fresh)] });
  await receipt();
  await fill();
  await send();
  await expect.poll(() => described("updates-consent")).toBe("We've updated the privacy notice. Please tick again.");
  expect(document.activeElement).toBe(byId("updates-consent"));
  expect(byId("updates-consent").checked).toBe(false);
  expect(byId("updates-email").value).toBe(EMAIL);
  expect(described("updates-consent")).toBe("We've updated the privacy notice. Please tick again.");
  expect(text("updates-gate-status")).toBe("Load the current privacy notice before agreeing to email updates.");
  await userEvent.click(byId("updates-consent"));
  await send();
  expect(held(byId("updates-send"))).toBe(true);
  expect(to("/api/subscribe")).toHaveLength(1);
  // The server still answers the same version: the gate stays shut.
  await userEvent.click(byId("updates-gate-reload"));
  await expect.poll(() => to("/api/privacy/notice")).toHaveLength(1);
  guestCall(to("/api/privacy/notice")[0]);
  await new Promise((r) => setTimeout(r, 50));
  expect(text("updates-gate-status")).toBe("Load the current privacy notice before agreeing to email updates.");
  expect(document.activeElement).toBe(byId("updates-gate-reload"));
  await userEvent.click(byId("updates-gate-reload"));
  await expect.poll(() => text("updates-gate-status")).toBe("The current privacy notice is available.");
  expect(document.activeElement).toBe(byId("updates-notice"));
  expect(byId("updates-consent").checked).toBe(false); // a fresh tick is needed
  expect(held(byId("updates-send"))).toBe(false);
  // P1 shows the refreshed date and content; Esc returns to the link.
  await userEvent.click(byId("updates-notice"));
  await expect.poll(() => top().getAttribute("aria-labelledby")).toBe("privacy-title");
  expect(top().textContent).toContain("Last updated [DATE_NEW]");
  expect(top().textContent).toContain("1. [NEW_HEADING]");
  expect(top().textContent).toContain("[NEW_TEXT]");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(byId("updates-notice"));
  await send();
  expect(document.activeElement).toBe(byId("updates-consent"));
  await userEvent.click(byId("updates-consent"));
  await send();
  await expect.poll(() => to("/api/subscribe")).toHaveLength(2);
  expect(to("/api/subscribe")[1].body.consent_version).toBe(shown + 1);
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
});

test("P1 opened while G26 is offline, reconnecting while it is open: Esc returns focus to the privacy link", async () => {
  serve();
  await receipt();
  await fill();
  offline();
  await expect.poll(() => text("updates-status")).toBe("You’re offline");
  await userEvent.click(byId("updates-notice"));
  await expect.poll(() => top().getAttribute("aria-labelledby")).toBe("privacy-title");
  online();
  await new Promise((r) => setTimeout(r, 50));
  expect(top().getAttribute("aria-labelledby")).toBe("privacy-title");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(byId("updates-notice"));
  expect(top().textContent).toContain("Back to wishes"); // the receipt stays
  expect(byId("updates-email").value).toBe(EMAIL);
});

test("G7 sign-in card: Sign in and I have an invite code open their sheet over the receipt; Close returns to that button", async () => {
  serve();
  await receipt();
  await userEvent.click(byId("receipt-signin"));
  await expect.poll(() => byId<HTMLDialogElement>("auth-sheet")?.open).toBe(true);
  expect(document.activeElement).toBe(byId("auth-email"));
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => has("auth-sheet")).toBe(false);
  expect(document.activeElement).toBe(byId("receipt-signin"));
  await userEvent.click(byId("receipt-invite"));
  await expect.poll(() => text("auth-title")).toBe("Enter your invite code");
  await userEvent.click(button("Close"));
  await expect.poll(() => document.activeElement).toBe(byId("receipt-invite"));
});

test("G26 in Vietnamese at 320 px with 200 % text: nothing scrolls sideways and the targets stay 44 px", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ lang: "vi" }));
  serve({ "/api/subscribe": [{ status: 503, body: { error: "email_unavailable" } }] });
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  mount();
  const leave = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Gửi lời chúc")!;
  await expect.poll(() => leave()).toBeTruthy();
  await userEvent.click(leave());
  await userEvent.fill(byId("wish-name"), "[GUEST]");
  await userEvent.fill(byId("wish-body"), "[WISH_TEXT]");
  await userEvent.click(byId("wish-consent"));
  await userEvent.click(button("Gửi lời chúc"));
  await expect.poll(() => text("updates-question")).toBe("Muốn nhận tin khi có kỷ niệm mới?");
  expect(byId("updates-dismiss").getAttribute("aria-label")).toBe("Để sau, chưa nhận tin qua email");
  await fill();
  await send();
  await expect.poll(() => text("updates-status")).toBe("Email chưa khả dụng nên đăng ký và nhận tin đang tạm dừng.");
  expect(top().scrollWidth).toBeLessThanOrEqual(top().clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  for (const el of top().querySelectorAll("#updates-card button, #receipt-account button")) expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

// --- G26 from the G8 row

async function openSettings() {
  const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((b) => b.textContent?.includes("Settings"))!);
  await expect.poll(() => byId<HTMLDialogElement>("g8-account-group")?.closest("dialog")?.open).toBe(true);
}

test("G8: signed out and token guests get Get updates by email; its sheet takes Settings' place, starts on the address and posts source settings", async () => {
  serve({ "/api/subscribe": [ok()] });
  mount({ section: "home", cred: "T".repeat(43), memoryOnly: true });
  await openSettings();
  expect([...byId("g8-account-group").querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Sign in", "I have an invite code", "Get updates by email"]);
  await userEvent.click(byId("g8-updates"));
  await expect.poll(() => byId<HTMLDialogElement>("updates-sheet")?.open).toBe(true);
  expect(byId("g8-account-group").closest("dialog")!.open).toBe(false);
  expect(text("updates-title")).toBe("Get updates by email");
  expect(byId("updates-sheet").matches(":modal")).toBe(true);
  expect(document.activeElement).toBe(byId("updates-email"));
  expect(has("updates-dismiss")).toBe(false);
  await fill();
  await send();
  await expect.poll(() => text("updates-status")).toBe("✓ Check your email to finish.");
  expect(to("/api/subscribe")[0].body).toEqual({ email: EMAIL, consent: true, consent_version: noticeNow().version, lang: "en", source: "settings", token: "T".repeat(43) });
  await userEvent.click(button("Close"));
  await expect.poll(() => byId("g8-account-group").closest("dialog")!.open).toBe(true);
  expect(document.activeElement).toBe(byId("g8-updates"));
});

test("G8 sheet: Close or Esc with something typed asks first; Keep editing returns to the address; Discard returns to the G8 row", async () => {
  serve();
  mount({ section: "home" });
  await openSettings();
  await userEvent.click(byId("g8-updates"));
  await expect.poll(() => byId<HTMLDialogElement>("updates-sheet")?.open).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => has("updates-sheet")).toBe(false); // nothing typed: no question
  expect(document.activeElement).toBe(byId("g8-updates"));
  await userEvent.click(byId("g8-updates"));
  await expect.poll(() => byId<HTMLDialogElement>("updates-sheet")?.open).toBe(true);
  await userEvent.click(byId("updates-consent"));
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => text("auth-discard-title")).toBe("Discard what you typed?");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => has("auth-discard")).toBe(false);
  expect(document.activeElement).toBe(byId("updates-email"));
  expect(byId("updates-consent").checked).toBe(true);
  await userEvent.click(button("Close", byId("updates-sheet")));
  await expect.poll(() => has("auth-discard")).toBe(true);
  await userEvent.click(button("Discard", byId("auth-discard")));
  await expect.poll(() => has("updates-sheet")).toBe(false);
  expect(document.activeElement).toBe(byId("g8-updates"));
});

// --- Member: Email me updates in the Account sheet

async function account(summary = MEMBER) {
  mount({ section: "home", summary });
  const menu = () => host.querySelector<HTMLButtonElement>("#guest-menu")!;
  await expect.poll(() => menu()).toBeTruthy();
  await userEvent.click(menu());
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((b) => b.textContent?.includes("Account"))!);
  await expect.poll(() => byId<HTMLDialogElement>("auth-sheet")?.open).toBe(true);
}
const save = async () => byId("auth-updates-save").click();

test("Account: one Email me updates box with the Q81 text and the privacy link, unticked; Save waits for a change, then posts it as a guest call and says Saved", async () => {
  serve({ "/api/account/updates": [ok({ updates: true })] });
  await account();
  const box = byId("auth-updates");
  expect(box.closest("label")!.textContent).toBe("Email me updatesSend me an email when new memories are added. I can unsubscribe at any time.");
  expect(box.checked).toBe(false);
  expect(byId<HTMLAnchorElement>("auth-updates-notice").closest("p")!.textContent).toBe("See the privacy notice.");
  expect(byId("auth-updates-save").textContent).toBe("Save");
  expect(held(byId("auth-updates-save"))).toBe(true);
  await save();
  expect(to("/api/account/updates")).toHaveLength(0);
  await userEvent.click(box);
  expect(held(byId("auth-updates-save"))).toBe(false);
  await save();
  await expect.poll(() => text("auth-status")).toBe("Saved.");
  guestCall(to("/api/account/updates")[0]);
  expect(to("/api/account/updates")[0].body).toEqual({ updates: true, consent_version: noticeNow().version });
  expect(document.activeElement).toBe(byId("auth-updates"));
  expect(held(byId("auth-updates-save"))).toBe(true);
  // Closed and opened again, the sheet starts from the saved value.
  await userEvent.click(button("Close"));
  await expect.poll(() => has("auth-sheet")).toBe(false);
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await userEvent.click([...host.querySelectorAll<HTMLElement>("#guest-nav button")].find((b) => b.textContent?.includes("Account"))!);
  await expect.poll(() => byId("auth-updates")?.checked).toBe(true);
});

test("Account: saving holds the box, Save and Sign out with Saving…; turning off needs no consent; a failure restores the saved value; 401 asks to sign in again", async () => {
  const late = hold();
  serve({ "/api/account/updates": [late.reply, { status: 500 }, { status: 401 }] });
  await account({ ...MEMBER, account: { display_name: "[GUEST_1]", updates: true } });
  expect(byId("auth-updates").checked).toBe(true);
  await userEvent.click(byId("auth-updates"));
  await userEvent.click(byId("auth-updates-save"));
  await expect.poll(() => text("auth-status")).toBe("Saving…");
  expect(byId("auth-updates-save").textContent).toBe("Saving…");
  expect(document.activeElement).toBe(byId("auth-updates-save"));
  expect(held(byId("auth-updates-save"))).toBe(true);
  byId("auth-updates").click();
  expect(byId("auth-updates").checked).toBe(false);
  await save();
  expect(to("/api/account/updates")).toHaveLength(1);
  expect(to("/api/account/updates")[0].body.updates).toBe(false);
  late.release({ status: 200, body: { updates: false } });
  await expect.poll(() => text("auth-status")).toBe("Saved.");
  await userEvent.click(byId("auth-updates"));
  await save();
  await expect.poll(() => text("auth-status")).toBe("We couldn’t save your preference. Try again.");
  expect(byId("auth-updates").checked).toBe(false); // back to the saved value
  await userEvent.click(byId("auth-updates"));
  await save();
  await expect.poll(() => text("auth-status")).toBe("Sign in again to change this setting.");
  expect(byId("auth-updates").checked).toBe(false);
  expect(byId("auth-updates").disabled).toBe(true);
  expect(held(byId("auth-updates-save"))).toBe(true);
});

test("Account offline: You're offline, Save waits and keeps the choice", async () => {
  serve();
  await account();
  await userEvent.click(byId("auth-updates"));
  offline();
  await expect.poll(() => text("auth-status")).toBe("You’re offline");
  expect(held(byId("auth-updates-save"))).toBe(true);
  await save();
  expect(to("/api/account/updates")).toHaveLength(0);
  expect(byId("auth-updates").checked).toBe(true);
});

test("Account needs consent: the saved value returns with the G6 line; turning on waits for the newer notice; P1 opened during the Save returns focus to its link", async () => {
  const shown = noticeNow().version;
  const late = hold();
  serve({ "/api/account/updates": [late.reply, ok({ updates: true })], "/api/privacy/notice": [ok({ version: shown + 1, updated: "[DATE_NEW]", notice: NOTICE })] });
  await account();
  await userEvent.click(byId("auth-updates"));
  await save();
  await userEvent.click(byId("auth-updates-notice")); // P1 over the sheet while the Save is on its way
  await expect.poll(() => top().getAttribute("aria-labelledby")).toBe("privacy-title");
  late.release({ status: 400, body: { error: "needs_consent" } });
  await expect.poll(() => text("auth-status")).toBe("We've updated the privacy notice. Please tick again.");
  expect(top().getAttribute("aria-labelledby")).toBe("privacy-title"); // the answer does not pull focus out of P1
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(byId("auth-updates-notice"));
  expect(byId("auth-updates").checked).toBe(false);
  expect(byId("auth-updates").getAttribute("aria-invalid")).toBe("true");
  expect(described("auth-updates")).toContain("We've updated the privacy notice. Please tick again.");
  await userEvent.click(byId("auth-updates"));
  expect(held(byId("auth-updates-save"))).toBe(true);
  await userEvent.click(byId("auth-updates-gate-reload"));
  await expect.poll(() => text("auth-updates-gate-status")).toBe("The current privacy notice is available.");
  expect(byId("auth-updates").checked).toBe(false); // the saved value; a fresh tick is needed
  await userEvent.click(byId("auth-updates"));
  await save();
  await expect.poll(() => text("auth-status")).toBe("Saved.");
  expect(to("/api/account/updates")[1].body).toEqual({ updates: true, consent_version: shown + 1 });
});

test("G26: access gone (404 not_available) closes everything into the access-gone notice, like a wish", async () => {
  serve({ "/api/subscribe": [{ status: 404, body: { error: "not_available" } }] });
  await receipt();
  await fill();
  await userEvent.click(byId("updates-send"));
  await expect.poll(() => host.textContent).toContain("Access is no longer available.");
  expect(has("updates-card")).toBe(false);
});
