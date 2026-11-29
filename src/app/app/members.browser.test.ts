import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { usageDate } from "@/lib/usage";
import { MembersView } from "./members-view";
import { useOnline } from "./parts";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// O15 Registered guests in a real browser (`.design/members/` boards, CHECKS "Carried to build"). fetch is a small fake
// of the two member routes holding what owner_members_get and owner_remove_members do: the shared cap, the places used
// (accounts plus open and reserved codes), the Members newest first, and a removal that counts only the ids still there.
// Synthetic UUIDs and placeholder names only.
type Account = { user_id: string; display_name: string | null; created_at: string };
type Sub = { id: string; email: string; confirmed_at: string };
type Srv = { cap: number; codes: number; email_ready: boolean; accounts: Account[]; lose: boolean; failing: number; subs: Sub[]; subCap: number };
const ZONE = "Asia/Ho_Chi_Minh";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = Date.UTC(2000, 0, 3);
const at = (n: number) => new Date(DAY - n * 60_000).toISOString(); // a minute apart, newest first
const account = (n: number, display_name: string | null = `[GUEST_${n}]`): Account => ({ user_id: uuid(n), display_name, created_at: at(n) });
const READ = "/api/owner/members/get";
const REMOVE = "/api/owner/members/remove";

let srv: Srv;
const snapshot = () => ({
  cap: srv.cap, used: srv.accounts.length + srv.codes, deletions_failing: srv.failing, email_ready: srv.email_ready, accounts: srv.accounts.map((a) => ({ ...a })),
  subscribers: srv.subs.map((x) => ({ ...x })), subscriber_cap: srv.subCap,
});
const sub = (n: number): Sub => ({ id: uuid(100 + n), email: `[EMAIL_${n}]@example.test`, confirmed_at: at(n) });
const SUB_REMOVE = "/api/owner/subscribers/remove";
// owner_remove_subscribers: the listed rows of this page go; unknown ids count as gone.
function removeSubs(body: { ids?: unknown }) {
  const ids = body.ids as string[];
  const before = srv.subs.length;
  srv.subs = srv.subs.filter((x) => !ids.includes(x.id));
  return { status: 200, body: { removed: before - srv.subs.length, gone: ids.length - (before - srv.subs.length) } };
}
function remove(body: { user_ids?: unknown }) {
  const ids = body.user_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) return { status: 400, body: null };
  const before = srv.accounts.length;
  srv.accounts = srv.accounts.filter((a) => !ids.includes(a.user_id));
  if (srv.lose) {
    srv.lose = false; // committed, but the answer is lost
    return { status: 503, body: null };
  }
  // owner_remove_members answers members_summary only: no subscriber fields (T3.7 adds them to the read alone).
  const { subscribers, subscriber_cap, ...members } = snapshot(); // eslint-disable-line @typescript-eslint/no-unused-vars
  return { status: 200, body: { members, removed: before - srv.accounts.length } };
}

type Reply = { status: number; body?: unknown } | "network";
let sent: { url: string; body: Record<string, unknown> }[] = [];
let overrides: Record<string, Reply[]> = {};
let gates: Record<string, Promise<void>[]> = {};
// before: what another session does while the request is on its way, after it was sent.
let before: Record<string, (() => void)[]> = {};
function serve(more: Partial<Srv> = {}) {
  srv = { cap: 50, codes: 0, email_ready: true, accounts: [account(1), account(2), account(3)], lose: false, failing: 0, subs: [], subCap: 50, ...more };
  sent = [];
  overrides = {};
  gates = {};
  before = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      const gate = gates[url]?.shift();
      if (gate) await gate;
      before[url]?.shift()?.();
      const reply = overrides[url]?.shift() ?? (url === READ ? { status: 200, body: { members: snapshot() } } : url === REMOVE ? remove(body) : url === SUB_REMOVE ? removeSubs(body) : undefined);
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const answer = (url: string, ...replies: Reply[]) => (overrides[url] = [...(overrides[url] ?? []), ...replies]);
const meanwhile = (url: string, change: () => void) => (before[url] = [...(before[url] ?? []), change]);
function hold(url: string) {
  let release!: () => void;
  (gates[url] ??= []).push(new Promise<void>((resolve) => (release = resolve)));
  return release;
}
const to = (url: string) => sent.filter((c) => c.url === url);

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
function mount(props: { returnFocus?: string; target?: string } = {}) {
  const onBack = vi.fn();
  const onInvites = vi.fn();
  const onSetup = vi.fn();
  function Harness() {
    const online = useOnline();
    return createElement(MembersView, { offline: !online, zone: ZONE, onBack, onInvites, onSetup, ...props });
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Harness));
  return { onBack, onInvites, onSetup };
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => host!.querySelector<T>(`#${CSS.escape(id)}`)!;
const has = (id: string) => !!host?.querySelector(`#${CSS.escape(id)}`);
const shown = (id: string) => expect.poll(() => has(id)).toBe(true);
const focused = (id: string) => expect.poll(() => document.activeElement?.id).toBe(id);
const text = (id: string) => (has(id) ? (byId(id).textContent ?? "") : "");
const disabled = (id: string) => byId(id).getAttribute("aria-disabled") === "true";
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => (has(d) ? text(d) : "")).join(" ");
const named = (id: string) =>
  (byId(id).getAttribute("aria-labelledby") ?? "").split(" ").filter(Boolean).map((d) => text(d)).join(" ");
