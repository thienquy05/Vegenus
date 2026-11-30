import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { usageDate } from "@/lib/usage";
import { EmailView } from "./email-view";
import { useOnline } from "./parts";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// O14 Email in a real browser (`.design/email/` boards, CHECKS "Carried to build"). fetch is a small fake of the three
// email routes holding what owner_email_get, owner_email_save and the test send do: the versioned settings, today's
// slots against the cap, the newest 20 sends and the 3-a-day test limit. Placeholder address only.
type Send = { template: "reminder" | "wish_digest" | "test"; status: "queued" | "sent" | "failed" | "suppressed"; attempts: number; created_at: string; sent_at: string | null };
type Srv = {
  ready: boolean; address: string; reminder_lead_days: number; digest_enabled: boolean; version: number; sent_today: number; daily_cap: number;
  sends: Send[]; tests: number; outcome: Send["status"]; lose: boolean;
  notify: boolean; active: number; last_digest_at: string | null; // T3.7: the subscriber part of the snapshot
};
const ZONE = "Asia/Ho_Chi_Minh";
const DAY = Date.UTC(2000, 0, 3);
const iso = (ms: number) => new Date(ms).toISOString();
// 21 sends, newest first: the read answers the newest 20.
const HISTORY: Send[] = [
  { template: "test", status: "sent", attempts: 1, created_at: iso(DAY + 3_600_000), sent_at: iso(DAY + 3_660_000) },
  { template: "wish_digest", status: "queued", attempts: 1, created_at: iso(DAY), sent_at: null },
  { template: "reminder", status: "failed", attempts: 2, created_at: iso(DAY - 60_000), sent_at: null },
  { template: "reminder", status: "suppressed", attempts: 0, created_at: iso(DAY - 120_000), sent_at: null },
  ...Array.from({ length: 17 }, (_, i): Send => ({ template: "reminder", status: "sent", attempts: 1, created_at: iso(DAY - (i + 1) * 86_400_000), sent_at: iso(DAY - (i + 1) * 86_400_000 + 60_000) })),
];

let srv: Srv;
function readEmail() {
  const { ready, address, reminder_lead_days, digest_enabled, version, sent_today, daily_cap, sends, notify, active, last_digest_at } = srv;
  const subscribers = { notify, active, cap: 50, last_digest_at };
  return { status: 200, body: { email: { ready, address, reminder_lead_days, digest_enabled, version, sent_today, daily_cap, sends: sends.slice(0, 20), subscribers } } };
}
// A stale version whose saved values already equal the sent ones is a retry of a committed save (owner_email_save).
function saveEmail(body: { reminder_lead_days: number; digest_enabled: boolean; version: number; notify_subscribers?: boolean }) {
  const lead = body.reminder_lead_days;
  if (!Number.isInteger(lead) || lead < 1 || lead > 30 || typeof body.digest_enabled !== "boolean") return { status: 400, body: null };
  const notify = body.notify_subscribers ?? srv.notify;
  const same = srv.reminder_lead_days === lead && srv.digest_enabled === body.digest_enabled && srv.notify === notify;
  if (body.version !== srv.version && !same) return { status: 409, body: { error: "conflict" } };
  if (!same) Object.assign(srv, { reminder_lead_days: lead, digest_enabled: body.digest_enabled, notify, version: srv.version + 1 });
  if (srv.lose) {
    srv.lose = false;
    return { status: 503, body: null };
  }
  return readEmail();
}
function testEmail() {
  if (!srv.ready) return { status: 200, body: { status: "not_ready" } };
  if (srv.tests >= 3) return { status: 429, body: { error: "rate_limited", retry_after: 3670 } };
  if (srv.sent_today >= srv.daily_cap) return { status: 200, body: { status: "cap_reached" } };
  const status = srv.outcome;
  const at = iso(DAY + 7_200_000 + srv.tests * 60_000);
  srv.sends.unshift({ template: "test", status, attempts: status === "suppressed" ? 0 : 1, created_at: at, sent_at: status === "sent" ? at : null });
  if (status === "sent" || status === "queued") srv.sent_today++;
  srv.tests++;
  return { status: 200, body: { status } };
}
// Another session's save.
function elsewhere(lead: number, digest: boolean) {
  Object.assign(srv, { reminder_lead_days: lead, digest_enabled: digest, version: srv.version + 1 });
}

