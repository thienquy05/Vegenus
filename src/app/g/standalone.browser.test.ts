import { createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { PRIVACY } from "@/lib/privacy";
import { nav } from "./account";
import { ResetPage, SignInPage, VerifyPage } from "./standalone";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// T3.6b standalone routes on the neutral entry shell (.design/member-signup Standalone boards, approved 2026-11-28, Q170):
// /signin (G25 as a page, its forgot step in place), /join/verify (G24 from the email: the secret in the fragment) and
// /signin/reset (the reset link). fetch answers each route from a queue; nav is watched. Placeholder data only.
type Reply = { status: number; body?: unknown } | "network" | Promise<{ status: number; body?: unknown }>;
let sent: { url: string; init: RequestInit; body: Record<string, unknown>; hash: string }[] = [];
let routes: Record<string, Reply[]> = {};
function serve(more: Record<string, Reply[]>) {
  sent = [];
  routes = more;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : {}, hash: location.hash }); // the address as the call leaves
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
  let release!: (r: { status: number; body?: unknown }) => void;
  const reply = new Promise<{ status: number; body?: unknown }>((r) => (release = r));
  return { reply, release };
}
const guestCall = (c: { init: RequestInit }) => {
  expect([c.init.method, c.init.credentials, c.init.cache]).toEqual(["POST", "same-origin", "no-store"]);
  expect(c.init.headers).toEqual({ "content-type": "application/json", "x-vegenus-guest": "1" });
};

let root: Root | null = null;
let host: HTMLElement;
let reload: ReturnType<typeof vi.spyOn>;
let go: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  reload = vi.spyOn(nav, "reload").mockImplementation(() => {});
  go = vi.spyOn(nav, "go").mockImplementation(() => {});
});
function mount(Page: FunctionComponent, address: string) {
  history.replaceState(null, "", address);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Page));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  delete (navigator as { onLine?: boolean }).onLine;
  delete (navigator as { languages?: readonly string[] }).languages;
  history.replaceState(null, "", "/");
});
const byId = <E extends HTMLElement = HTMLInputElement>(id: string) => document.querySelector<E>(`#${id}`)!;
const button = (label: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent === label)!;
const link = (label: string) => [...host.querySelectorAll("a")].find((a) => a.textContent === label)!;
const theme = () => document.documentElement.dataset.theme;
const offline = () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
};
const online = () => {
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
};
const SECRET = "S".repeat(43);
const OPEN = { display_name: "[GUEST_1]", expires_at: "2026-11-28T10:30:00Z", theme: "c_cozy", lang: "en", consent_version: PRIVACY.version, consent_recorded: false };

// --- /join/verify (G24)

test("G24: a neutral pending shell first, the fragment cleared before the call, then the form in the page's theme", async () => {
  const late = hold();
  serve({ "/api/join/verify/open": [late.reply] });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.textContent).toContain("Loading…");
  expect(theme()).toBeUndefined(); // neutral (the root set)
  expect(location.hash).toBe("");
  expect(location.pathname).toBe("/join/verify");
  expect(host.querySelector("form")).toBeNull();
  const [call] = to("/api/join/verify/open");
  guestCall(call);
  expect(call.body).toEqual({ secret: SECRET });
  expect(call.hash).toBe(""); // review 8: the fragment was gone before the call left
  late.release({ status: 200, body: OPEN });
  await expect.poll(() => theme()).toBe("c_cozy");
  expect(host.querySelector("h1")?.textContent).toBe("Confirm your account");
  expect(byId<HTMLElement>("join-name").textContent).toBe("[GUEST_1]");
  expect(byId("join-password").autocomplete).toBe("new-password");
  expect(document.activeElement).not.toBe(byId("join-password")); // never autofocused
  expect(byId<HTMLElement>("join-password-help").textContent).toBe("At least 10 characters");
  expect([byId("join-consent").checked, byId("join-updates").checked]).toEqual([false, false]);
  for (const id of ["join-consent", "join-updates"]) {
    const box = byId(id).getBoundingClientRect(); // re-review 9: the field rule must not stretch the checkbox
    expect([Math.round(box.width), Math.round(box.height)], id).toEqual([24, 24]);
  }
  expect(host.querySelector("footer a")?.getAttribute("href")).toBe("/privacy");
  const kept = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state);
  expect(kept).not.toContain(SECRET);
});