const rows = () => [...host!.querySelectorAll<HTMLElement>("#members-records > li")].map((li) => li.id.replace("members-row-", ""));
const dialogOpen = () => byId<HTMLDialogElement>("members-dialog").open;
const result = () => text("members-result");
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
async function ready(props: { returnFocus?: string; target?: string } = {}) {
  const callbacks = mount(props);
  await shown("members-list");
  return callbacks;
}
// Open a confirmation and send it; the dialog is in its removing state while the answer is held.
async function removeRow(id: string) {
  await userEvent.click(byId(`members-remove-${id}`));
  await focused("members-cancel");
  await userEvent.click(byId("members-submit"));
}

test("empty while email is not set up: one read, the shared count, the email notice with code creation, Invite codes, no list", async () => {
  serve({ accounts: [], email_ready: false });
  await ready();
  await focused("members-title");
  expect(sent).toEqual([{ url: READ, body: {} }]);
  expect(text("members-title")).toContain("Registered guests");
  expect(text("members-back")).toContain("Settings");
  expect(text("members-capacity")).toContain("0/50 places used");
  expect(text("members-capacity-help")).toContain("Includes accounts and open or reserved invite codes.");
  expect(text("members-email")).toContain("Email isn’t set up yet");
  expect(text("members-email")).toContain("Guests can’t finish signing up until email is set up. Email setup doesn’t affect existing accounts.");
  expect(text("members-email-create")).toContain("You can create invite codes while there’s space and you’re online.");
  expect(text("members-empty")).toContain("No registered guests");
  expect(has("members-all")).toBe(false);
  expect(has("members-cap-reason")).toBe(false);
  expect(text("members-invites")).toContain("Invite codes");
});

test("empty with email set up: no email notice; empty is not an error", async () => {
  serve({ accounts: [] });
  await ready();
  expect(has("members-email")).toBe(false);
  expect(has("members-deletions")).toBe(false); // no stuck Auth deletion
  expect(text("members-empty")).toContain("No registered guests");
  expect(has("members-error")).toBe(false);
});

// Data model §3.8: a removed account whose Auth deletion keeps failing stays visible to the owner beside the usage.
test("stuck Auth deletions: a notice in the usage area, singular for 1, gone once none is failing", async () => {
  serve({ failing: 1 });
  await ready();
  expect(byId("members-usage").contains(byId("members-deletions"))).toBe(true);
  expect(text("members-deletions")).toContain("1 removed account couldn’t be deleted yet. Deletion is retried every day.");
  expect(text("members-deletions")).toContain("Chưa xóa được 1 tài khoản đã gỡ. Hệ thống sẽ thử lại mỗi ngày.");
  srv.failing = 3;
  await removeRow(uuid(1)); // the removal's answer carries the count too
  await expect.poll(() => text("members-deletions")).toContain("3 removed accounts couldn’t be deleted yet. Deletion is retried every day.");
  expect(text("members-deletions")).toContain("Chưa xóa được 3 tài khoản đã gỡ. Hệ thống sẽ thử lại mỗi ngày.");
  srv.failing = 0;
  offline(true);
  offline(false); // reconnecting reads again
  await expect.poll(() => has("members-deletions")).toBe(false);
});

test("the list: newest first, No name for a null name, long names isolated, the page's zone, distinct dates for look-alikes, no addresses or codes", async () => {
  const long = "[GUEST_LONG_DISPLAY_NAME]".repeat(4);
  serve({ codes: 2, accounts: [account(1, "[GUEST_2]"), account(2, null), account(3, "[GUEST_2]"), account(4, long)] });
  await ready();
  expect(rows()).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)]);
  expect(text("members-capacity")).toContain("6/50 places used");
  expect(text(`members-name-${uuid(2)}`)).toContain("No name / Chưa có tên");
  expect(byId(`members-name-${uuid(4)}`).querySelector("bdi")?.textContent).toBe(long);
  for (const n of [1, 2, 3, 4]) {
    const date = byId(`members-date-${uuid(n)}`);
    expect(date.querySelector("time")?.getAttribute("datetime")).toBe(at(n));
    expect(date.textContent).toContain(usageDate(at(n), ZONE, "en"));
    expect(date.textContent).toContain(usageDate(at(n), ZONE, "vi"));
  }
  // Two "[GUEST_2]" rows a minute apart stay told apart by their dates, also in the Remove names.
  expect(text(`members-date-${uuid(1)}`)).not.toBe(text(`members-date-${uuid(3)}`));
  expect(named(`members-remove-${uuid(1)}`)).toContain("[GUEST_2]");
  expect(named(`members-remove-${uuid(1)}`)).toContain(usageDate(at(1), ZONE, "en"));
  expect(named(`members-remove-${uuid(1)}`)).not.toBe(named(`members-remove-${uuid(3)}`));
  expect(named(`members-remove-${uuid(2)}`)).toContain("No name");
  expect(text("members-list")).toContain("Guest accounts");
  expect(text("members-all")).toContain("Remove all");
  expect(host!.textContent).not.toMatch(/@|[0-9A-Z]{5}-[0-9A-Z]{5}/);
});