type Reply = { status: number; body?: unknown } | "network";
let sent: { url: string; body: Record<string, unknown> }[] = [];
let overrides: Record<string, Reply[]> = {};
let gates: Record<string, Promise<void>[]> = {};
function serve(more: Partial<Srv> = {}) {
  srv = { ready: true, address: "owner@example.test", reminder_lead_days: 7, digest_enabled: true, version: 1, sent_today: 2, daily_cap: 90, sends: HISTORY.map((r) => ({ ...r })), tests: 0, outcome: "sent", lose: false, notify: false, active: 2, last_digest_at: null, ...more };
  sent = [];
  overrides = {};
  gates = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      const gate = gates[url]?.shift();
      if (gate) await gate;
      const reply =
        overrides[url]?.shift() ??
        (url === "/api/owner/email/get" ? readEmail() : url === "/api/owner/email" ? saveEmail(body) : url === "/api/owner/email/test" ? testEmail() : undefined);
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const answer = (url: string, ...replies: Reply[]) => (overrides[url] = [...(overrides[url] ?? []), ...replies]);
function hold(url: string) {
  let release!: () => void;
  (gates[url] ??= []).push(new Promise<void>((resolve) => (release = resolve)));
  return release;
}
const to = (url: string) => sent.filter((c) => c.url === url);
const READ = "/api/owner/email/get";
const SAVE = "/api/owner/email";
const TEST = "/api/owner/email/test";

let root: Root | null = null;
let host: HTMLElement | undefined;
function cleanup() {
  root?.unmount();
  root = null;
  host?.remove();
  host = undefined;
}
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { onLine?: boolean }).onLine;
  document.documentElement.style.fontSize = "";
  await page.viewport(414, 896);
});
function mount() {
  const onBack = vi.fn();
  const onSetup = vi.fn();
  function Harness() {
    const online = useOnline();
    return createElement(EmailView, { offline: !online, zone: ZONE, onBack, onSetup });
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Harness));
  return { onBack, onSetup };
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => host!.querySelector<T>(`#${CSS.escape(id)}`)!;
const has = (id: string) => !!host!.querySelector(`#${CSS.escape(id)}`);
const shown = (id: string) => expect.poll(() => has(id)).toBe(true);
const focused = (id: string) => expect.poll(() => document.activeElement?.id).toBe(id);
const value = (id: string) => byId<HTMLInputElement>(id).value;
const text = (id: string) => (has(id) ? (byId(id).textContent ?? "") : "");
const disabled = (id: string) => byId(id).getAttribute("aria-disabled") === "true";
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => (has(d) ? text(d) : "")).join(" ");
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
async function ready() {
  const props = mount();
  await shown("email-lead");
  return props;
}
async function edit(lead: string, digest?: boolean) {
  await userEvent.fill(byId("email-lead"), lead);
  if (digest !== undefined && byId<HTMLInputElement>("email-digest").checked !== digest) await userEvent.click(byId("email-digest"));
}
const result = () => text("email-test-result");
const rows = () => [...host!.querySelectorAll("#email-history li")];

test("not set up yet: one read draws the notice, the settings, the address, Send test waiting with its reason and an empty history", async () => {
  serve({ ready: false, sends: [], sent_today: 0 });
  await ready();
  await focused("email-title");
  expect(sent).toEqual([{ url: READ, body: {} }]);
  expect(text("email-readiness")).toContain("Email isn’t set up yet.");
  expect(text("email-readiness")).toContain("You can save these settings now. They’ll apply once email is set up.");
  expect(value("email-lead")).toBe("7");
  expect(byId("email-lead").getAttribute("min")).toBe("1");
  expect(byId("email-lead").getAttribute("max")).toBe("30");
  expect(described("email-lead")).toContain("Enter 1 to 30 days.");
  expect(byId<HTMLInputElement>("email-digest").checked).toBe(true);
  expect(described("email-digest")).toContain("At most once a day");
  expect(text("email-address")).toBe("owner@example.test");
  expect(disabled("email-save")).toBe(true);
  expect(disabled("email-test")).toBe(true);
  expect(described("email-test")).toContain("Send test is unavailable until email is set up.");
  byId("email-test").click(); // aria-disabled: Playwright's click would wait for it
  expect(to(TEST)).toHaveLength(0);
  expect(text("email-history")).toContain("No sends yet.");
  expect(text("email-quota")).toContain("Used today: 0 of 90");
  expect(text("email-history")).toContain("reset daily (UTC)");
  expect(rows()).toHaveLength(0);
});

