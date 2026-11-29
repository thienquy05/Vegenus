import { createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { nav } from "./account";
import { ConfirmPage, ResetPage, SignInPage, UnsubscribePage, VerifyPage } from "./standalone";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// T3.7 mail-link landings on the neutral entry shell (.design/subscribers Landing boards, approved 2026-11-29; CHECKS
// "Carried to build"): /subscribe/confirm and /unsubscribe, the secret from the fragment into memory, one button posts
// it. And the T3.6b standalone pages in a browser that blocks cookies. Placeholder data only.
type R = { status: number; body?: unknown };
type Reply = R | "network" | Promise<R>;
let sent: { url: string; init: RequestInit; body: Record<string, unknown>; hash: string }[] = [];
let routes: Record<string, Reply[]> = {};
function serve(more: Record<string, Reply[]> = {}) {
  sent = [];
  routes = more;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : {}, hash: location.hash });
      const queue = routes[url] ?? [];
      const reply = await (queue.length > 1 ? queue.shift() : queue[0]);
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const to = (url: string) => sent.filter((c) => c.url === url);
function hold() {
  let release!: (r: R | "network") => void;
  const reply = new Promise<R>((resolve, reject) => (release = (r) => (r === "network" ? reject(new TypeError("network")) : resolve(r))));
  return { reply, release };
}

let root: Root | null = null;
let host: HTMLElement;
let reload: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  reload = vi.spyOn(nav, "reload").mockImplementation(() => {});
  vi.spyOn(nav, "go").mockImplementation(() => {});
});
function mount(Page: FunctionComponent, address: string) {
  history.replaceState(null, "", address);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Page));
}
afterEach(async () => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { onLine?: boolean }).onLine;
  delete (navigator as { languages?: readonly string[] }).languages;
  delete (navigator as { cookieEnabled?: boolean }).cookieEnabled;
  delete (document as { cookie?: string }).cookie;
  document.documentElement.style.fontSize = "";
  history.replaceState(null, "", "/");
  await page.viewport(414, 896);
});
const byId = <E extends HTMLElement = HTMLElement>(id: string) => document.querySelector<E>(`#${id}`)!;
const text = (id: string) => document.querySelector(`#${id}`)?.textContent ?? "";
const action = () => byId<HTMLButtonElement>("mail-action");
const held = (el: Element) => el.getAttribute("aria-disabled") === "true";
const offline = () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  dispatchEvent(new Event("offline"));
};
const online = () => {
  delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event("online"));
};
const blockCookies = () => Object.defineProperty(document, "cookie", { configurable: true, get: () => "", set: () => {} });
const SECRET = "S".repeat(43);
// An unsubscribe link is kind.id.stamp.mac (back end, T3.7 review): the landing passes it unchanged, never parsing it.
const KINDS = [
  { name: "confirm", Page: ConfirmPage, secret: SECRET, path: "/subscribe/confirm", api: "/api/subscribe/confirm", heading: "Confirm email updates", label: "Confirm", done: "✓ You’re subscribed. You’ll get an email when new memories are added." },
  { name: "unsubscribe", Page: UnsubscribePage, secret: "s.[ID].[STAMP].[MAC]", path: "/unsubscribe", api: "/api/unsubscribe", heading: "Unsubscribe from email updates", label: "Unsubscribe", done: "✓ You won’t get any more updates." },
] as const;