test("at the cap: 50/50 with the reason, no code-creation line, Invite codes and removal still offered (also 3 accounts with 47 codes)", async () => {
  serve({ accounts: Array.from({ length: 50 }, (_, i) => account(i + 1)), email_ready: false });
  await ready();
  expect(text("members-capacity")).toContain("50/50 places used");
  expect(text("members-cap-reason")).toContain("The shared limit is reached.");
  expect(text("members-email")).toContain("Email isn’t set up yet");
  expect(has("members-email-create")).toBe(false);
  expect(rows()).toHaveLength(50);
  expect(disabled("members-all")).toBe(false);
  expect(disabled(`members-remove-${uuid(1)}`)).toBe(false);
  expect(has("members-invites")).toBe(true);
  cleanup();
  serve({ codes: 47 });
  await ready();
  expect(text("members-capacity")).toContain("50/50 places used");
  expect(text("members-cap-reason")).toContain("The shared limit is reached.");
});

test("Remove one: consequences, Cancel and Escape return to the row, one POST of exactly that UUID, guarded while removing, then the result and the next row", async () => {
  serve({ codes: 1 });
  await ready();
  await userEvent.click(byId(`members-remove-${uuid(2)}`));
  await focused("members-cancel");
  expect(dialogOpen()).toBe(true);
  expect(text("members-dialog-title")).toContain("Remove [GUEST_2]?");
  expect(text("members-dialog-title")).toContain("Xóa tài khoản [GUEST_2]?");
  const consequences = text("members-consequences");
  expect(consequences).toContain("This guest loses account access to the page immediately. Account deletion is queued and runs in the background.");
  expect(consequences).toContain("Wishes stay with the names shown on them.");
  expect(consequences).toContain("The guest link stays the same. Changing that link leaves guest accounts in place.");
  expect(byId("members-dialog").getAttribute("aria-describedby")).toContain("members-consequences");
  await userEvent.keyboard("{Escape}");
  await focused(`members-remove-${uuid(2)}`);
  expect(dialogOpen()).toBe(false);
  await userEvent.click(byId(`members-remove-${uuid(2)}`));
  await userEvent.click(byId("members-cancel"));
  await focused(`members-remove-${uuid(2)}`);
  expect(to(REMOVE)).toHaveLength(0);

  const release = hold(REMOVE);
  await removeRow(uuid(2));
  await expect.poll(() => text("members-dialog-status")).toContain("Removing access…");
  expect(disabled("members-submit")).toBe(true);
  expect(disabled("members-cancel")).toBe(true);
  expect(described("members-submit")).toContain("Removing access…");
  byId("members-submit").click();
  byId("members-cancel").click();
  await userEvent.keyboard("{Escape}");
  expect(dialogOpen()).toBe(true);
  release();
  await expect.poll(dialogOpen).toBe(false);
  expect(to(REMOVE).map((c) => c.body)).toEqual([{ user_ids: [uuid(2)] }]);
  expect(rows()).toEqual([uuid(1), uuid(3)]);
  expect(text("members-capacity")).toContain("3/50 places used");
  expect(result()).toContain("Access removed for 1 guest.");
  expect(result()).not.toContain("Already off the list");
  await focused(`members-remove-${uuid(3)}`);
  expect(to(READ)).toHaveLength(1); // the answer is the list
});

test("an unnamed account's confirmation shows its signup date", async () => {
  serve({ accounts: [account(1), account(2, null)] });
  await ready();
  await userEvent.click(byId(`members-remove-${uuid(2)}`));
  await focused("members-cancel");
  expect(text("members-dialog-title")).toContain("Remove this unnamed account?");
  expect(text("members-dialog-date")).toContain("Signed up");
  expect(text("members-dialog-date")).toContain(usageDate(at(2), ZONE, "en"));
});

