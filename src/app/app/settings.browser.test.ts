import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page as browserPage, userEvent } from "vitest/browser";
import { zoneFormat } from "@/lib/zone";
import Owner from "./owner";

vi.mock("next/navigation", () => {
  const router = { push: () => {} };
  const useRouter = () => router;
  return { useRouter, default: { useRouter } };
});

// O19 Page settings and the O2 Settings card in a real browser (owner UI "O19 Page settings"; PRD Q115;
// `.design/settings/CHECKS.md`). fetch answers each route from a queue and records the bodies sent. Placeholder data.
const PAGE = {
  version: 2, theme: "a_dreamy" as string | null, default_lang: "en", label_a: "[PARTNER_A]", label_b: "[PARTNER_B]",
  timezone: "Asia/Ho_Chi_Minh", visibility: "token_only", setup_completed: true, sections: ["home", "memories"],
  link: null, storage_used_bytes: 0, storage_budget_bytes: 1000, vanity_name: null,
};
type Fields = Partial<typeof PAGE>;
const snapshot = (fields: Fields = {}) => ({ ...PAGE, ...fields });
const page = (fields: Fields = {}) => ok({ page: snapshot(fields), drafts: null });
const saved = (fields: Fields = {}) => ok({ page: snapshot(fields) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Reply = { status: number; body?: unknown } | "network";
let sent: { url: string; body: Record<string, unknown> }[] = [];
let routes: Record<string, (Reply | Promise<Reply>)[]> = {};
function serve(more: Record<string, (Reply | Promise<Reply>)[]>) {
  sent = [];
  routes = { "/api/owner/usage": [], ...more };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
      const reply = await (url === "/api/owner/home/get" ? (routes[url]?.shift() ?? ok({ home: null })) : routes[url]?.shift());
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
    }),
  );
}
const ok = (body: unknown): Reply => ({ status: 200, body });
const to = (url: string) => sent.filter((c) => c.url === url);
function later() {
  let release!: (reply: Reply) => void;
  const reply = new Promise<Reply>((resolve) => (release = resolve));
  return { reply, release };
}

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { onLine?: boolean }).onLine;
});
function owner() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Owner));
}
const status = () => host.querySelector('[role="status"]')?.textContent ?? "";
const byId = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`#${CSS.escape(id)}`)!;
const has = (id: string) => !!host.querySelector(`#${CSS.escape(id)}`);
const shown = (id: string) => expect.poll(() => has(id)).toBe(true);
const focused = (id: string) => expect.poll(() => document.activeElement?.id).toBe(id);
const checked = (id: string) => byId<HTMLInputElement>(id).checked;
const value = (id: string) => byId<HTMLInputElement | HTMLSelectElement>(id).value;
const text = (id: string) => byId(id).textContent ?? "";
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => byId(d)?.textContent ?? "").join(" ");
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
async function openSettings() {
  await shown("settings-change");
  await userEvent.click(byId("settings-change"));
  await expect.poll(() => has("save-names") || has("settings-retry") || has("settings-setup") || has("settings-signin")).toBe(true);
}
async function rename(id: string, name: string) {
  await userEvent.clear(byId(id));
  if (name) await userEvent.type(byId(id), name.replace(/[[{]/g, "$&$&")); // "[" and "{" start key names in type()
}

test("Settings navigation follows scrolling and keeps grouped row anchors addressable", async () => {
  await browserPage.viewport(1440, 900);
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  const current = () => host.querySelector('nav a[aria-current="true"]')?.getAttribute("href");
  const jump = (id: string) => host.querySelector<HTMLAnchorElement>(`nav a[href="#${id}"]`)!;
  try {
    await expect.poll(current).toBe("#names-panel");
    byId("timezone-panel").scrollIntoView();
    await expect.poll(current).toBe("#timezone-panel");
    await userEvent.click(jump("email-panel"));
    await expect.poll(() => location.hash).toBe("#email-panel");
    await expect.poll(current).toBe("#email-panel");
    await userEvent.click(jump("members-panel"));
    await expect.poll(current).toBe("#members-panel");
    window.scrollTo(0, 0);
    await expect.poll(current).toBe("#names-panel");
  } finally {
    history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo(0, 0);
  }
});

// Seen at 1440 px (T4.8): the default-language options overflowed their segmented box ("Tiếng Việt" past its edge).
test("each default-language option sits inside its segmented box at laptop width", async () => {
  await browserPage.viewport(1440, 900);
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  const box = byId("settings-lang-en").closest("label")!.parentElement!.getBoundingClientRect();
  for (const l of ["en", "vi"]) {
    const option = byId(`settings-lang-${l}`).closest("label")!.getBoundingClientRect();
    expect(option.left).toBeGreaterThanOrEqual(box.left);
    expect(option.right).toBeLessThanOrEqual(box.right);
  }
});

test("O2 Settings card: theme with Change; O19 draws three panels from one read; Back returns focus", async () => {
  serve({ "/api/owner/page": [page(), page(), page()] });
  owner();
  await shown("settings-change");
  const card = text("settings-card");
  expect(card).toContain("A Dreamy");
  expect(text("settings-change")).toContain("Change settings");
  await openSettings();
  await focused("settings-title");
  expect(text("settings-title")).toContain("Page settings");
  expect(value("settings-label_a")).toBe("[PARTNER_A]");
  expect(byId("settings-label_a").getAttribute("dir")).toBe("auto");
  expect(checked("settings-lang-en")).toBe(true);
  expect(value("settings-timezone")).toBe("Asia/Ho_Chi_Minh");
  expect(checked("settings-theme-a_dreamy")).toBe(true);
  expect(has("settings-theme-none")).toBe(true);
  for (const panel of ["names", "timezone", "theme"]) expect(byId(`save-${panel}`).getAttribute("aria-disabled")).toBe("true");
  expect(text("settings-zone-note")).toContain("Dates you entered stay as entered.");
  await userEvent.click(byId("settings-back"));
  await focused("settings-change");
  expect(to("/api/owner/settings")).toHaveLength(0);
});

test("a panel sends only its touched fields with the saved values they were edited against, then says Saved", async () => {
  serve({
    "/api/owner/page": [page(), page()],
    "/api/owner/settings": [saved({ label_b: "[PARTNER_C]", default_lang: "vi" })],
  });
  owner();
  await openSettings();
  await rename("settings-label_b", "  [PARTNER_C] ");
  await userEvent.click(byId("settings-lang-vi"));
  expect(text("names-status")).toContain("Changes not saved");
  expect(byId("save-timezone").getAttribute("aria-disabled")).toBe("true"); // the other panels stay clean
  await userEvent.click(byId("save-names"));
  await expect.poll(status).toContain("Saved");
  expect(to("/api/owner/settings")[0].body).toEqual({
    panel: "names",
    base: { label_b: "[PARTNER_B]", default_lang: "en" },
    fields: { label_b: "[PARTNER_C]", default_lang: "vi" },
    request_id: expect.stringMatching(UUID),
  });
  expect(text("names-status")).not.toContain("Changes not saved");
  expect(byId("save-names").getAttribute("aria-disabled")).toBe("true");
});

test("a name the shared rule refuses shows its error on the field and sends nothing", async () => {
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  await rename("settings-label_a", "");
  await userEvent.click(byId("save-names"));
  await focused("settings-label_a");
  expect(described("settings-label_a")).toContain("Enter a name.");
  expect(byId("settings-label_a").getAttribute("aria-invalid")).toBe("true");
  expect(to("/api/owner/settings")).toHaveLength(0);
});

test("the server's refusals land on their fields: names, zone and default language", async () => {
  serve({
    "/api/owner/page": [page(), page()],
    "/api/owner/settings": [
      { status: 400, body: { error: "invalid_name", fields: { label_a: "characters" } } },
      { status: 400, body: { error: "invalid_timezone" } },
      { status: 400, body: { error: "wording_incomplete" } },
    ],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("settings-label_a");
  expect(described("settings-label_a")).toContain("Remove control or bidirectional characters.");
  expect(value("settings-label_a")).toBe("[PARTNER_X]"); // the draft stays

  await userEvent.selectOptions(byId("settings-timezone"), "Europe/Paris");
  await userEvent.click(byId("save-timezone"));
  await focused("settings-timezone");
  expect(described("settings-timezone")).toContain("The server refused this time zone. Choose another time zone.");

  await rename("settings-label_a", "[PARTNER_A]");
  await userEvent.click(byId("settings-lang-vi"));
  await userEvent.click(byId("save-names"));
  await focused("settings-lang-vi");
  expect(described("settings-lang-vi")).toContain("Complete and publish the wording in this language");
  expect(checked("settings-lang-vi")).toBe(true);
});

test("No suggestion sends null; a reply showing another value says the save was superseded", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [saved({ theme: "c_cozy" })] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-none"));
  await userEvent.click(byId("save-theme"));
  await expect.poll(status).toContain("Your save went through, but these settings were changed again");
  expect(to("/api/owner/settings")[0].body).toMatchObject({ panel: "theme", base: { theme: "a_dreamy" }, fields: { theme: null } });
  expect(checked("settings-theme-c_cozy")).toBe(true);
});

test("a conflict offers Reload, which clears only that panel's edits and keeps another panel's draft", async () => {
  const reread = later();
  serve({
    "/api/owner/page": [page(), page(), reread.reply],
    "/api/owner/settings": [{ status: 409, body: { error: "conflict" } }],
  });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-d_elegant")); // the other panel's draft survives
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("reload-names");
  expect(text("names-status")).toContain("This page changed in another tab or session.");
  expect(described("reload-names")).toContain("Reload clears unsaved changes in this panel.");
  expect(has("save-names")).toBe(false);
  await userEvent.click(byId("reload-names"));
  await expect.poll(() => text("reload-names")).toContain("Reloading the saved settings…");
  reread.release(page({ label_a: "[PARTNER_E]" }));
  await expect.poll(() => value("settings-label_a")).toBe("[PARTNER_E]");
  await expect.poll(status).toContain("Saved settings reloaded.");
  await focused("settings-label_a");
  expect(checked("settings-theme-d_elegant")).toBe(true);
  expect(text("theme-status")).toContain("Changes not saved");
});

test("an unconfirmed save locks the other panels' Save and Try again repeats the same request", async () => {
  const retried = later();
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": ["network", retried.reply] });
  owner();
  await openSettings();
  await userEvent.selectOptions(byId("settings-timezone"), "Europe/Paris");
  await userEvent.click(byId("settings-theme-none"));
  await userEvent.click(byId("save-timezone"));
  await focused("retry-timezone");
  expect(text("timezone-status")).toContain("We couldn't confirm the save.");
  expect(byId("save-theme").getAttribute("aria-disabled")).toBe("true");
  expect(described("save-theme")).toContain("Wait for the other save to finish.");
  await userEvent.click(byId("retry-timezone"));
  retried.release(saved({ timezone: "Europe/Paris" }));
  await expect.poll(status).toContain("Saved");
  const [first, second] = to("/api/owner/settings");
  expect(second.body).toEqual(first.body);
});

test("401 keeps the save and repeats it after signing in; 403 drops the drafts and offers Log out", async () => {
  serve({
    "/api/owner/page": [page(), page()],
    "/api/owner/settings": [{ status: 401 }, saved({ label_a: "[PARTNER_X]" }), { status: 403 }],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await shown("settings-signin");
  expect(byId("settings-signin").getAttribute("href")).toBe("/login?next=%2Fapp");
  await userEvent.click(byId("retry-names"));
  await expect.poll(status).toContain("Saved");
  await focused("save-names"); // the sign-in screen's Try again is gone (re-review 1)
  const [first, second] = to("/api/owner/settings");
  expect(second.body).toEqual(first.body);

  await userEvent.click(byId("settings-theme-none"));
  await userEvent.click(byId("save-theme"));
  await focused("settings-logout");
  expect(text("settings-error")).toContain("Access is no longer available.");
});

test("a page whose setup is not finished offers Open setup", async () => {
  serve({ "/api/owner/page": [page(), page({ setup_completed: false })] });
  owner();
  await openSettings();
  await focused("settings-setup");
  expect(text("settings-setup-message")).toContain("Finish setup first.");
});

test("a saved zone the browser rejects shows as saved and unavailable beside the empty option", async () => {
  serve({ "/api/owner/page": [page({ timezone: "Not/A_Zone" }), page({ timezone: "Not/A_Zone" })] });
  owner();
  await openSettings();
  expect(value("settings-timezone")).toBe("");
  expect(text("settings-zone-saved")).toContain("Saved: Not/A_Zone (not available)");
  expect(described("settings-timezone")).toContain("Saved zone is unavailable. Choose a time zone.");
  expect(byId("save-timezone").getAttribute("aria-disabled")).toBe("true");
});

test("Back with unsaved edits asks first (Stay focused, Escape returns to Back); a pending save warns it may still apply", async () => {
  const held = later();
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [held.reply] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-b_cosmic"));
  await userEvent.click(byId("settings-back"));
  await focused("dialog-cancel");
  expect(text("settings-dialog")).toContain("Discard unsaved changes?");
  await userEvent.keyboard("{Escape}");
  await focused("settings-back");
  await userEvent.click(byId("save-theme"));
  await userEvent.click(byId("settings-back"));
  await focused("dialog-cancel");
  expect(text("settings-dialog")).toContain("Leave while a save is pending?");
  expect(text("settings-dialog")).toContain("The save already sent may still take effect.");
  held.release(saved({ theme: "b_cosmic" }));
  await expect.poll(() => text("settings-dialog")).toContain("Your changes were saved.");
  expect(text("settings-dialog")).toContain("Leave Settings?"); // nothing is left to discard (review 6)
  expect(text("dialog-act")).toContain("Leave");
});

// Review round 1 (fresh-context reviewer): the state rules of CHECKS "Build contract" and the focus table.
test("an edit made while its save runs stays a draft against the new saved value", async () => {
  const held = later();
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [held.reply] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-b_cosmic"));
  await userEvent.click(byId("save-theme"));
  await userEvent.click(byId("settings-theme-a_dreamy")); // back to the old saved value while B is on its way
  held.release(saved({ theme: "b_cosmic" }));
  await expect.poll(status).toContain("Saved");
  expect(checked("settings-theme-a_dreamy")).toBe(true);
  expect(text("theme-status")).toContain("Changes not saved");
  expect(byId("save-theme").getAttribute("aria-disabled")).toBeNull();
});

test("a space typed after a saved name stays in the field", async () => {
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  await userEvent.type(byId("settings-label_a"), " Lee");
  expect(value("settings-label_a")).toBe("[PARTNER_A] Lee");
});

test("a save that shows another panel changed elsewhere puts it in Conflict; choosing the new saved name clears it", async () => {
  serve({
    "/api/owner/page": [page(), page()],
    "/api/owner/settings": [saved({ theme: "c_cozy", label_a: "[PARTNER_Z]" }), saved({ default_lang: "vi", label_a: "[PARTNER_Z]" })],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("settings-lang-vi"));
  await userEvent.click(byId("settings-theme-c_cozy"));
  await userEvent.click(byId("save-theme"));
  await expect.poll(status).toContain("Suggested theme");
  expect(status()).toContain("Saved");
  expect(status()).toContain("This page changed in another tab or session."); // the newly conflicted panel is announced
  expect(has("reload-names")).toBe(true);
  expect(has("save-names")).toBe(false);
  await rename("settings-label_a", "[PARTNER_Z]");
  await shown("save-names");
  await userEvent.click(byId("save-names"));
  await expect.poll(() => to("/api/owner/settings")).toHaveLength(2);
  expect(to("/api/owner/settings")[1].body).toMatchObject({ panel: "names", base: { default_lang: "en" }, fields: { default_lang: "vi" } });
});

test("a refusal that does not match the panel or its fields, or a 200 without a complete finished page, stays unconfirmed", async () => {
  const noVersion: Record<string, unknown> = snapshot({ label_a: "[PARTNER_X]" });
  delete noVersion.version;
  serve({
    "/api/owner/page": [page(), page()],
    "/api/owner/settings": [
      { status: 400, body: { error: "invalid_timezone" } },
      { status: 400, body: { error: "invalid_name", fields: { label_b: "characters" } } },
      ok({ page: snapshot({ label_a: "[PARTNER_X]", setup_completed: false }) }),
      ok({ page: noVersion }),
    ],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  for (let n = 1; n <= 4; n++) {
    await focused(`retry-names`);
    await expect.poll(() => to("/api/owner/settings")).toHaveLength(n);
    await expect.poll(() => text("names-status")).toContain("We couldn't confirm the save.");
    if (n < 4) await userEvent.click(byId("retry-names"));
  }
  expect(value("settings-label_a")).toBe("[PARTNER_X]");
});

test("a save answered setup-not-finished offers Open setup", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [{ status: 409, body: { error: "setup_not_finished" } }] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-none"));
  await userEvent.click(byId("save-theme"));
  await focused("settings-setup");
});

test("a result for one panel keeps focus where the owner is working in another and is announced", async () => {
  const held = later();
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [held.reply] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-none"));
  await userEvent.click(byId("save-theme"));
  await userEvent.click(byId("settings-label_a"));
  held.release("network");
  await expect.poll(status).toContain("We couldn't confirm the save.");
  expect(document.activeElement?.id).toBe("settings-label_a");
});

test("a failed Reload keeps a Try again in its panel that reads the saved values again", async () => {
  serve({
    "/api/owner/page": [page(), page(), { status: 503 }, page({ label_a: "[PARTNER_E]" })],
    "/api/owner/settings": [{ status: 409, body: { error: "conflict" } }],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("reload-names");
  await userEvent.click(byId("reload-names"));
  await expect.poll(() => text("reload-names")).toContain("Try again");
  expect(described("reload-names")).toContain("Try again reads the saved values again.");
  expect(has("save-timezone")).toBe(true); // the other panels stay
  await focused("reload-names");
  await userEvent.click(byId("reload-names"));
  await expect.poll(() => value("settings-label_a")).toBe("[PARTNER_E]");
});

test("going offline during Reload releases it; reconnecting reads that panel again", async () => {
  const abandoned = later();
  serve({
    "/api/owner/page": [page(), page(), abandoned.reply, page({ label_a: "[PARTNER_E]" })],
    "/api/owner/settings": [{ status: 409, body: { error: "conflict" } }],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("reload-names");
  await userEvent.click(byId("reload-names"));
  offline(true);
  await expect.poll(() => text("reload-names")).toContain("Try again");
  abandoned.release(page({ label_a: "[PARTNER_OLD]" })); // the released read's answer is stale
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(value("settings-label_a")).toBe("[PARTNER_X]");
  expect(text("reload-names")).toContain("Try again");
  offline(false);
  await expect.poll(() => value("settings-label_a")).toBe("[PARTNER_E]");
});

test("Try again before signing in keeps focus and says to sign in first", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [{ status: 401 }, { status: 401 }] });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await shown("retry-names");
  await userEvent.click(byId("retry-names"));
  await expect.poll(status).toContain("Sign in again first.");
  await focused("retry-names");
});

test("a wording refusal shows again when the refused language is chosen again", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [{ status: 400, body: { error: "wording_incomplete" } }] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-lang-vi"));
  await userEvent.click(byId("save-names"));
  await focused("settings-lang-vi");
  await userEvent.click(byId("settings-lang-en"));
  expect(described("settings-lang-en")).not.toContain("Complete and publish");
  await userEvent.click(byId("settings-lang-vi"));
  expect(described("settings-lang-vi")).toContain("Complete and publish the wording in this language");
  // The refusal links to O18 on the refused language, in a new tab (owner UI O19 "Saves"; editable wording §4).
  const link = byId<HTMLAnchorElement>("settings-wording");
  expect(link.getAttribute("href")).toBe("/app/wording?lang=vi");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.textContent).toContain("Words for your guests");
  expect(link.textContent).toContain("opens in a new tab");
  expect(described("settings-lang-vi")).toContain("Words for your guests");
});

test("Settings opens O18 Wording as a view; its Back returns to Settings and to the control that opened it", async () => {
  const copy = {
    draft_rev: 1, published_rev: 1, published_at: "2026-01-01T00:00:00Z", default_lang: "en", label_a: "[PARTNER_A]", label_b: "[PARTNER_B]",
    keys: [{ key: "wishes.button", group: "wishes", max: 24, allowed: [], required: [], example: { en: "Write to us", vi: "Viết cho tụi mình" } }],
    fields: { "wishes.button": { en: { draft: "Write to us", published: "Write to us", version: 1 }, vi: { draft: "Viết cho tụi mình", published: "Viết cho tụi mình", version: 1 } } },
  };
  serve({ "/api/owner/page": [page(), page(), page()], "/api/owner/copy/get": [ok({ copy })] });
  owner();
  await openSettings();
  expect(text("wording-panel")).toContain("Edit the words guests see on your page.");
  await userEvent.click(byId("settings-wording-open"));
  await focused("wording-title");
  await shown("wishes.button-en");
  expect(text("wording-title")).toContain("Wording");
  await userEvent.click(byId("wording-back"));
  await focused("settings-wording-open");
  expect(to("/api/owner/page")).toHaveLength(3); // Settings reads again on return
});

test("the saved-values echo isolates each name", async () => {
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-lang-vi"));
  const isolate = (name: string) => String.fromCharCode(0x2068) + name + String.fromCharCode(0x2069);
  expect(text("names-status")).toContain(`${isolate("[PARTNER_A]")}, ${isolate("[PARTNER_B]")}`);
});

test("O2's Change is named Change settings; Back offline shows the accepted settings as Last known", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [saved({ theme: "c_cozy" })] });
  owner();
  await shown("settings-change");
  expect(text("settings-change").replace(/\s+/g, " ").trim()).toBe("Change settings");
  await openSettings();
  await userEvent.click(byId("settings-theme-c_cozy"));
  await userEvent.click(byId("save-theme"));
  await expect.poll(status).toContain("Saved");
  offline(true);
  await userEvent.click(byId("settings-back"));
  await shown("settings-card");
  await focused("settings-card-title"); // Change is disabled offline (re-review 3)
  expect(text("settings-card")).toContain("C Cozy");
  expect(text("settings-card")).toContain("Last known");
});

test("offline: Save waits for the connection", async () => {
  serve({ "/api/owner/page": [page(), page()] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-c_cozy"));
  offline(true);
  await expect.poll(() => byId("save-theme").getAttribute("aria-disabled")).toBe("true");
  expect(described("save-theme")).toContain("Reconnect to save changes.");
});

test("a rejected saved zone counts the O2 Home card in UTC and says so", async () => {
  serve({
    "/api/owner/page": [page({ timezone: "Not/A_Zone" })],
    "/api/owner/home/get": [ok({ home: { timezone: "Not/A_Zone", published: { start_date: "2020-01-01" }, unpublished_changes: false } })],
  });
  owner();
  await expect.poll(() => text("home-card")).toMatch(/Day \d+ together \(UTC\)/);
});

test("a second press on the sign-in screen's Try again sends nothing while the repeat runs", async () => {
  const held = later();
  serve({ "/api/owner/page": [page(), page()], "/api/owner/settings": [{ status: 401 }, held.reply] });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await shown("retry-names");
  await userEvent.click(byId("retry-names"));
  expect(byId("retry-names").getAttribute("aria-disabled")).toBe("true");
  byId("retry-names").click(); // a DOM click: Playwright itself refuses an aria-disabled control
  expect(to("/api/owner/settings")).toHaveLength(2);
  held.release(saved({ label_a: "[PARTNER_X]" }));
  await expect.poll(status).toContain("Saved");
  expect(to("/api/owner/settings")).toHaveLength(2);
});

test("a Reload that meets a 401 reads that panel again after signing in", async () => {
  serve({
    "/api/owner/page": [page(), page(), { status: 401 }, page({ label_a: "[PARTNER_E]" })],
    "/api/owner/settings": [{ status: 409, body: { error: "conflict" } }],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("reload-names");
  await userEvent.click(byId("reload-names"));
  await focused("settings-signin");
  await userEvent.click(byId("settings-retry"));
  await expect.poll(() => value("settings-label_a")).toBe("[PARTNER_E]");
  await focused("settings-label_a");
});

test("a Reload answered with no page after an accepted one is access lost", async () => {
  serve({
    "/api/owner/page": [page(), page(), ok({ page: null, drafts: null })],
    "/api/owner/settings": [{ status: 409, body: { error: "conflict" } }],
  });
  owner();
  await openSettings();
  await rename("settings-label_a", "[PARTNER_X]");
  await userEvent.click(byId("save-names"));
  await focused("reload-names");
  await userEvent.click(byId("reload-names"));
  await focused("settings-logout");
  expect(text("settings-error")).toContain("Access is no longer available.");
});

// T3.10: the Email panel opens O14 as a view of /app (`.design/email/`); Back returns to Settings, to Open.
const EMAIL = {
  ready: false, address: "owner@example.test", reminder_lead_days: 7, digest_enabled: true, version: 1, sent_today: 0, daily_cap: 90,
  sends: [{ template: "reminder", status: "sent", attempts: 1, created_at: "2000-01-02T23:30:00Z", sent_at: "2000-01-02T23:31:00Z" }],
  subscribers: { notify: false, active: 0, cap: 50, last_digest_at: null }, // T3.7
};

test("the Email panel opens O14 Email; its history uses the page's zone and Back returns to Settings and to Open", async () => {
  serve({ "/api/owner/page": [page(), page(), page()], "/api/owner/email/get": [ok({ email: EMAIL })] });
  owner();
  await openSettings();
  expect(text("email-panel")).toContain("Manage reminders, wish digests, and test emails.");
  expect(text("settings-email-open")).toContain("Open");
  expect(byId("settings-email-open").getAttribute("aria-labelledby")).toBe("settings-email-open email-panel-heading");
  await userEvent.click(byId("settings-email-open"));
  await focused("email-title");
  await shown("email-lead");
  expect(text("email-title")).toContain("Email");
  expect(text("email-readiness")).toContain("Email isn’t set up yet.");
  expect(text("email-history")).toContain(zoneFormat("2000-01-02T23:31:00Z", "Asia/Ho_Chi_Minh", "en", { dateStyle: "medium", timeStyle: "short" }));
  expect(text("email-back")).toContain("Settings");
  await userEvent.click(byId("email-back"));
  await focused("settings-email-open");
  expect(to("/api/owner/page")).toHaveLength(3); // Settings reads again on return
});

test("Open Email with unsaved Settings edits asks first: Stay keeps them, Discard opens O14", async () => {
  serve({ "/api/owner/page": [page(), page()], "/api/owner/email/get": [ok({ email: EMAIL })] });
  owner();
  await openSettings();
  await userEvent.click(byId("settings-theme-b_cosmic"));
  await userEvent.click(byId("settings-email-open"));
  await focused("dialog-cancel");
  await userEvent.click(byId("dialog-cancel"));
  await focused("settings-email-open");
  expect(checked("settings-theme-b_cosmic")).toBe(true);
  expect(to("/api/owner/email/get")).toHaveLength(0);
  await userEvent.click(byId("settings-email-open"));
  await userEvent.click(byId("dialog-act"));
  await focused("email-title");
  expect(to("/api/owner/email/get")).toHaveLength(1);
});

// T3.6a: the Registered guests panel opens O15 (`.design/members/`); O15 opens O16 and back; Remove account in O16 opens
// O15 at that Member; each return to O16 reads it again. Synthetic UUIDs and placeholder names only.
const GUEST_ID = "00000000-0000-4000-8000-000000000001";
const CODE_ID = "00000000-0000-4000-8000-000000000101";
const GUEST = { user_id: GUEST_ID, display_name: "[GUEST_1]", created_at: "2000-01-02T23:30:00Z" };
const members = (accounts: (typeof GUEST)[]) => ok({ members: { cap: 50, used: accounts.length, deletions_failing: 0, email_ready: false, accounts, subscribers: [], subscriber_cap: 50 } });
const invites = (member: string | null) =>
  ok({
    invites: {
      cap: 50, used: member ? 1 : 0, email_ready: false,
      codes: [{ id: CODE_ID, label: "[LABEL_1]", state: "redeemed", created_at: "2000-01-01T00:00:00Z", expires_at: null, reserved_until: null, redeemed_at: "2000-01-02T23:30:00Z", member_user_id: member }],
    },
  });

test("the Registered guests panel opens O15; Remove account in O16 removes in O15; O16 reads again; Back returns to O15's Invite codes, then to Settings and Open", async () => {
  serve({
    "/api/owner/page": [page(), page(), page()],
    "/api/owner/members/get": [members([GUEST]), members([GUEST]), members([])],
    "/api/owner/members/remove": [ok({ members: { cap: 50, used: 0, deletions_failing: 0, email_ready: false, accounts: [] }, removed: 1 })],
    "/api/owner/invites/get": [invites(GUEST_ID), invites(null)],
  });
  owner();
  await openSettings();
  expect(text("members-panel")).toContain("Registered guests");
  expect(text("members-panel")).toContain("Manage guest accounts and invite codes.");
  expect(text("settings-members-open")).toContain("Open");
  expect(byId("settings-members-open").getAttribute("aria-labelledby")).toBe("settings-members-open members-panel-heading");
  expect(described("settings-members-open")).toContain("Manage guest accounts and invite codes.");
  await userEvent.click(byId("settings-members-open"));
  await focused("members-title");
  await shown(`members-row-${GUEST_ID}`);
  expect(text(`members-date-${GUEST_ID}`)).toContain(zoneFormat(GUEST.created_at, "Asia/Ho_Chi_Minh", "en", { dateStyle: "medium", timeStyle: "short" }));
  await userEvent.click(byId("members-invites"));
  await focused("invites-title");
  await shown(`invites-remove-${CODE_ID}`);
  await userEvent.click(byId(`invites-remove-${CODE_ID}`));
  await focused(`members-remove-${GUEST_ID}`);
  await userEvent.click(byId(`members-remove-${GUEST_ID}`));
  await userEvent.click(byId("members-submit"));
  await shown("members-empty");
  expect(to("/api/owner/members/remove").map((c) => c.body)).toEqual([{ user_ids: [GUEST_ID] }]);
  await userEvent.click(byId("members-invites"));
  await shown(`invites-row-${CODE_ID}`);
  expect(text(`invites-state-${CODE_ID}`)).toContain("Redeemed");
  expect(has(`invites-remove-${CODE_ID}`)).toBe(false);
  await userEvent.click(byId("invites-back"));
  await focused("members-invites");
  await userEvent.click(byId("members-back"));
  await focused("settings-members-open");
  expect(to("/api/owner/invites/get")).toHaveLength(2);
  expect(to("/api/owner/members/get")).toHaveLength(3);
});

test("T3.9b: the O2 Zodiac card opens Z1; Back returns focus to Manage Zodiac", async () => {
  const empty = (slot: number) => ({ slot, label: `[PARTNER_${slot === 1 ? "A" : "B"}]`, version: null, birth: null, unavailable: false, lunar: null, changed: false });
  serve({ "/api/owner/page": [page(), page()], "/api/owner/zodiac/get": [ok({ zodiac: { default_system: "western", published_at: null, partners: [empty(1), empty(2)] } })] });
  owner();
  await shown("zodiac-open");
  expect(text("zodiac-card")).toContain("Zodiac");
  await userEvent.click(byId("zodiac-open"));
  await focused("zodiac-title");
  await shown("zodiac-1-date");
  await userEvent.click(byId("zodiac-back"));
  await focused("zodiac-open");
});