test("ready with mixed history: newest first, the newest 20, the page's zone, each status explained, no address in the list", async () => {
  serve();
  await ready();
  expect(has("email-readiness")).toBe(false);
  expect(disabled("email-test")).toBe(false);
  expect(text("email-quota")).toContain("Used today: 2 of 90");
  const list = rows();
  expect(list).toHaveLength(20);
  expect(list[0].textContent).toContain("Test email");
  expect(list[0].textContent).toContain("Accepted by provider");
  expect(list[0].textContent).toContain("Attempts: 1");
  expect(list[0].querySelector("time")?.getAttribute("datetime")).toBe(HISTORY[0].sent_at);
  expect(list[0].textContent).toContain(usageDate(HISTORY[0].sent_at!, ZONE, "en"));
  expect(list[0].textContent).toContain(usageDate(HISTORY[0].sent_at!, ZONE, "vi"));
  expect(list[1].textContent).toContain("New-wish digest");
  expect(list[1].textContent).toContain("Queued");
  expect(list[1].textContent).toContain(usageDate(HISTORY[1].created_at, ZONE, "en")); // no send time: created
  expect(list[2].textContent).toContain("Failed");
  expect(list[2].textContent).toContain("Attempts: 2");
  expect(list[2].textContent).toContain("The email service didn’t confirm acceptance.");
  expect(list[3].textContent).toContain("Blocked");
  expect(list[3].textContent).toContain("bounced or was reported as spam");
  expect(list[19].querySelector("time")?.getAttribute("datetime")).toBe(HISTORY[19].sent_at);
  expect(text("email-history")).not.toContain("owner@example.test");
});

test("Save sends both settings with the base version while mail is not set up; saved values and Changes not saved stay visible while saving", async () => {
  serve({ ready: false, sends: [] });
  await ready();
  await edit("10", false);
  expect(text("email-save-status")).toContain("Changes not saved");
  expect(text("email-save-status")).toContain("Saved values: 7 days before · Digest on");
  expect(disabled("email-save")).toBe(false);
  const release = hold(SAVE);
  await userEvent.click(byId("email-save"));
  await focused("email-save");
  expect(text("email-save-status")).toContain("Saving…");
  expect(text("email-save-status")).toContain("Changes not saved");
  expect(text("email-save-status")).toContain("Saved values: 7 days before · Digest on");
  expect(byId<HTMLInputElement>("email-lead").disabled).toBe(true);
  expect(disabled("email-save")).toBe(true);
  byId("email-save").click();
  release();
  await expect.poll(() => text("email-save-status")).toContain("Saved / Đã lưu");
  expect(to(SAVE).map((c) => c.body)).toEqual([{ reminder_lead_days: 10, digest_enabled: false, notify_subscribers: false, version: 1 }]);
  expect(srv.version).toBe(2);
  expect(text("email-save-status")).not.toContain("Changes not saved");
  expect(disabled("email-save")).toBe(true);
  await focused("email-save");
  await edit("11");
  expect(text("email-save-status")).not.toContain("Saved /");
  expect(text("email-save-status")).toContain("Saved values: 10 days before · Digest off");
});

test("a saved lead of 1 day reads in the singular", async () => {
  serve({ reminder_lead_days: 1 });
  await ready();
  await edit("2");
  expect(text("email-save-status")).toContain("Saved values: 1 day before · Digest on");
});