test("Remove all sends the 50 UUIDs captured when the dialog opened and reports the count; focus goes to Guest accounts", async () => {
  const all = Array.from({ length: 50 }, (_, i) => account(i + 1));
  serve({ accounts: all });
  await ready();
  await userEvent.click(byId("members-all"));
  await focused("members-cancel");
  expect(text("members-dialog-title")).toContain("Remove all 50 listed accounts?");
  expect(text("members-dialog-title")).toContain("Xóa cả 50 tài khoản trong danh sách?");
  expect(text("members-consequences")).toContain("These guests lose account access to the page immediately.");
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(to(REMOVE).map((c) => c.body)).toEqual([{ user_ids: all.map((a) => a.user_id) }]);
  expect(result()).toContain("Access removed for 50 guests.");
  expect(text("members-empty")).toContain("No registered guests");
  expect(text("members-capacity")).toContain("0/50 places used");
  await focused("members-list");
});

test("Remove all leaves someone who joined after the dialog opened, and the answer's list shows them", async () => {
  serve();
  await ready();
  await userEvent.click(byId("members-all"));
  await focused("members-cancel");
  srv.accounts = [account(9, "[GUEST_NEW]"), ...srv.accounts]; // joins while the dialog is open
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(to(REMOVE)[0].body).toEqual({ user_ids: [uuid(1), uuid(2), uuid(3)] });
  expect(rows()).toEqual([uuid(9)]);
  expect(text("members-capacity")).toContain("1/50 places used");
  expect(result()).toContain("Access removed for 3 guests.");
  await focused("members-list");
});

test("someone already gone counts apart: partly gone shows both, nobody removed shows only the already-gone count", async () => {
  serve();
  await ready();
  await userEvent.click(byId("members-all"));
  await focused("members-cancel");
  meanwhile(REMOVE, () => (srv.accounts = srv.accounts.filter((a) => a.user_id !== uuid(2)))); // another session
  await userEvent.click(byId("members-submit"));
  await expect.poll(result).toContain("Access removed for 2 guests.");
  expect(result()).toContain("Already off the list: 1.");
  cleanup();
  serve();
  await ready();
  meanwhile(REMOVE, () => (srv.accounts = srv.accounts.filter((a) => a.user_id !== uuid(1))));
  await removeRow(uuid(1));
  await expect.poll(result).toContain("Already off the list: 1.");
  expect(result()).not.toContain("Access removed");
  expect(rows()).toEqual([uuid(2), uuid(3)]);
  await focused(`members-remove-${uuid(2)}`);
});

test("focus after one removal follows the UUIDs: a newcomer prepended keeps the next row, then the previous row, then Guest accounts", async () => {
  serve();
  await ready();
  meanwhile(REMOVE, () => srv.accounts.unshift(account(7, "[GUEST_NEW]")));
  await removeRow(uuid(2));
  await expect.poll(dialogOpen).toBe(false);
  expect(rows()).toEqual([uuid(7), uuid(1), uuid(3)]);
  await focused(`members-remove-${uuid(3)}`);
  // The last row: no next one, so the nearest previous survivor (not the newcomer that was never its neighbour first).
  await removeRow(uuid(3));
  await expect.poll(dialogOpen).toBe(false);
  await focused(`members-remove-${uuid(1)}`);
  // No previously visible neighbour survives: Guest accounts.
  meanwhile(REMOVE, () => (srv.accounts = [account(8, "[GUEST_LATER]")]));
  await removeRow(uuid(1));
  await expect.poll(dialogOpen).toBe(false);
  expect(rows()).toEqual([uuid(8)]);
  await focused("members-list");
});

test("401, 403 and setup during a removal close the dialog, clear the list, speak in the mounted region and focus Sign in, Log out or Open setup", async () => {
  const cases: [Reply, string, string][] = [
    [{ status: 401 }, "members-signin", "Your session expired."],
    [{ status: 403 }, "members-logout", "Access is no longer available."],
    [{ status: 409, body: { error: "setup_not_finished" } }, "members-setup", "Finish setup first."],
  ];
  for (const [reply, target, words] of cases) {
    serve();
    await ready();
    const region = byId("members-result");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    answer(REMOVE, reply);
    await removeRow(uuid(1));
    await focused(target);
    expect(dialogOpen(), words).toBe(false);
    expect(has("members-records")).toBe(false);
    expect(has("members-capacity")).toBe(false);
    expect(byId("members-result")).toBe(region);
    expect(result()).toContain(words);
    expect(text("members-error")).toContain(words);
    cleanup();
  }
});