test("G24 theme order: the guest's saved theme, else the page's, else neutral; the language from the answer", async () => {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "d_elegant" }));
  serve({ "/api/join/verify/open": [ok(OPEN)] });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => theme()).toBe("d_elegant");
  root!.unmount();
  host.remove();
  localStorage.clear();
  serve({ "/api/join/verify/open": [ok({ ...OPEN, theme: null, lang: "vi" })] });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("Xác nhận tài khoản");
  expect(theme()).toBeUndefined();
  expect(host.querySelector("main")?.getAttribute("lang")).toBe("vi");
});

async function openVerify(more: Record<string, Reply[]> = {}, open: object = OPEN) {
  serve({ "/api/join/verify/open": [ok(open)], ...more });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
}
const confirm = () => button("Confirm");
const status = () => byId<HTMLElement>("join-status");

test("G24: Confirm unticked is refused here with focus on the box; the password stays; nothing is posted", async () => {
  await openVerify();
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(confirm());
  expect(byId<HTMLElement>("join-consent-error").textContent).toBe("Tick the box to create your account.");
  expect(byId("join-consent").getAttribute("aria-describedby")).toContain("join-consent-error");
  expect(document.activeElement).toBe(byId("join-consent"));
  expect(byId("join-password").value).toBe("[PASSWORD_10]");
  expect(to("/api/join/verify")).toHaveLength(0);
});

test("G24: a short password is refused with focus; the server's weak answer too", async () => {
  await openVerify({ "/api/join/verify": [{ status: 400, body: { error: "weak_password" } }] });
  await userEvent.fill(byId("join-password"), "short");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  expect(byId<HTMLElement>("join-password-error").textContent).toBe("Use at least 10 characters.");
  expect(document.activeElement).toBe(byId("join-password"));
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(confirm());
  await expect.poll(() => byId<HTMLElement>("join-password-error")?.textContent).toBe("Use at least 10 characters.");
  expect(document.activeElement).toBe(byId("join-password"));
});

test("G24: account consent alone is posted with updates off and the shown notice version; success offers Continue", async () => {
  await openVerify({ "/api/join/verify": [ok()] });
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => host.textContent).toContain("You’re in. Welcome.");
  const [call] = to("/api/join/verify");
  guestCall(call);
  expect(call.body).toEqual({ secret: SECRET, password: "[PASSWORD_10]", account_consent: true, updates: false, consent_version: PRIVACY.version });
  expect(link("Continue to the page").getAttribute("href")).toBe("/g/home");
  expect(theme()).toBe("c_cozy");
  // Re-review 4: focus on the done line itself (the heading did not change), so it is read.
  await expect.poll(() => document.activeElement?.textContent).toContain("You’re in. Welcome.");
  await expect.poll(() => document.activeElement?.getAttribute("tabindex")).toBe("-1");
});