test("a Save answer draws the whole snapshot (readiness, quota, history) and keeps focus; Save never touches the mounted test result", async () => {
  serve();
  await ready();
  await userEvent.click(byId("email-test"));
  await expect.poll(result).toContain("The email service accepted the test.");
  await expect.poll(() => text("email-quota")).toContain("Used today: 3 of 90");
  const region = byId("email-test-result");
  const said = region.innerHTML;
  const changes: MutationRecord[] = [];
  const watch = new MutationObserver((list) => changes.push(...list));
  watch.observe(region, { childList: true, subtree: true, characterData: true, attributes: true });
  await edit("12");
  answer(SAVE, { status: 503 });
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("We couldn’t confirm the save. Your changes are still here.");
  expect(text("email-save")).toContain("Try again");
  expect(value("email-lead")).toBe("12");
  const after = { ...readEmail().body.email, ready: false, reminder_lead_days: 12, version: 2, sent_today: 5, sends: [{ template: "reminder", status: "failed", attempts: 2, created_at: iso(DAY + 9_000_000), sent_at: null }] };
  answer(SAVE, { status: 200, body: { email: after } });
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("Saved / Đã lưu");
  await focused("email-save");
  expect(text("email-readiness")).toContain("Email isn’t set up yet.");
  expect(described("email-test")).toContain("Send test is unavailable until email is set up.");
  expect(disabled("email-test")).toBe(true);
  expect(text("email-quota")).toContain("Used today: 5 of 90");
  expect(rows()).toHaveLength(1);
  expect(value("email-lead")).toBe("12");
  watch.disconnect();
  expect(changes).toHaveLength(0);
  expect(byId("email-test-result")).toBe(region);
  expect(region.innerHTML).toBe(said);
});

test("Send test racing another session's save: the draft keeps base version 1, the conflict shows, no save goes while conflicted, Reload adopts version 2", async () => {
  serve();
  await ready();
  await edit("10");
  const release = hold(TEST);
  await userEvent.click(byId("email-test"));
  await focused("email-test");
  expect(result()).toContain("Sending test…");
  expect(disabled("email-test")).toBe(true);
  expect(disabled("email-save")).toBe(true);
  byId("email-save").click();
  expect(to(SAVE)).toHaveLength(0);
  elsewhere(14, false);
  release();
  await expect.poll(result).toContain("The email service accepted the test.");
  await expect.poll(() => text("email-save-status")).toContain("This page changed in another tab or session.");
  await focused("email-test");
  expect(has("email-save")).toBe(false);
  expect(text("email-reload-help")).toContain("Reload clears unsaved changes");
  expect(value("email-lead")).toBe("10");
  byId("email-lead").focus();
  await userEvent.keyboard("{Enter}");
  expect(to(SAVE)).toHaveLength(0);
  await userEvent.click(byId("email-reload"));
  await expect.poll(() => value("email-lead")).toBe("14");
  await focused("email-lead");
  expect(byId<HTMLInputElement>("email-digest").checked).toBe(false);
  expect(text("email-save-status")).not.toContain("changed in another");
  await edit("12");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => to(SAVE)).toHaveLength(1);
  expect(to(SAVE)[0].body).toEqual({ reminder_lead_days: 12, digest_enabled: false, notify_subscribers: false, version: 2 });
});

test("a save conflict keeps the draft; a failed Reload keeps it with Try again; a Reload that works shows the saved values", async () => {
  serve();
  await ready();
  await edit("10", false);
  elsewhere(14, true);
  await userEvent.click(byId("email-save"));
  await focused("email-reload");
  expect(text("email-save-status")).toContain("This page changed in another tab or session.");
  expect(value("email-lead")).toBe("10");
  answer(READ, { status: 503 });
  await userEvent.click(byId("email-reload"));
  await expect.poll(() => text("email-save-status")).toContain("Couldn’t load this.");
  expect(text("email-reload")).toContain("Try again");
  await focused("email-reload");
  expect(value("email-lead")).toBe("10");
  expect(byId<HTMLInputElement>("email-digest").checked).toBe(false);
  await userEvent.click(byId("email-reload"));
  await expect.poll(() => value("email-lead")).toBe("14");
  expect(byId<HTMLInputElement>("email-digest").checked).toBe(true);
  expect(to(SAVE)).toHaveLength(1);
});