test("503 and a lost connection keep the captured UUIDs for Try again; a retry after an uncertain commit reconciles as already gone", async () => {
  for (const failure of [{ status: 503 }, "network"] as Reply[]) {
    serve();
    await ready();
    answer(REMOVE, failure);
    await removeRow(uuid(2));
    await expect.poll(() => text("members-dialog-status")).toContain("Couldn’t confirm removal. Try again.");
    expect(dialogOpen()).toBe(true);
    expect(text("members-submit")).toContain("Try again");
    expect(disabled("members-submit")).toBe(false);
    expect(disabled("members-cancel")).toBe(false);
    await focused("members-submit");
    expect(rows()).toEqual([uuid(1), uuid(2), uuid(3)]); // the snapshot stays
    await userEvent.click(byId("members-submit"));
    await expect.poll(dialogOpen).toBe(false);
    expect(to(REMOVE).map((c) => c.body)).toEqual([{ user_ids: [uuid(2)] }, { user_ids: [uuid(2)] }]);
    expect(result()).toContain("Access removed for 1 guest.");
    cleanup();
  }
  serve({ lose: true });
  await ready();
  await removeRow(uuid(2));
  await expect.poll(() => text("members-dialog-status")).toContain("Couldn’t confirm removal.");
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(result()).toContain("Already off the list: 1.");
  expect(rows()).toEqual([uuid(1), uuid(3)]);
});

test("a 400 offers Reload guest list, which reads afresh; Cancel instead returns to the row", async () => {
  serve();
  await ready();
  answer(REMOVE, { status: 400 }, { status: 400 });
  await removeRow(uuid(1));
  await expect.poll(() => text("members-dialog-status")).toContain("Couldn’t process this request. Reload the guest list.");
  expect(text("members-submit")).toContain("Reload guest list");
  await focused("members-submit");
  await userEvent.click(byId("members-cancel"));
  await focused(`members-remove-${uuid(1)}`);
  await removeRow(uuid(1));
  await expect.poll(() => text("members-submit")).toContain("Reload guest list");
  await userEvent.click(byId("members-submit"));
  await expect.poll(() => to(READ)).toHaveLength(2);
  await expect.poll(dialogOpen).toBe(false);
  await shown("members-records");
  expect(to(REMOVE)).toHaveLength(2);
});

test("a read that started before a removal is stale: its late answer cannot bring a removed row back", async () => {
  serve();
  await ready();
  offline(true);
  await shown("members-offline");
  const release = hold(READ);
  offline(false); // reconnecting reads again in the background; the list stays usable
  await expect.poll(() => to(READ)).toHaveLength(2);
  expect(disabled(`members-remove-${uuid(2)}`)).toBe(false);
  await removeRow(uuid(2));
  await expect.poll(dialogOpen).toBe(false);
  expect(rows()).toEqual([uuid(1), uuid(3)]);
  srv.accounts = [account(1), account(2), account(3)]; // what the stale read would have said
  release();
  await new Promise((r) => setTimeout(r, 50));
  expect(rows()).toEqual([uuid(1), uuid(3)]);
  expect(result()).toContain("Access removed for 1 guest.");
});

test("reconnecting while a removal is pending reads only after it settles; after a 401 the deferred read never runs", async () => {
  serve();
  await ready();
  let release = hold(REMOVE);
  await removeRow(uuid(1));
  offline(true);
  offline(false);
  await new Promise((r) => setTimeout(r, 50));
  expect(to(READ)).toHaveLength(1);
  release();
  await expect.poll(dialogOpen).toBe(false);
  await expect.poll(() => to(READ)).toHaveLength(2);
  await expect.poll(() => rows()).toEqual([uuid(2), uuid(3)]);
  release = hold(REMOVE);
  answer(REMOVE, { status: 401 });
  await removeRow(uuid(2));
  offline(true);
  offline(false);
  release();
  await focused("members-signin");
  await new Promise((r) => setTimeout(r, 50));
  expect(to(READ)).toHaveLength(2);
  expect(result()).toContain("Your session expired.");
});

test("a removal answer that arrives after the screen closed changes nothing and logs nothing", async () => {
  serve();
  await ready();
  const errors = vi.spyOn(console, "error");
  const release = hold(REMOVE);
  await removeRow(uuid(1));
  cleanup();
  release();
  await expect.poll(() => to(REMOVE)).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 50));
  expect(errors).not.toHaveBeenCalled();
});