test("G24: in progress, earlier account being removed and a server error keep the password and both choices for a retry", async () => {
  await openVerify({
    "/api/join/verify": [
      { status: 409, body: { error: "in_progress" } },
      { status: 409, body: { error: "try_later" } },
      { status: 503, body: { error: "unavailable" } },
      "network",
    ],
  });
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(byId("join-updates"));
  const messages = [
    "Your confirmation is still being processed. Try again.",
    `An earlier account for this address is still being removed. Try again later. You can use this link until ${new Date(OPEN.expires_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}.`,
    `Something went wrong. Nothing was saved. Try again. You can use this link until ${new Date(OPEN.expires_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}.`,
  ];
  for (const message of messages) {
    await userEvent.click(confirm());
    await expect.poll(() => status().textContent).toBe(message);
    expect([byId("join-password").value, byId("join-consent").checked, byId("join-updates").checked]).toEqual(["[PASSWORD_10]", true, true]);
  }
  await userEvent.click(confirm());
  await expect.poll(() => status().textContent).toBe(messages[2]);
  expect(to("/api/join/verify").map((c) => c.body)).toEqual(Array(4).fill({ secret: SECRET, password: "[PASSWORD_10]", account_consent: true, updates: true, consent_version: PRIVACY.version }));
});

test("G24 recorded consent: only the password and Confirm with the consent line; 409 and 5xx keep the password", async () => {
  await openVerify({ "/api/join/verify": [{ status: 409, body: { error: "in_progress" } }, { status: 500 }, ok()] }, { ...OPEN, consent_recorded: true });
  expect(byId("join-consent")).toBeNull();
  expect(byId("join-updates")).toBeNull();
  expect(byId<HTMLElement>("join-recorded").textContent).toBe("You’ve already given consent.");
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(confirm());
  await expect.poll(() => status().textContent).toBe("Your confirmation is still being processed. Try again.");
  expect(byId<HTMLElement>("join-recorded").textContent).toBe("You’ve already given consent.");
  await userEvent.click(confirm());
  await expect.poll(() => status().textContent).toContain("Something went wrong. Nothing was saved. Try again.");
  expect(byId("join-password").value).toBe("[PASSWORD_10]");
  expect(byId("join-consent")).toBeNull();
  await userEvent.click(confirm());
  await expect.poll(() => host.textContent).toContain("You’re in. Welcome.");
  expect(to("/api/join/verify")[0].body).toEqual({ secret: SECRET, password: "[PASSWORD_10]", account_consent: false, updates: false, consent_version: PRIVACY.version });
});

test("G24 needs consent with the same notice: the open is read again, both boxes clear, the password stays, the G6 line", async () => {
  serve({
    "/api/join/verify/open": [ok(OPEN), ok(OPEN)],
    "/api/join/verify": [{ status: 400, body: { error: "needs_consent" } }, ok()],
  });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(byId("join-updates"));
  await userEvent.click(confirm());
  await expect.poll(() => byId<HTMLElement>("join-consent-error")?.textContent).toBe("We've updated the privacy notice. Please tick again.");
  expect(to("/api/join/verify/open")).toHaveLength(2);
  expect([byId("join-password").value, byId("join-consent").checked, byId("join-updates").checked]).toEqual(["[PASSWORD_10]", false, false]);
  expect(document.activeElement).toBe(byId("join-consent"));
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => to("/api/join/verify")).toHaveLength(2);
  expect(to("/api/join/verify")[1].body).toMatchObject({ account_consent: true, updates: false, consent_version: PRIVACY.version });
});

test("G24 stale tab: a newer notice holds Confirm and offers Reload, which brings the same link back into the reloaded page", async () => {
  serve({
    "/api/join/verify/open": [ok(OPEN), ok({ ...OPEN, consent_version: PRIVACY.version + 1 })],
    "/api/join/verify": [{ status: 400, body: { error: "needs_consent" } }],
  });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => byId("join-reload")).toBeTruthy();
  expect(byId<HTMLElement>("join-reload-status").textContent).toBe("Reload this page to see the updated notice. You’ll need to enter your password again.");
  await expect.poll(() => document.activeElement).toBe(byId("join-reload")); // focus moves after the render
  expect(confirm().getAttribute("aria-disabled")).toBe("true");
  expect(byId("join-password").value).toBe("[PASSWORD_10]");
  confirm().click();
  expect(to("/api/join/verify")).toHaveLength(1);
  await userEvent.click(byId("join-reload"));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(location.hash).toBe(`#${SECRET}`); // the reloaded page reads it again and clears it
  expect(history.state).toEqual({ consentAgain: true });
});