test("lead bounds: 0, 31, 2.5 and empty show the error on the field and send nothing; 1 and 30 save", async () => {
  serve();
  await ready();
  for (const bad of ["0", "31", "2.5", ""]) {
    await edit(bad);
    await userEvent.click(byId("email-save"));
    await focused("email-lead");
    expect(byId("email-lead").getAttribute("aria-invalid")).toBe("true");
    expect(described("email-lead")).toContain("Enter a whole number from 1 to 30.");
  }
  expect(to(SAVE)).toHaveLength(0);
  await edit("1");
  expect(byId("email-lead").getAttribute("aria-invalid")).not.toBe("true");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => srv.reminder_lead_days).toBe(1);
  await edit("30");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => srv.reminder_lead_days).toBe(30);
  expect(to(SAVE).map((c) => c.body.reminder_lead_days)).toEqual([1, 30]);
});

test("a generic 400 says check your choices; a lost reply whose save committed is Saved on Try again; a 503 keeps the draft", async () => {
  serve();
  await ready();
  await edit("9");
  answer(SAVE, { status: 400 });
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("Check your choices and try again.");
  srv.lose = true;
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("We couldn’t confirm the save.");
  expect(srv.version).toBe(2); // it committed
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("Saved / Đã lưu");
  expect(to(SAVE).map((c) => c.body.version)).toEqual([1, 1, 1]);
  expect(value("email-lead")).toBe("9");
  await edit("8");
  answer(SAVE, "network");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("We couldn’t confirm the save.");
  expect(value("email-lead")).toBe("8");
});

test("setup not finished: on the read and on a save, Open setup", async () => {
  serve();
  answer(READ, { status: 409, body: { error: "setup_not_finished" } });
  const { onSetup } = mount();
  await focused("email-setup");
  expect(text("email-setup-message")).toContain("Finish setup first.");
  await userEvent.click(byId("email-setup"));
  expect(onSetup).toHaveBeenCalledOnce();
  cleanup();
  serve();
  await ready();
  await edit("10");
  answer(SAVE, { status: 409, body: { error: "setup_not_finished" } });
  await userEvent.click(byId("email-save"));
  await focused("email-setup");
});

test("401 keeps the draft in memory and reads again after signing in; 403 clears it, offers Log out and ignores later answers", async () => {
  serve();
  await ready();
  await edit("10", false);
  answer(SAVE, { status: 401 });
  await userEvent.click(byId("email-save"));
  await focused("email-signin");
  expect(text("email-error")).toContain("Your session expired.");
  expect(byId("email-signin").getAttribute("href")).toBe("/login?next=%2Fapp");
  expect(byId("email-signin").getAttribute("target")).toBe("_blank");
  await userEvent.click(byId("email-retry"));
  await expect.poll(() => has("email-lead")).toBe(true);
  expect(value("email-lead")).toBe("10");
  expect(byId<HTMLInputElement>("email-digest").checked).toBe(false);
  expect(text("email-save-status")).toContain("Changes not saved");
  answer(TEST, { status: 401 });
  await userEvent.click(byId("email-test"));
  await focused("email-signin");
  await userEvent.click(byId("email-retry"));
  await shown("email-lead");
  expect(value("email-lead")).toBe("10");
  // 403 from a reconnect read while a test is on its way: the test's answer is ignored.
  const release = hold(TEST);
  await userEvent.click(byId("email-test"));
  answer(READ, { status: 403 });
  offline(true);
  offline(false);
  await focused("email-logout");
  expect(text("email-error")).toContain("Access is no longer available.");
  release();
  await expect.poll(() => to(TEST)).toHaveLength(2);
  await new Promise((r) => setTimeout(r, 50));
  expect(has("email-lead")).toBe(false);
  expect(has("email-test-result")).toBe(false);
  expect(to(READ)).toHaveLength(4);
});

test("offline before the first read: offline with Try again; reconnecting reads", async () => {
  serve();
  offline(true);
  mount();
  await shown("email-retry");
  expect(text("email-error")).toContain("You’re offline.");
  expect(disabled("email-retry")).toBe(true);
  expect(to(READ)).toHaveLength(0);
  offline(false);
  await shown("email-lead");
  expect(to(READ)).toHaveLength(1);
});