test("offline during a read with a snapshot: Last known, rows and counts kept, removal waits; the failed read keeps it", async () => {
  serve({ codes: 1 });
  await ready();
  answer(REMOVE, { status: 400 });
  await removeRow(uuid(1));
  await expect.poll(() => text("members-submit")).toContain("Reload guest list");
  const release = hold(READ);
  answer(READ, "network");
  await userEvent.click(byId("members-submit"));
  offline(true);
  await shown("members-offline");
  expect(text("members-offline")).toContain("You’re offline. Reconnect to continue.");
  expect(text("members-offline")).toContain("Last known");
  expect(rows()).toEqual([uuid(1), uuid(2), uuid(3)]);
  expect(text("members-capacity")).toContain("4/50 places used");
  expect(disabled(`members-remove-${uuid(1)}`)).toBe(true);
  expect(disabled("members-all")).toBe(true);
  expect(described("members-all")).toContain("You’re offline.");
  byId(`members-remove-${uuid(1)}`).click();
  expect(dialogOpen()).toBe(false);
  release();
  await expect.poll(() => to(READ)).toHaveLength(2);
  await new Promise((r) => setTimeout(r, 50));
  expect(text("members-offline")).toContain("Last known");
  expect(rows()).toEqual([uuid(1), uuid(2), uuid(3)]);
  offline(false);
  await expect.poll(() => has("members-offline")).toBe(false);
  await expect.poll(() => to(READ)).toHaveLength(3);
  expect(disabled(`members-remove-${uuid(1)}`)).toBe(false);
});

test("offline during the first read: the offline message without an empty claim; reconnecting reads", async () => {
  serve();
  const release = hold(READ);
  answer(READ, "network");
  mount();
  await expect.poll(() => to(READ)).toHaveLength(1);
  offline(true);
  await shown("members-error");
  expect(text("members-error")).toContain("You’re offline. Reconnect to continue.");
  expect(text("members-retry")).toContain("Reconnect and try again");
  expect(has("members-empty")).toBe(false);
  expect(has("members-capacity")).toBe(false);
  release();
  await new Promise((r) => setTimeout(r, 50));
  expect(text("members-error")).toContain("You’re offline.");
  offline(false);
  await shown("members-records");
  expect(to(READ)).toHaveLength(2);
});

test("a 503 read while online: Couldn't load this with Try again, which reads again and focuses Guest accounts", async () => {
  serve();
  answer(READ, { status: 503 });
  mount();
  await focused("members-retry");
  expect(text("members-error")).toContain("Couldn’t load this. Try again.");
  expect(text("members-retry")).toContain("Try again");
  expect(result()).toContain("Couldn’t load this.");
  expect(has("members-empty")).toBe(false);
  await userEvent.click(byId("members-retry"));
  await shown("members-records");
  await focused("members-list");
  expect(to(READ)).toHaveLength(2);
});

test("401 on the read: Sign in opens login in a new tab and reads nothing; Try again reads, clears the message and focuses Guest accounts", async () => {
  serve();
  answer(READ, { status: 401 });
  mount();
  await focused("members-signin");
  const signin = byId<HTMLAnchorElement>("members-signin");
  expect(signin.getAttribute("href")).toBe("/login?next=%2Fapp");
  expect(signin.target).toBe("_blank");
  expect(signin.rel).toContain("noopener");
  expect(text("members-signin")).toContain("Sign in again");
  signin.addEventListener("click", (e) => e.preventDefault(), { once: true }); // no new tab in the test browser
  await userEvent.click(signin);
  expect(to(READ)).toHaveLength(1);
  expect(result()).toContain("Your session expired.");
  await userEvent.click(byId("members-retry"));
  await shown("members-records");
  await focused("members-list");
  expect(result()).toBe("");
  expect(to(READ)).toHaveLength(2);
});

test("403 and setup on the read: Log out posts to the logout route; Open setup calls onSetup", async () => {
  serve();
  answer(READ, { status: 403 });
  mount();
  await focused("members-logout");
  expect(byId("members-logout").closest("form")?.getAttribute("action")).toBe("/api/owner/logout");
  cleanup();
  serve();
  answer(READ, { status: 409, body: { error: "setup_not_finished" } });
  const { onSetup } = mount();
  await focused("members-setup");
  await userEvent.click(byId("members-setup"));
  expect(onSetup).toHaveBeenCalledOnce();
});

test("Back and Invite codes hand over; Back from Invite codes focuses it; a target from Invite codes focuses its Remove, or the heading when gone", async () => {
  serve();
  const { onBack, onInvites } = await ready();
  await userEvent.click(byId("members-invites"));
  expect(onInvites).toHaveBeenCalledOnce();
  await userEvent.click(byId("members-back"));
  expect(onBack).toHaveBeenCalledOnce();
  cleanup();
  serve();
  mount({ returnFocus: "members-invites" });
  await focused("members-invites");
  cleanup();
  serve();
  mount({ target: uuid(3) });
  await focused(`members-remove-${uuid(3)}`);
  cleanup();
  serve();
  mount({ target: uuid(9) });
  await shown("members-records");
  await focused("members-list");
});

test("offline with a snapshot: removal and code creation wait; reconnecting reads again", async () => {
  serve({ email_ready: false });
  await ready();
  expect(has("members-email-create")).toBe(true);
  offline(true);
  await shown("members-offline");
  expect(has("members-email-create")).toBe(false);
  expect(disabled(`members-remove-${uuid(1)}`)).toBe(true);
  expect(described(`members-remove-${uuid(1)}`)).toContain("You’re offline.");
  expect(has("members-invites")).toBe(true);
  await userEvent.click(byId("members-reconnect"));
  await new Promise((r) => setTimeout(r, 50));
  expect(text("members-offline")).toContain("Last known"); // a read while offline fails and keeps the snapshot
  offline(false);
  await expect.poll(() => has("members-offline")).toBe(false);
  expect(has("members-email-create")).toBe(true);
});