test("G24 after the stale-tab reload: the matching notice shows the G6 line at once, with an empty password", async () => {
  serve({ "/api/join/verify/open": [ok(OPEN)] });
  history.replaceState({ consentAgain: true }, "", `/join/verify#${SECRET}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(VerifyPage));
  await expect.poll(() => byId<HTMLElement>("join-consent-error")?.textContent).toBe("We've updated the privacy notice. Please tick again.");
  expect(byId("join-password").value).toBe("");
  expect(location.hash).toBe("");
});

test("G24 stale tab offline: Reload waits, and the link stays out of the address (review 6)", async () => {
  await openVerify({}, { ...OPEN, consent_version: PRIVACY.version + 1 });
  offline();
  await expect.poll(() => byId("join-reload").getAttribute("aria-disabled")).toBe("true");
  expect(getComputedStyle(byId("join-reload")).cursor).toBe("not-allowed"); // re-review 6: it looks held too
  byId("join-reload").click();
  expect(reload).not.toHaveBeenCalled();
  expect(location.hash).toBe("");
});

// Review 1: the secret is only in memory, so leaving for /privacy and coming Back would lose a still-valid link.
test("G24 and reset: the footer's Privacy & cookies opens the notice in place; Esc returns to the link", async () => {
  let left = false;
  const guard = (event: MouseEvent) => {
    if (!(event.target as Element).closest("a")) return;
    left ||= !event.defaultPrevented;
    event.preventDefault(); // never let the test page navigate
  };
  document.addEventListener("click", guard);
  try {
    const notice = () => host.querySelector<HTMLDialogElement>("dialog[aria-labelledby=privacy-title]");
    await openVerify();
    await userEvent.click(host.querySelector<HTMLAnchorElement>("footer a")!);
    await expect.poll(() => notice()?.open).toBe(true);
    expect(left).toBe(false);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => notice()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("footer a"));
    expect(host.querySelector("form")).toBeTruthy();
    root!.unmount();
    host.remove();
    serve({});
    mount(ResetPage, `/signin/reset#${"T".repeat(40)}`);
    await expect.poll(() => byId("reset-password")).toBeTruthy();
    await userEvent.click(host.querySelector<HTMLAnchorElement>("footer a")!);
    await expect.poll(() => notice()?.open).toBe(true);
    expect(left).toBe(false);
  } finally {
    document.removeEventListener("click", guard);
  }
});

// Review 0: no sideways scroll on a phone, nor at 320 px with 200 % text, on every standalone page and state.
async function fits(where: string) {
  for (const [width, height, font] of [[390, 844, ""], [320, 640, "200%"]] as const) {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = font;
    await expect.poll(() => document.documentElement.scrollWidth, { message: `${where} at ${width}` }).toBeLessThanOrEqual(innerWidth);
  }
  document.documentElement.style.fontSize = "";
}
test("the standalone pages fit 390 px and 320 px at 200 % text in each state (review 0)", async () => {
  serve({ "/api/join/verify/open": [ok(OPEN)], "/api/join/verify": [ok()], "/api/account/reset/confirm": [ok()] });
  const again = (Page: FunctionComponent, address: string) => {
    root!.unmount();
    host.remove();
    mount(Page, address);
  };
  mount(SignInPage, "/signin");
  await expect.poll(() => byId("auth-email")).toBeTruthy();
  await fits("/signin");
  again(SignInPage, "/signin?mode=forgot");
  await expect.poll(() => byId("auth-forgot-email")).toBeTruthy();
  await fits("/signin forgot");
  again(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
  await fits("G24 form");
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => link("Continue to the page")).toBeTruthy();
  await fits("G24 done");
  again(VerifyPage, "/join/verify");
  await expect.poll(() => link("Start again with your code")).toBeTruthy();
  await fits("G24 gone");
  again(ResetPage, `/signin/reset#${"T".repeat(40)}`);
  await expect.poll(() => byId("reset-password")).toBeTruthy();
  await fits("reset form");
  again(ResetPage, "/signin/reset");
  await expect.poll(() => link("Ask for a new link")).toBeTruthy();
  await fits("reset gone");
});