test("offline with a snapshot: Last known, Save and Send test wait with the reason; reconnecting reads again and keeps the draft", async () => {
  serve();
  await ready();
  await edit("10");
  offline(true);
  await shown("email-offline");
  expect(text("email-offline")).toContain("You’re offline.");
  expect(text("email-offline")).toContain("Last known");
  expect(disabled("email-save")).toBe(true);
  expect(described("email-save")).toContain("You’re offline.");
  expect(disabled("email-test")).toBe(true);
  expect(described("email-test")).toContain("You’re offline.");
  byId("email-test").click();
  expect(to(TEST)).toHaveLength(0);
  offline(false);
  await expect.poll(() => to(READ)).toHaveLength(2);
  expect(value("email-lead")).toBe("10");
  expect(has("email-offline")).toBe(false);
  expect(disabled("email-save")).toBe(false);
});

test("every Send test result speaks in one mounted polite region with focus kept on the button", async () => {
  const cases: [Reply, string, boolean][] = [
    [{ status: 200, body: { status: "sent" } }, "The email service accepted the test. Check your inbox.", false],
    // The route retries once in the request and answers sent or failed: any other status is unconfirmed.
    [{ status: 200, body: { status: "queued" } }, "We couldn\u2019t confirm the test result. Check recent sends before trying again.", false],
    [{ status: 200, body: { status: "failed" } }, "Test failed. The email service didn’t confirm acceptance.", false],
    [{ status: 200, body: { status: "suppressed" } }, "Test blocked. A previous email sent to this address bounced or was reported as spam.", true],
    [{ status: 200, body: { status: "not_ready" } }, "Email isn’t set up yet.", true],
    [{ status: 200, body: { status: "cap_reached" } }, "Today’s sending limit has been reached. No test was sent.", true],
    [{ status: 429, body: { error: "rate_limited", retry_after: 3670 } }, "Limit of 3 tests reached. Try again in 2 hr.", true],
    [{ status: 429, body: { error: "rate_limited", retry_after: 61 } }, "Limit of 3 tests reached. Try again in 2 min.", true],
    [{ status: 429, body: { error: "rate_limited" } }, "Limit of 3 tests reached. Try again later.", true],
    [{ status: 503 }, "We couldn’t confirm the test result. Check recent sends before trying again.", false],
  ];
  for (const [reply, words, blocked] of cases) {
    serve();
    await ready();
    // Mail stopped being set up after the read: the test answers not_ready and the next read says so.
    if (reply !== "network" && (reply.body as { status?: string } | undefined)?.status === "not_ready") srv.ready = false;
    const region = byId("email-test-result");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("aria-atomic")).toBe("true");
    answer(TEST, reply);
    await userEvent.click(byId("email-test"));
    await expect.poll(result, { message: words }).toContain(words);
    await focused("email-test");
    expect(byId("email-test-result")).toBe(region);
    await expect.poll(() => to(READ), { message: words }).toHaveLength(2); // readiness, quota and history read again
    expect(disabled("email-test"), words).toBe(blocked);
    expect(described("email-test")).toContain(words);
    expect(to(TEST)).toHaveLength(1); // never retried by itself
    cleanup();
  }
});

test("one slot below the cap: a sent test uses the last slot, and the outcome stays beside the disabled reason", async () => {
  serve({ sent_today: 89, outcome: "sent" });
  await ready();
  expect(text("email-quota")).toContain("Used today: 89 of 90");
  expect(disabled("email-test")).toBe(false);
  await userEvent.click(byId("email-test"));
  await expect.poll(() => text("email-quota")).toContain("Used today: 90 of 90");
  expect(result()).toContain("The email service accepted the test.");
  expect(disabled("email-test")).toBe(true);
  expect(text("email-test-reason")).toContain("Today’s sending limit has been reached.");
  expect(result()).not.toContain("No test was sent.");
  expect(rows()[0].textContent).toContain("Accepted by provider");
});

test("a rate limit waits for its delay, then reads again and Send test is available", async () => {
  serve();
  await ready();
  answer(TEST, { status: 429, body: { error: "rate_limited", retry_after: 1 } });
  await userEvent.click(byId("email-test"));
  await expect.poll(result).toContain("Try again in 1 min.");
  expect(disabled("email-test")).toBe(true);
  await expect.poll(() => disabled("email-test"), { timeout: 4000 }).toBe(false);
  expect(result()).toBe("");
  expect(to(READ)).toHaveLength(3);
});