test("long names and Vietnamese at 320 px with 200 % text, also in the confirmation: nothing scrolls sideways and every target stays 44 px", async () => {
  serve({ email_ready: false, accounts: [account(1, "[GUEST_LONG_DISPLAY_NAME]".repeat(5)), account(2, null)] });
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  await ready();
  const check = (scope: string) => {
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    for (const el of host!.querySelectorAll<HTMLElement>(`${scope} button, ${scope} a`)) {
      const box = el.getBoundingClientRect();
      if (!box.width) continue;
      expect(box.height, el.id).toBeGreaterThanOrEqual(44);
      expect(box.width, el.id).toBeGreaterThanOrEqual(44);
      expect(box.right, el.id).toBeLessThanOrEqual(320.5);
    }
  };
  check("main");
  await userEvent.click(byId(`members-remove-${uuid(1)}`));
  await focused("members-cancel");
  check("dialog");
});

// --- T3.7: Email subscribers below Members (.design/subscribers Owner boards, CHECKS "Approved-board deltas" O15)

const subRows = () => [...host!.querySelectorAll<HTMLElement>("#subscribers-records > li")].map((li) => li.id.replace("subscribers-row-", ""));

test("subscribers: below Members with their own count against 50, each row the address and its confirmed date; empty says so; distinct bulk labels", async () => {
  serve({ subs: [sub(1), sub(2)] });
  await ready();
  expect(byId("members-list").compareDocumentPosition(byId("subscribers-title")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(text("subscribers-title")).toBe("Email subscribers / Người đăng ký email");
  expect(text("subscribers-count")).toBe("2/50 subscriber places used / Đã dùng 2/50 chỗ đăng ký");
  expect(subRows()).toEqual([uuid(101), uuid(102)]);
  expect(text(`subscribers-email-${uuid(101)}`)).toBe("[EMAIL_1]@example.test");
  expect(text(`subscribers-date-${uuid(101)}`)).toContain(`Confirmed / Đã xác nhận · ${usageDate(at(1), ZONE, "en")}`);
  expect(named(`subscribers-remove-${uuid(101)}`)).toContain("[EMAIL_1]@example.test");
  expect(named(`subscribers-remove-${uuid(101)}`)).toContain(usageDate(at(1), ZONE, "en"));
  expect(text("subscribers-all")).toBe("Remove all subscribers / Xóa tất cả người đăng ký");
  expect(text("members-all")).toBe("Remove all guest accounts / Xóa tất cả tài khoản khách");
  expect(text("members-records")).not.toContain("[EMAIL_"); // addresses only in the subscriber list
  cleanup();
  serve({ subs: Array.from({ length: 50 }, (_, i) => sub(i + 1)) });
  await ready();
  expect(text("subscribers-count")).toContain("50/50");
  expect(text("subscribers-full")).toContain("The subscriber limit is reached.");
  cleanup();
  serve({ subs: [] });
  await ready();
  expect(text("subscribers-empty")).toBe("No email subscribers yet. / Chưa có người đăng ký email.");
  expect(has("subscribers-all")).toBe(false);
});

test("subscribers Remove one: the address and date in the question, Cancel and Esc return to the row, exactly that id, then the counts and the next row", async () => {
  serve({ subs: [sub(1), sub(2), sub(3)] });
  await ready();
  await userEvent.click(byId(`subscribers-remove-${uuid(102)}`));
  await focused("members-cancel");
  expect(text("members-dialog-title")).toBe("Remove 1 subscriber? / Xóa 1 người đăng ký?");
  expect(text("members-dialog-row")).toContain("[EMAIL_2]@example.test");
  expect(text("members-dialog-row")).toContain(usageDate(at(2), ZONE, "en"));
  expect(text("members-consequences")).toContain("The selected subscribers will stop getting updates through these subscriptions.");
  await userEvent.click(byId("members-cancel"));
  await focused(`subscribers-remove-${uuid(102)}`);
  await userEvent.click(byId(`subscribers-remove-${uuid(102)}`));
  await focused("members-cancel");
  await userEvent.keyboard("{Escape}");
  await focused(`subscribers-remove-${uuid(102)}`);
  await userEvent.click(byId(`subscribers-remove-${uuid(102)}`));
  await focused("members-cancel");
  const release = hold(SUB_REMOVE);
  await userEvent.click(byId("members-submit"));
  await expect.poll(() => text("members-dialog-status")).toContain("Removing… / Đang xóa…");
  expect(disabled("members-submit")).toBe(true);
  await userEvent.keyboard("{Escape}");
  expect(dialogOpen()).toBe(true);
  release();
  await expect.poll(dialogOpen).toBe(false);
  expect(to(SUB_REMOVE).map((c) => c.body)).toEqual([{ ids: [uuid(102)] }]);
  expect(to(READ)).toHaveLength(2); // the reconciliation read
  expect(result()).toContain("Subscribers removed: 1.");
  expect(subRows()).toEqual([uuid(101), uuid(103)]);
  await focused(`subscribers-remove-${uuid(103)}`);
  expect(to(REMOVE)).toHaveLength(0); // Members untouched
});

test("subscribers Remove all sends exactly the listed ids; already removed counts apart; a later arrival stays and takes focus, else the heading", async () => {
  serve({ subs: [sub(1), sub(2), sub(3)] });
  await ready();
  await userEvent.click(byId("subscribers-all"));
  await focused("members-cancel");
  expect(text("members-dialog-title")).toBe("Remove all 3 listed subscribers? / Xóa cả 3 người đăng ký trong danh sách?");
  meanwhile(SUB_REMOVE, () => {
    srv.subs = srv.subs.filter((x) => x.id !== uuid(103)); // unsubscribed meanwhile
    srv.subs.unshift(sub(9)); // a new confirmation
  });
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(to(SUB_REMOVE)[0].body).toEqual({ ids: [uuid(101), uuid(102), uuid(103)] });
  expect(result()).toContain("Subscribers removed: 2.");
  expect(result()).toContain("Already removed: 1.");
  expect(subRows()).toEqual([uuid(109)]);
  await focused(`subscribers-remove-${uuid(109)}`);
  await userEvent.click(byId("subscribers-all"));
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  await focused("subscribers-title");
  expect(text("subscribers-empty")).toContain("No email subscribers yet.");
});

test("subscribers: a lost remove answer offers Try again with the same ids; a failed reconciliation read retries only the read, whose answer updates rows and cap", async () => {
  serve({ subs: [sub(1), sub(2)] });
  await ready();
  answer(SUB_REMOVE, "network");
  await userEvent.click(byId(`subscribers-remove-${uuid(101)}`));
  await userEvent.click(byId("members-submit"));
  await expect.poll(() => text("members-dialog-status")).toContain("We couldn’t confirm the removal. Try again.");
  expect(text("members-submit")).toContain("Try again");
  await focused("members-submit");
  answer(READ, { status: 503 });
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(to(SUB_REMOVE).map((c) => c.body)).toEqual([{ ids: [uuid(101)] }, { ids: [uuid(101)] }]);
  await shown("subscribers-reload");
  expect(text("subscribers-reconcile")).toContain("Reload the subscriber list to see the latest results.");
  expect(result()).toContain("Subscribers removed: 1.");
  await focused("subscribers-reload");
  srv.subCap = 40;
  const reads = to(READ).length;
  await userEvent.click(byId("subscribers-reload"));
  await expect.poll(() => subRows()).toEqual([uuid(102)]);
  expect(to(READ)).toHaveLength(reads + 1);
  expect(to(SUB_REMOVE)).toHaveLength(2); // only the read repeats
  expect(text("subscribers-count")).toContain("1/40");
  await focused(`subscribers-remove-${uuid(102)}`);
});

test("subscribers offline: Remove waits with the offline reason", async () => {
  serve({ subs: [sub(1)] });
  await ready();
  offline(true);
  await expect.poll(() => disabled(`subscribers-remove-${uuid(101)}`)).toBe(true);
  expect(disabled("subscribers-all")).toBe(true);
  byId(`subscribers-remove-${uuid(101)}`).click(); // a DOM click: Playwright refuses to press a held button
  expect(dialogOpen()).toBe(false);
});

test("subscribers stay listed after a Member removal, whose answer carries no subscriber fields", async () => {
  serve({ subs: [sub(1)] });
  await ready();
  await userEvent.click(byId(`members-remove-${uuid(1)}`));
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(result()).not.toBe("");
  expect(subRows()).toEqual([uuid(101)]);
  expect(text("subscribers-count")).toContain("1/50");
});

test("subscribers: when every chosen row was already gone, only the already-removed count is said", async () => {
  serve({ subs: [sub(1), sub(2)] });
  await ready();
  meanwhile(SUB_REMOVE, () => (srv.subs = srv.subs.filter((x) => x.id !== uuid(101))));
  await userEvent.click(byId(`subscribers-remove-${uuid(101)}`));
  await userEvent.click(byId("members-submit"));
  await expect.poll(dialogOpen).toBe(false);
  await expect.poll(result).toContain("Already removed: 1.");
  expect(result()).not.toContain("Subscribers removed");
});