test("G24: a first open with a newer notice than this tab's holds Confirm at once", async () => {
  await openVerify({}, { ...OPEN, consent_version: PRIVACY.version + 1 });
  expect(byId("join-reload")).toBeTruthy();
  expect(confirm().getAttribute("aria-disabled")).toBe("true");
});

test("G24: a used or expired link (also a 410 on Confirm) says so with Start again; no fragment says so without a call", async () => {
  await openVerify({ "/api/join/verify": [{ status: 410, body: { error: "gone" } }] });
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => host.textContent).toContain("This link can’t be used any more. Start again with your code.");
  expect(link("Start again with your code")).toBeTruthy();
  await expect.poll(() => theme()).toBeUndefined(); // cleared in an effect, just after the text shows
  await expect.poll(() => document.activeElement).toBe(host.querySelector("h1")); // review 3
  root!.unmount();
  host.remove();
  serve({ "/api/join/verify/open": [{ status: 410, body: { error: "gone" } }] });
  mount(VerifyPage, "/join/verify");
  await expect.poll(() => host.textContent).toContain("This link can’t be used any more. Start again with your code.");
  expect(to("/api/join/verify/open")).toHaveLength(0);
});

test("G24 open offline: a retry screen without a form; Retry while still offline stays there; online it opens", async () => {
  offline();
  serve({ "/api/join/verify/open": ["network"] });
  mount(VerifyPage, `/join/verify#${SECRET}`);
  await expect.poll(() => host.textContent).toContain("You’re offline");
  expect(host.querySelector("form")).toBeNull();
  await userEvent.click(button("Try again"));
  await expect.poll(() => to("/api/join/verify/open")).toHaveLength(2);
  expect(host.textContent).toContain("You’re offline");
  online();
  routes["/api/join/verify/open"] = [{ status: 500 }];
  await userEvent.click(button("Try again"));
  await expect.poll(() => host.textContent).toContain("Something went wrong. Nothing was saved. Try again.");
  routes["/api/join/verify/open"] = [ok(OPEN)];
  await userEvent.click(button("Try again"));
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
  expect(to("/api/join/verify/open").every((c) => c.body.secret === SECRET)).toBe(true);
});

test("G24 offline after opening: the typed password stays and Confirm waits", async () => {
  await openVerify({ "/api/join/verify": [ok()] });
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  offline();
  await expect.poll(() => host.textContent).toContain("You’re offline");
  expect(confirm().getAttribute("aria-disabled")).toBe("true");
  confirm().click();
  expect(to("/api/join/verify")).toHaveLength(0);
  expect(byId("join-password").value).toBe("[PASSWORD_10]");
});

test("G24: the privacy link is its own target beside the box; the notice opens stacked and Esc returns to the link", async () => {
  await openVerify();
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  const notice = byId<HTMLAnchorElement>("join-consent-notice");
  expect(notice.closest("label")).toBeNull();
  await userEvent.click(notice);
  const sheet = () => host.querySelector<HTMLDialogElement>("dialog[aria-labelledby=privacy-title]");
  await expect.poll(() => sheet()?.open).toBe(true);
  expect(byId("join-consent").checked).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => sheet()).toBeNull();
  expect(document.activeElement).toBe(byId("join-consent-notice"));
  expect(byId("join-password").value).toBe("[PASSWORD_10]");
});