test("leaving: Back asks while edits are unsaved (Stay focused, Escape returns to Back) and while a save is pending; the result shows in the dialog", async () => {
  serve();
  const { onBack } = await ready();
  expect(text("email-back")).toContain("Settings");
  await edit("10");
  const unload = new Event("beforeunload", { cancelable: true });
  dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  await userEvent.click(byId("email-back"));
  await focused("email-dialog-cancel");
  expect(text("email-dialog")).toContain("Leave without saving?");
  expect(text("email-dialog")).toContain("Your unsaved changes will be discarded.");
  expect(text("email-dialog-act")).toContain("Discard");
  await userEvent.keyboard("{Escape}");
  await focused("email-back");
  expect(value("email-lead")).toBe("10");
  // A pending save that fails while the dialog is open.
  let release = hold(SAVE);
  answer(SAVE, { status: 503 });
  await userEvent.click(byId("email-save"));
  await userEvent.click(byId("email-back"));
  await focused("email-dialog-cancel");
  expect(text("email-dialog")).toContain("Leave while a save is pending?");
  expect(text("email-dialog")).toContain("The save already sent may still take effect.");
  expect(text("email-dialog-act")).toContain("Leave");
  release();
  await expect.poll(() => text("email-dialog-status")).toContain("We couldn’t confirm the save.");
  expect(text("email-dialog")).toContain("Leave without saving?");
  await focused("email-dialog-cancel");
  await userEvent.click(byId("email-dialog-cancel"));
  await focused("email-back");
  // A pending save that succeeds while the dialog is open.
  release = hold(SAVE);
  await userEvent.click(byId("email-save"));
  await userEvent.click(byId("email-back"));
  await focused("email-dialog-cancel");
  release();
  await expect.poll(() => text("email-dialog-status")).toContain("Your changes were saved.");
  expect(text("email-dialog")).toContain("Leave email settings?");
  expect(text("email-dialog-act")).toContain("Leave");
  await focused("email-dialog-cancel");
  expect(onBack).not.toHaveBeenCalled();
  await userEvent.click(byId("email-dialog-act"));
  expect(onBack).toHaveBeenCalledOnce();
  const clean = new Event("beforeunload", { cancelable: true });
  dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);
});

test("Back with nothing unsaved leaves at once", async () => {
  serve();
  const { onBack } = await ready();
  await userEvent.click(byId("email-back"));
  expect(onBack).toHaveBeenCalledOnce();
  expect(has("email-dialog-cancel")).toBe(false);
});

test("a failed first read offers Try again, which reads again", async () => {
  serve();
  answer(READ, { status: 503 });
  mount();
  await focused("email-retry");
  expect(text("email-error")).toContain("Couldn’t load this.");
  await userEvent.click(byId("email-retry"));
  await shown("email-lead");
  await focused("email-title");
});