test("landings: neutral, the fragment leaves the address at once, nothing is posted until the one button; success is one focused line naming no page", async () => {
  for (const k of KINDS) {
    serve({ [k.api]: [{ status: 200, body: {} }] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => host.querySelector("h1")?.textContent).toBe(k.heading);
    expect(location.hash).toBe("");
    expect(location.pathname).toBe(k.path);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(action().textContent).toBe(k.label);
    expect(text("mail-help")).toBe(k.name === "confirm" ? "Confirm to get an email when new memories are added." : "Use the button below to stop these email updates.");
    expect(byId("mail-status").getAttribute("role")).toBe("status");
    expect(action().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0); // a bare link changes nothing (E48)
    await userEvent.click(action());
    await expect.poll(() => text("mail-status")).toBe(k.done);
    const [call] = to(k.api);
    expect([call.init.method, call.init.credentials, call.init.cache]).toEqual(["POST", "same-origin", "no-store"]);
    expect(call.init.headers).toEqual({ "content-type": "application/json", "x-vegenus-guest": "1" });
    expect(call.body).toEqual({ secret: k.secret });
    expect(call.hash).toBe("");
    expect(document.activeElement).toBe(byId("mail-status"));
    expect(document.querySelector("#mail-action")).toBeNull();
    expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/privacy"]); // no link to the page
    root!.unmount();
    host.remove();
  }
});

test("confirm: a used, expired or unknown link and a full list each say so with no button; a server error keeps the secret for an explicit retry", async () => {
  serve({ "/api/subscribe/confirm": [{ status: 410, body: { error: "gone" } }] });
  mount(ConfirmPage, `/subscribe/confirm#${SECRET}`);
  await expect.poll(() => action()).toBeTruthy();
  await userEvent.click(action());
  await expect.poll(() => text("mail-status")).toBe("This link can’t be used any more. You can request a new confirmation from the site.");
  expect(document.querySelector("#mail-action")).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("h1"));
  root!.unmount();
  host.remove();
  serve({ "/api/subscribe/confirm": [{ status: 409, body: { error: "full" } }] });
  mount(ConfirmPage, `/subscribe/confirm#${SECRET}`);
  await expect.poll(() => action()).toBeTruthy();
  await userEvent.click(action());
  await expect.poll(() => text("mail-status")).toBe("The subscriber list is full. Your subscription couldn’t be confirmed.");
  expect(document.querySelector("#mail-action")).toBeNull();
  root!.unmount();
  host.remove();
  for (const k of KINDS) {
    serve({ [k.api]: [{ status: 503, body: { error: "unavailable" } }, { status: 200, body: {} }] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    await userEvent.click(action());
    await expect.poll(() => text("mail-status")).toBe("Something went wrong. Please try again.");
    expect(document.activeElement).toBe(action());
    expect(held(action())).toBe(false);
    await userEvent.click(action());
    await expect.poll(() => text("mail-status")).toBe(k.done);
    expect(to(k.api).map((c) => c.body)).toEqual([{ secret: k.secret }, { secret: k.secret }]);
    root!.unmount();
    host.remove();
  }
});

test("landings while working: Working… in the button and the region, focus kept, one request for two presses", async () => {
  for (const k of KINDS) {
    const late = hold();
    serve({ [k.api]: [late.reply] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    await userEvent.click(action());
    await expect.poll(() => action().textContent).toBe("Working…");
    expect(text("mail-status")).toBe("Working…");
    expect(held(action())).toBe(true);
    expect(document.activeElement).toBe(action());
    action().click();
    expect(to(k.api)).toHaveLength(1);
    late.release({ status: 200, body: {} });
    await expect.poll(() => text("mail-status")).toBe(k.done);
    root!.unmount();
    host.remove();
  }
});

test("landings offline, reconnecting after the offline reply: the secret stays in memory, back online is said, only the button posts again", async () => {
  for (const k of KINDS) {
    const late = hold();
    serve({ [k.api]: [late.reply, { status: 200, body: {} }] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    await userEvent.click(action());
    offline();
    late.release("network");
    await expect.poll(() => text("mail-status")).toBe("You’re offline");
    expect(held(action())).toBe(true);
    action().click();
    online();
    await expect.poll(() => text("mail-status")).toBe("You’re back online. You can try again.");
    expect(document.activeElement).toBe(action());
    expect(held(action())).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(to(k.api)).toHaveLength(1);
    expect(location.hash).toBe(""); // the secret never goes back into the address
    await userEvent.click(action());
    await expect.poll(() => text("mail-status")).toBe(k.done);
    expect(to(k.api)[1].body).toEqual({ secret: k.secret });
    root!.unmount();
    host.remove();
  }
});

test("landings offline, reconnecting before the offline reply arrives: the same back-online line and an explicit retry", async () => {
  for (const k of KINDS) {
    const late = hold();
    serve({ [k.api]: [late.reply, { status: 200, body: {} }] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    await userEvent.click(action());
    offline();
    online();
    late.release("network");
    await expect.poll(() => text("mail-status")).toBe("You’re back online. You can try again.");
    expect(held(action())).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(to(k.api)).toHaveLength(1);
    await userEvent.click(action());
    await expect.poll(() => to(k.api)).toHaveLength(2);
    expect(to(k.api)[1].body).toEqual({ secret: k.secret });
    root!.unmount();
    host.remove();
  }
});

test("P1 opened from the shell during a Confirm or Unsubscribe write: the answer lands under it and Esc returns to the privacy link", async () => {
  for (const k of KINDS) {
    const late = hold();
    serve({ [k.api]: [late.reply] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    await userEvent.click(action());
    await userEvent.click(host.querySelector<HTMLAnchorElement>("footer a")!);
    const notice = () => document.querySelector<HTMLDialogElement>("dialog[open][aria-labelledby='privacy-title']");
    await expect.poll(() => notice()).toBeTruthy();
    late.release({ status: 200, body: {} });
    await expect.poll(() => text("mail-status")).toBe(k.done);
    expect(notice()).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => notice()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("footer a"));
    root!.unmount();
    host.remove();
  }
});

test("landings in Vietnamese at 390 px and at 320 px with 200 % text: nothing scrolls sideways", async () => {
  Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["vi-VN"] });
  for (const k of KINDS) {
    serve({ [k.api]: [{ status: 503 }] });
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()?.textContent).toBe(k.name === "confirm" ? "Xác nhận" : "Hủy đăng ký");
    await userEvent.click(action());
    await expect.poll(() => text("mail-status")).toBe("Đã xảy ra lỗi. Vui lòng thử lại.");
    for (const [width, height, font] of [[390, 844, ""], [320, 640, "200%"]] as const) {
      await page.viewport(width, height);
      document.documentElement.style.fontSize = font;
      await expect.poll(() => document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
      expect(action().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    document.documentElement.style.fontSize = "";
    root!.unmount();
    host.remove();
  }
});

// --- T3.6b standalone pages in a browser that blocks cookies

test("/signin with cookies blocked: the explanation and Reload instead of the form; the navigator flag alone blocks nothing", async () => {
  serve();
  Object.defineProperty(navigator, "cookieEnabled", { configurable: true, get: () => false });
  mount(SignInPage, "/signin");
  await expect.poll(() => byId("auth-email")).toBeTruthy(); // cookies still work: the flag is not the check
  root!.unmount();
  host.remove();
  blockCookies();
  mount(SignInPage, "/signin");
  await expect.poll(() => text("cookies-blocked")).toBe("This browser blocks cookies. Allow cookies for this site, then reload.");
  expect(host.querySelector("h1")?.textContent).toBe("Sign in");
  expect(document.querySelector("#auth-email, #auth-password")).toBeNull();
  const again = [...host.querySelectorAll("button")].find((b) => b.textContent === "Reload")!;
  offline();
  await expect.poll(() => held(again)).toBe(true); // offline: held with the reason, not silent
  expect(host.textContent).toContain("You’re offline");
  again.click();
  expect(reload).not.toHaveBeenCalled();
  online();
  await expect.poll(() => held(again)).toBe(false);
  await userEvent.click(again);
  expect(reload).toHaveBeenCalledOnce();
});

test("/join/verify and /signin/reset with cookies blocked: said before the password, nothing posted, and Reload brings the same link back", async () => {
  for (const [Page, path, detail, title] of [
    [VerifyPage, "/join/verify", "Allow cookies before confirming your account.", "Confirm your account"],
    [ResetPage, "/signin/reset", "You need cookies to set a new password and sign in.", "Reset your password"],
  ] as const) {
    serve();
    blockCookies();
    mount(Page, `${path}#${SECRET}`);
    await expect.poll(() => text("cookies-blocked")).toBe("This browser blocks cookies. Allow cookies for this site, then reload.");
    expect(host.querySelector("h1")?.textContent).toBe(title);
    expect(host.textContent).toContain(detail);
    expect(location.hash).toBe(""); // read into memory as usual
    expect(host.querySelector("input[type=password]")).toBeNull();
    expect(sent).toHaveLength(0); // the link is not consumed, not even opened
    const again = [...host.querySelectorAll("button")].find((b) => b.textContent === "Reload")!;
    offline();
    await expect.poll(() => held(again)).toBe(true);
    expect(host.textContent).toContain("You’re offline");
    again.click();
    expect(reload).not.toHaveBeenCalled(); // a reload would fail with the secret in the address
    expect(location.hash).toBe("");
    online();
    await userEvent.click(again);
    expect(reload).toHaveBeenCalledOnce();
    expect(location.hash).toBe(`#${SECRET}`);
    reload.mockClear();
    root!.unmount();
    host.remove();
    delete (document as { cookie?: string }).cookie;
  }
});

test("landings without a fragment: each says its own line, with no button and nothing posted", async () => {
  for (const k of KINDS) {
    serve();
    mount(k.Page, k.path);
    await expect.poll(() => text("mail-status")).toBe(
      k.name === "confirm" ? "This link can’t be used any more. You can request a new confirmation from the site." : "This link is incomplete. Open the unsubscribe link in the email again.",
    );
    expect(document.querySelector("#mail-action")).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
    root!.unmount();
    host.remove();
  }
});

test("landings: the button keeps the shell's spacing from the line above it (at least 8 px)", async () => {
  for (const k of KINDS) {
    serve();
    mount(k.Page, `${k.path}#${k.secret}`);
    await expect.poll(() => action()).toBeTruthy();
    for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]] as const) {
      await page.viewport(width, height);
      const above = action().previousElementSibling!.getBoundingClientRect().bottom;
      expect(action().getBoundingClientRect().top - above, `${k.name} ${width}`).toBeGreaterThanOrEqual(8);
    }
    root!.unmount();
    host.remove();
  }
});