test("G24: Esc with a typed password asks first; Keep editing returns to it; Discard clears it and stays", async () => {
  await openVerify();
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.keyboard("{Escape}");
  const discard = () => host.querySelector<HTMLDialogElement>("#auth-discard");
  await expect.poll(() => discard()?.open).toBe(true);
  await userEvent.click(button("Keep editing", discard()!));
  await expect.poll(() => discard()).toBeNull();
  expect(document.activeElement).toBe(byId("join-password"));
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => discard()?.open).toBe(true);
  await userEvent.click(button("Discard", discard()!));
  await expect.poll(() => discard()).toBeNull();
  expect(byId("join-password").value).toBe("");
  expect(location.pathname).toBe("/join/verify");
});

test("G24: two presses send one confirmation", async () => {
  const late = hold();
  await openVerify({ "/api/join/verify": [late.reply] });
  await userEvent.fill(byId("join-password"), "[PASSWORD_10]");
  await userEvent.click(byId("join-consent"));
  await userEvent.click(confirm());
  await expect.poll(() => button("Sending…")).toBeTruthy();
  button("Sending…").click();
  expect(to("/api/join/verify")).toHaveLength(1);
  late.release({ status: 200, body: {} });
  await expect.poll(() => host.textContent).toContain("You’re in. Welcome.");
});

// --- /signin (G25 as a page)

test("/signin: neutral, Keep me signed in unticked; success goes straight to the page with no Continue step", async () => {
  serve({ "/api/account/login": [ok()] });
  mount(SignInPage, "/signin");
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("Sign in");
  expect(theme()).toBeUndefined();
  expect(byId("auth-keep").checked).toBe(false);
  expect(host.querySelector("footer a")?.getAttribute("href")).toBe("/privacy");
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.fill(byId("auth-password"), "[PASSWORD]");
  await userEvent.click(button("Sign in"));
  await expect.poll(() => go).toHaveBeenCalledWith("/g/home");
  const [call] = to("/api/account/login");
  guestCall(call);
  expect(call.body).toEqual({ email: "[EMAIL]@example.test", password: "[PASSWORD]", keep: false });
  expect(link("Continue to the page")).toBeUndefined();
});

test("/signin: wrong details for any account (Member, owner or none) give the one message", async () => {
  serve({ "/api/account/login": [{ status: 400, body: { error: "wrong" } }] });
  mount(SignInPage, "/signin");
  await expect.poll(() => byId("auth-email")).toBeTruthy();
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.fill(byId("auth-password"), "[PASSWORD]");
  await userEvent.click(button("Sign in"));
  await expect.poll(() => byId<HTMLElement>("auth-status").textContent).toBe("Email or password isn’t right.");
});

test("/signin?mode=forgot opens the forgot step in place; mail unavailable, limit and success are said there", async () => {
  serve({ "/api/account/reset": [{ status: 503, body: { error: "email_unavailable" } }, { status: 429, body: { error: "rate_limited" } }, ok()] });
  mount(SignInPage, "/signin?mode=forgot");
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("Forgot password?");
  await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Send a link"));
  await expect.poll(() => byId<HTMLElement>("auth-status").textContent).toBe("Email isn’t available yet, so we can’t send a reset link.");
  root!.unmount();
  host.remove();
  mount(SignInPage, "/signin?mode=forgot");
  await expect.poll(() => byId("auth-forgot-email")).toBeTruthy();
  await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Send a link"));
  await expect.poll(() => byId<HTMLElement>("auth-status").textContent).toBe("Too many tries. Please try again later.");
  root!.unmount();
  host.remove();
  mount(SignInPage, "/signin?mode=forgot");
  await expect.poll(() => byId("auth-forgot-email")).toBeTruthy();
  await userEvent.fill(byId("auth-forgot-email"), "[EMAIL]@example.test");
  await userEvent.click(button("Send a link"));
  await expect.poll(() => byId<HTMLElement>("auth-status").textContent).toBe("If that address has an account, we sent a link.");
  await userEvent.click(button("Back"));
  expect(host.querySelector("h1")?.textContent).toBe("Sign in");
});