test("a long address and Vietnamese copy at 320 px with 200 % text: nothing scrolls sideways and every target stays 44 px", async () => {
  serve({ address: "a-very-long-placeholder-address-for-reflow-checks@example.test", ready: false });
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  await ready();
  await edit("10");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  for (const el of host!.querySelectorAll<HTMLElement>("main button, main a, main input:not([type=checkbox])")) {
    const box = el.getBoundingClientRect();
    if (!box.width) continue;
    expect(box.height, el.id).toBeGreaterThanOrEqual(44);
    expect(box.width, el.id).toBeGreaterThanOrEqual(44);
    expect(box.right, el.id).toBeLessThanOrEqual(320.5);
  }
  expect(byId("email-digest").closest("label, div")!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

// --- T3.7: Notify subscribers about new memories (.design/subscribers Owner boards, CHECKS "Carried to build")

test("O14 subscribers: the switch beside the digest inside the one Save, the active count against 50, Never for no digest and the owner-first line", async () => {
  serve({ notify: false, active: 3 });
  await ready();
  const box = byId<HTMLInputElement>("email-notify");
  expect(box.checked).toBe(false);
  expect(box.closest("form")!.id).toBe("email-preferences");
  expect(byId("email-digest").compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(text("email-notify-label")).toBe("Notify subscribers about new memories / Thông báo cho người đăng ký khi có kỷ niệm mới");
  expect(text("email-priority")).toBe("Owner emails go first when there’s little room left in the daily limit. / Khi hạn mức gửi trong ngày sắp hết, email của chủ trang được ưu tiên.");
  expect(text("email-active")).toBe("3/50");
  expect(text("email-last-digest")).toBe("Never / Chưa từng gửi");
  expect(byId("email-subscribers").closest("#email-history")).toBeNull(); // apart from the owner's send history
  await userEvent.click(box);
  expect(text("email-save-status")).toContain("Changes not saved");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-save-status")).toContain("Saved");
  expect(to(SAVE)[0].body).toEqual({ reminder_lead_days: 7, digest_enabled: true, notify_subscribers: true, version: 1 });
  expect(byId<HTMLInputElement>("email-notify").checked).toBe(true);
});

test("O14 subscribers while mail is not set up: the switch is disabled with its reason and the stored value is still sent", async () => {
  serve({ ready: false, notify: true, last_digest_at: iso(DAY) });
  await ready();
  const box = byId<HTMLInputElement>("email-notify");
  expect([box.checked, box.disabled]).toEqual([true, true]);
  expect(described("email-notify")).toContain("Updates are paused until email is set up. / Tạm dừng gửi tin cập nhật cho đến khi email được thiết lập.");
  expect(text("email-last-digest")).toBe(`${usageDate(iso(DAY), ZONE, "en")} / ${usageDate(iso(DAY), ZONE, "vi")}`);
  await edit("9");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => to(SAVE)).toHaveLength(1);
  expect(to(SAVE)[0].body).toEqual({ reminder_lead_days: 9, digest_enabled: true, notify_subscribers: true, version: 1 });
});

test("O14 Save and conflict Reload adopt the server's subscribers snapshot; the next Save sends the adopted version and switch", async () => {
  serve({ notify: false, active: 2 });
  await ready();
  answer(SAVE, { status: 200, body: { email: { ...readEmail().body.email, version: 5, subscribers: { notify: true, active: 4, cap: 40, last_digest_at: iso(DAY) } } } });
  await edit("8");
  await userEvent.click(byId("email-save"));
  await expect.poll(() => text("email-active")).toBe("4/40");
  expect(byId<HTMLInputElement>("email-notify").checked).toBe(true);
  expect(text("email-last-digest")).toContain(usageDate(iso(DAY), ZONE, "en"));
  // Another session turns it off: the next Save conflicts, Reload adopts the read.
  answer(SAVE, { status: 409, body: { error: "conflict" } });
  answer(READ, { status: 200, body: { email: { ...readEmail().body.email, version: 7, subscribers: { notify: false, active: 1, cap: 50, last_digest_at: null } } } });
  await edit("6");
  await userEvent.click(byId("email-save"));
  await shown("email-reload");
  expect(to(SAVE)[1].body).toEqual({ reminder_lead_days: 6, digest_enabled: true, notify_subscribers: true, version: 5 });
  await userEvent.click(byId("email-reload"));
  await expect.poll(() => text("email-active")).toBe("1/50");
  expect(byId<HTMLInputElement>("email-notify").checked).toBe(false);
  expect(text("email-last-digest")).toBe("Never / Chưa từng gửi");
  answer(SAVE, { status: 200, body: { email: { ...readEmail().body.email, version: 8, subscribers: { notify: true, active: 1, cap: 50, last_digest_at: null } } } });
  await userEvent.click(byId("email-notify"));
  await userEvent.click(byId("email-save"));
  await expect.poll(() => to(SAVE)).toHaveLength(3);
  expect(to(SAVE)[2].body).toMatchObject({ notify_subscribers: true, version: 7 });
});

test("O14 Send test: an HTTP 200 with status failed says the test failed", async () => {
  serve();
  await ready();
  answer(TEST, { status: 200, body: { status: "failed" } });
  await userEvent.click(byId("email-test"));
  await expect.poll(() => result()).toContain("Test failed. The email service didn’t confirm acceptance.");
});