test("/signin: the invite-code entry leads to the page, where G21 lives; Esc with typed text asks and Discard stays here", async () => {
  serve({});
  mount(SignInPage, "/signin");
  await expect.poll(() => byId("auth-email")).toBeTruthy();
  expect(link("I have an invite code").getAttribute("href")).toBe("/g/home");
  await userEvent.fill(byId("auth-email"), "[EMAIL]@example.test");
  await userEvent.keyboard("{Escape}");
  const discard = () => host.querySelector<HTMLDialogElement>("#auth-discard");
  await expect.poll(() => discard()?.open).toBe(true);
  await userEvent.click(button("Discard", discard()!));
  await expect.poll(() => discard()).toBeNull();
  expect(byId("auth-email").value).toBe("");
  expect(location.pathname).toBe("/signin");
});

// --- /signin/reset

test("reset: the token from the fragment, cleared at once; one button posts it with the new password; Continue after", async () => {
  serve({ "/api/account/reset/confirm": [{ status: 400, body: { error: "weak_password" } }, ok()] });
  mount(ResetPage, `/signin/reset#${"T".repeat(40)}`);
  await expect.poll(() => host.querySelector("h1")?.textContent).toBe("Reset your password");
  expect(location.hash).toBe("");
  expect(to("/api/account/reset/confirm")).toHaveLength(0); // the bare link changes nothing
  expect(byId("reset-password").autocomplete).toBe("new-password");
  expect(byId<HTMLElement>("reset-password-help").textContent).toBe("At least 10 characters");
  await userEvent.fill(byId("reset-password"), "[PASSWORD_10]");
  await userEvent.click(button("Set new password"));
  await expect.poll(() => byId<HTMLElement>("reset-password-error")?.textContent).toBe("Use at least 10 characters.");
  expect(document.activeElement).toBe(byId("reset-password"));
  await userEvent.click(button("Set new password"));
  await expect.poll(() => host.textContent).toContain("Your password has been changed. You’re signed in.");
  const [call] = to("/api/account/reset/confirm");
  guestCall(call);
  expect(call.body).toEqual({ token: "T".repeat(40), password: "[PASSWORD_10]" });
  expect(link("Continue to the page").getAttribute("href")).toBe("/g/home");
  await expect.poll(() => document.activeElement?.textContent).toContain("Your password has been changed. You’re signed in."); // re-review 4
  expect(theme()).toBeUndefined(); // neutral throughout
  const kept = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state);
  expect(kept).not.toContain("T".repeat(40));
});

test("reset: a used or expired link says so and asks for a new one at the forgot step; a server error and offline keep the password", async () => {
  serve({ "/api/account/reset/confirm": [{ status: 500 }, { status: 410, body: { error: "gone" } }] });
  mount(ResetPage, `/signin/reset#${"T".repeat(40)}`);
  await expect.poll(() => byId("reset-password")).toBeTruthy();
  await userEvent.fill(byId("reset-password"), "[PASSWORD_10]");
  await userEvent.click(button("Set new password"));
  await expect.poll(() => byId<HTMLElement>("reset-status").textContent).toBe("Something went wrong. Nothing was saved. Try again.");
  expect(byId("reset-password").value).toBe("[PASSWORD_10]");
  offline();
  await expect.poll(() => host.textContent).toContain("You’re offline");
  expect(button("Set new password").getAttribute("aria-disabled")).toBe("true");
  online();
  await userEvent.click(button("Set new password"));
  await expect.poll(() => host.textContent).toContain("This link can’t be used any more.");
  expect(link("Ask for a new link").getAttribute("href")).toBe("/signin?mode=forgot");
  await expect.poll(() => document.activeElement).toBe(host.querySelector("h1")); // review 3
  root!.unmount();
  host.remove();
  serve({});
  mount(ResetPage, "/signin/reset");
  await expect.poll(() => host.textContent).toContain("This link can’t be used any more.");
});
