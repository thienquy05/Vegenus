import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { usageDate } from "@/lib/usage";
import { InvitesView } from "./invites-view";
import { useOnline } from "./parts";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// O16 Invite codes in a real browser (the approved O16 boards with the O16 deltas in `.design/members/CHECKS.md`). fetch
// is a small fake of the three invite routes holding what owner_invites_get, owner_create_invite_code and
// owner_revoke_invite_code do: the shared cap over accounts plus open and reserved codes, codes newest first, a create
// that answers the code once (409 cap_reached at the cap), and a revoke of open and reserved codes. Synthetic codes,
// UUIDs and placeholder labels only.
type State = "open" | "reserved" | "redeemed" | "revoked" | "expired";
type Code = { id: string; label: string | null; state: State; created_at: string; expires_at: string | null; reserved_until: string | null; redeemed_at: string | null; member_user_id: string | null };
type Srv = { cap: number; accounts: number; email_ready: boolean; codes: Code[]; made: number; lose: boolean };
const ZONE = "Asia/Ho_Chi_Minh";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = Date.UTC(2000, 0, 3);
const at = (minutes: number) => new Date(DAY + minutes * 60_000).toISOString();
const code = (n: number, state: State, more: Partial<Code> = {}): Code => ({
  id: uuid(n), label: `[LABEL_${n}]`, state, created_at: at(-n), expires_at: null, reserved_until: null, redeemed_at: null, member_user_id: null, ...more,
});
const synthetic = (n: number) => `TEST${n}-SYNTH`; // never a real code
const READ = "/api/owner/invites/get";
const CREATE = "/api/owner/invites";
const REVOKE = "/api/owner/invites/revoke";

let srv: Srv;
const live = () => srv.codes.filter((c) => c.state === "open" || c.state === "reserved").length;
const snapshot = () => ({ cap: srv.cap, used: srv.accounts + live(), email_ready: srv.email_ready, codes: srv.codes.map((c) => ({ ...c })) });
function create(body: { label?: unknown; expires_in_days?: unknown }) {
  const ok = (body.label === null || (typeof body.label === "string" && body.label.length >= 1 && body.label.length <= 40)) && [null, 7, 30].includes(body.expires_in_days as number | null);
  if (!ok) return { status: 400, body: null };
  if (srv.accounts + live() >= srv.cap) return { status: 409, body: { error: "cap_reached" } };
  const n = ++srv.made;
  const days = body.expires_in_days as number | null;
  srv.codes.unshift(code(100 + n, "open", { label: body.label as string | null, created_at: at(n), expires_at: days ? at(n + days * 1440) : null }));
  if (srv.lose) {
    srv.lose = false;
    return { status: 503, body: null };
  }
  return { status: 200, body: { code: synthetic(n), invites: snapshot() } };
}
function revoke(body: { id?: string }) {
  const found = srv.codes.find((c) => c.id === body.id);
  if (!found) return { status: 404, body: null };
  if (found.state === "open" || found.state === "reserved") found.state = "revoked";
  return { status: 200, body: { invites: snapshot() } };
}

type Reply = { status: number; body?: unknown } | "network";
let sent: { url: string; body: Record<string, unknown> }[] = [];
let overrides: Record<string, Reply[]> = {};
let gates: Record<string, Promise<void>[]> = {};
function serve(more: Partial<Srv> = {}) {
  srv = { cap: 50, accounts: 1, email_ready: false, codes: [], made: 0, lose: false, ...more };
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
        overrides[url]?.shift() ?? (url === READ ? { status: 200, body: { invites: snapshot() } } : url === CREATE ? create(body) : url === REVOKE ? revoke(body) : undefined);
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
const MIXED = () => [
  code(1, "open"),
  code(2, "reserved", { label: null, expires_at: at(7 * 1440), reserved_until: at(30) }),
  code(3, "redeemed", { redeemed_at: at(-1), member_user_id: uuid(201) }),
  code(4, "redeemed", { redeemed_at: at(-2) }), // its Member was removed
  code(5, "revoked"),
  code(6, "expired", { expires_at: at(-6) }),
];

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
  const onRemove = vi.fn();
  const onSetup = vi.fn();
  function Harness() {
    const online = useOnline();
    return createElement(InvitesView, { offline: !online, zone: ZONE, onBack, onRemove, onSetup });
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Harness));
  return { onBack, onRemove, onSetup };
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => host!.querySelector<T>(`#${CSS.escape(id)}`)!;
const has = (id: string) => !!host?.querySelector(`#${CSS.escape(id)}`);
const shown = (id: string) => expect.poll(() => has(id)).toBe(true);
const focused = (id: string) => expect.poll(() => document.activeElement?.id).toBe(id);
const text = (id: string) => (has(id) ? (byId(id).textContent ?? "") : "");
const disabled = (id: string) => byId(id).getAttribute("aria-disabled") === "true";
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => (has(d) ? text(d) : "")).join(" ");
const dialogOpen = () => byId<HTMLDialogElement>("invites-dialog").open;
const result = () => text("invites-result");
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
async function ready() {
  const callbacks = mount();
  await shown("invites-capacity");
  return callbacks;
}
async function openCreate() {
  await userEvent.click(byId("invites-create"));
  await focused("invites-label");
}

test("the list: the shared count and email notice in O15's place, each code's state and dates, Revoke on open and reserved, Remove account only with a Member", async () => {
  serve({ codes: MIXED() });
  await ready();
  await focused("invites-title");
  expect(sent).toEqual([{ url: READ, body: {} }]);
  expect(text("invites-title")).toContain("Invite codes");
  expect(text("invites-back")).toContain("Registered guests");
  expect(text("invites-capacity")).toContain("3/50 places used");
  expect(text("invites-capacity-help")).toContain("Includes accounts and open or reserved invite codes.");
  expect(text("invites-email")).toContain("Guests can’t finish signing up until email is set up.");
  expect(text("invites-email-create")).toContain("You can create invite codes while there’s space and you’re online.");
  expect(disabled("invites-create")).toBe(false);
  expect(text("invites-name-" + uuid(1))).toContain("[LABEL_1]");
  expect(text("invites-name-" + uuid(2))).toContain("No label");
  const states = [1, 2, 3, 4, 5, 6].map((n) => text(`invites-state-${uuid(n)}`));
  expect(states.map((s) => s.split(" / ")[0])).toEqual(["Open", "Reserved", "Redeemed", "Redeemed", "Revoked", "Expired"]);
  expect(states[5]).toContain("Đã hết hạn");
  const row = (n: number) => text(`invites-row-${uuid(n)}`);
  expect(row(1)).toContain(usageDate(at(-1), ZONE, "en"));
  expect(row(1)).toContain("None / Không hết hạn");
  expect(row(2)).toContain(usageDate(at(7 * 1440), ZONE, "en"));
  expect(row(2)).toContain(usageDate(at(30), ZONE, "en"));
  for (const n of [1, 2]) expect(has(`invites-revoke-${uuid(n)}`), `revoke ${n}`).toBe(true);
  for (const n of [3, 4, 5, 6]) expect(has(`invites-revoke-${uuid(n)}`), `revoke ${n}`).toBe(false);
  expect(has(`invites-remove-${uuid(3)}`)).toBe(true);
  for (const n of [1, 2, 4, 5, 6]) expect(has(`invites-remove-${uuid(n)}`), `remove ${n}`).toBe(false);
  expect(text("invites-lost")).toContain("A lost code is revoked and replaced, never recovered.");
  expect(host!.textContent).not.toMatch(/TEST\d-SYNTH|@/);
});

test("empty before email is set up: describes codes and the signup block without inviting anyone to sign up; Create is available", async () => {
  serve({ accounts: 0 });
  await ready();
  expect(text("invites-capacity")).toContain("0/50 places used");
  expect(text("invites-empty")).toContain("No invite codes yet.");
  expect(text("invites-empty")).not.toMatch(/sign up now|đăng ký ngay/i);
  expect(text("invites-email")).toContain("Email isn’t set up yet");
  expect(disabled("invites-create")).toBe(false);
  cleanup();
  serve({ accounts: 0, email_ready: true });
  await ready();
  expect(has("invites-email")).toBe(false);
});

test("Create sends the label and expiry, says Creating code…, then shows the code once with Copy, the warning and the email notice", async () => {
  serve();
  await ready();
  await openCreate();
  expect(text("invites-dialog-title")).toContain("Create code");
  expect(text("invites-dialog")).toContain("Email isn’t set up yet");
  expect(byId<HTMLInputElement>("invites-label").maxLength).toBe(40);
  expect(described("invites-label")).toContain("Up to 40 characters.");
  expect(byId<HTMLInputElement>("invites-expiry-none").checked).toBe(true);
  for (const [id, words] of [["invites-expiry-none", "None"], ["invites-expiry-7", "7 days"], ["invites-expiry-30", "30 days"]]) expect(byId(id).closest("label")!.textContent).toContain(words);
  await userEvent.type(byId("invites-label"), "  [[LABEL_NEW] ");
  await userEvent.click(byId("invites-expiry-30"));
  const release = hold(CREATE);
  await userEvent.click(byId("invites-submit"));
  await expect.poll(() => text("invites-dialog-status")).toContain("Creating code…");
  expect(disabled("invites-submit")).toBe(true);
  expect(disabled("invites-cancel")).toBe(true);
  expect(byId<HTMLInputElement>("invites-label").readOnly).toBe(true);
  byId("invites-submit").click();
  await userEvent.keyboard("{Escape}");
  expect(dialogOpen()).toBe(true);
  release();
  await shown("invites-code");
  expect(to(CREATE).map((c) => c.body)).toEqual([{ label: "[LABEL_NEW]", expires_in_days: 30 }]);
  expect(text("invites-code")).toBe(synthetic(1));
  expect(text("invites-dialog-title")).toContain("Invite code");
  expect(text("invites-once")).toContain("This is the only time the code is shown.");
  expect(byId("invites-dialog").getAttribute("aria-describedby")).toContain("invites-once");
  expect(text("invites-dialog")).toContain("Email isn’t set up yet");
  await focused("invites-copy");
  expect(text("invites-capacity")).toContain("2/50 places used"); // from the create answer
  expect(text(`invites-name-${uuid(101)}`)).toContain("[LABEL_NEW]");
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await userEvent.click(byId("invites-copy"));
  expect(write).toHaveBeenCalledWith(synthetic(1));
  await expect.poll(() => text("invites-dialog-status")).toContain("Code copied.");
});

test("closing the show-once panel hides the code for good: not in the page, not after a re-render, not after leaving and coming back, never stored", async () => {
  serve();
  const { onBack } = await ready();
  await openCreate();
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  await userEvent.click(byId("invites-close"));
  await expect.poll(dialogOpen).toBe(false);
  await focused("invites-create");
  expect(host!.innerHTML).not.toContain(synthetic(1));
  offline(true); // re-renders with the kept snapshot
  await shown("invites-offline");
  offline(false);
  await expect.poll(() => to(READ)).toHaveLength(2);
  await expect.poll(() => has("invites-offline")).toBe(false);
  expect(host!.innerHTML).not.toContain(synthetic(1));
  await userEvent.click(byId("invites-back"));
  expect(onBack).toHaveBeenCalledOnce();
  cleanup();
  await ready(); // the way back from O15 mounts O16 again
  expect(host!.innerHTML).not.toContain(synthetic(1));
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(synthetic(1));
  expect(JSON.stringify({ ...localStorage })).not.toContain(synthetic(1));
  expect(location.href).not.toContain(synthetic(1));
  expect(JSON.stringify(history.state)).not.toContain(synthetic(1));
  // Escape closes it for good too; a blank label and None send nulls.
  await openCreate();
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  expect(to(CREATE).at(-1)!.body).toEqual({ label: null, expires_in_days: null });
  await userEvent.keyboard("{Escape}");
  await expect.poll(dialogOpen).toBe(false);
  expect(host!.innerHTML).not.toContain(synthetic(2));
  await focused("invites-create");
});

// The code exists only in the show-once panel: no background read may start or land while it is open, so a reconnect
// that would answer 401 waits until Close, and the deferred read after a create with an unusable list does too.
test("the show-once panel is never replaced by a background read: a reconnect answering 401 runs only after Close", async () => {
  serve();
  await ready();
  await openCreate();
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  answer(READ, { status: 401 });
  offline(true);
  offline(false);
  await new Promise((r) => setTimeout(r, 100));
  expect(text("invites-code")).toBe(synthetic(1));
  expect(dialogOpen()).toBe(true);
  await userEvent.click(byId("invites-close"));
  await shown("invites-signin");
  await focused("invites-signin");
  expect(to(READ)).toHaveLength(2);
  expect(host!.innerHTML).not.toContain(synthetic(1));
});

test("a reconnect while the create is still in flight waits too: the code stays until Escape, then the 401 shows", async () => {
  serve();
  await ready();
  await openCreate();
  const release = hold(CREATE);
  answer(READ, { status: 401 });
  await userEvent.click(byId("invites-submit"));
  offline(true);
  offline(false);
  release();
  await shown("invites-code");
  await new Promise((r) => setTimeout(r, 100));
  expect(text("invites-code")).toBe(synthetic(1));
  expect(to(READ)).toHaveLength(1);
  await userEvent.keyboard("{Escape}");
  await shown("invites-signin");
  expect(to(READ)).toHaveLength(2);
  expect(host!.innerHTML).not.toContain(synthetic(1));
});

test("a create whose list is unusable shows the code and reads the list only after Close", async () => {
  serve();
  await ready();
  await openCreate();
  answer(CREATE, { status: 200, body: { code: synthetic(9), invites: null } });
  answer(READ, { status: 401 });
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  await new Promise((r) => setTimeout(r, 100));
  expect(text("invites-code")).toBe(synthetic(9));
  expect(to(READ)).toHaveLength(1);
  await userEvent.click(byId("invites-close"));
  await shown("invites-signin");
  expect(to(READ)).toHaveLength(2);
});

test("a label the shared rule refuses shows its error on the field and sends nothing; Cancel and Escape return to Create", async () => {
  serve();
  await ready();
  await openCreate();
  await userEvent.type(byId("invites-label"), "bad‮name");
  await userEvent.click(byId("invites-submit"));
  await focused("invites-label");
  expect(byId("invites-label").getAttribute("aria-invalid")).toBe("true");
  expect(text("invites-label-error")).toContain("Remove control or bidirectional characters.");
  expect(to(CREATE)).toHaveLength(0);
  await userEvent.click(byId("invites-cancel"));
  await focused("invites-create");
  await openCreate();
  expect(byId<HTMLInputElement>("invites-label").value).toBe(""); // a new dialog starts clean
  await userEvent.keyboard("{Escape}");
  await focused("invites-create");
});

test("an unconfirmed create keeps the dialog with Try again and reads the list, so a code you never saw can be revoked", async () => {
  serve({ lose: true });
  await ready();
  await openCreate();
  await userEvent.type(byId("invites-label"), "[[LABEL_LOST]");
  await userEvent.click(byId("invites-submit"));
  await expect.poll(() => text("invites-dialog-status")).toContain("Couldn’t confirm the new code. Revoke any code you didn’t receive, then try again.");
  expect(text("invites-submit")).toContain("Try again");
  await focused("invites-submit");
  await expect.poll(() => to(READ)).toHaveLength(2);
  await expect.poll(() => text(`invites-name-${uuid(101)}`)).toContain("[LABEL_LOST]"); // the list draws after the read
  expect(text("invites-capacity")).toContain("2/50 places used");
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  expect(text("invites-code")).toBe(synthetic(2));
});

test("cap_reached from a stale below-cap view: the rejection is explained, a fresh read sets a full count, Create waits with the current reason", async () => {
  serve({ accounts: 49 });
  await ready();
  expect(text("invites-capacity")).toContain("49/50 places used");
  expect(disabled("invites-create")).toBe(false);
  srv.codes.unshift(code(9, "open")); // another session used the last place
  await openCreate();
  await userEvent.click(byId("invites-submit"));
  await expect.poll(dialogOpen).toBe(false);
  await shown("invites-rejected");
  expect(text("invites-rejected")).toContain("The code wasn’t created: the shared limit had been reached.");
  await expect.poll(() => to(READ)).toHaveLength(2);
  await expect.poll(() => text("invites-capacity")).toContain("50/50 places used");
  expect(disabled("invites-create")).toBe(true);
  expect(text("invites-cap-reason")).toContain("The shared limit is reached.");
  expect(described("invites-create")).toContain("The shared limit is reached.");
  expect(described("invites-create")).toContain("The code wasn’t created");
  expect(has("invites-email-create")).toBe(false);
  await focused("invites-create");
  byId("invites-create").click();
  expect(dialogOpen()).toBe(false);
});

test("cap_reached with a below-cap fresh read: the count is fresh and Create is available, with the rejection still explained", async () => {
  serve({ accounts: 40 });
  await ready();
  answer(CREATE, { status: 409, body: { error: "cap_reached" } });
  await openCreate();
  await userEvent.click(byId("invites-submit"));
  await shown("invites-rejected");
  await expect.poll(() => to(READ)).toHaveLength(2);
  expect(text("invites-capacity")).toContain("40/50 places used");
  expect(disabled("invites-create")).toBe(false);
  expect(has("invites-cap-reason")).toBe(false);
  expect(text("invites-rejected")).toContain("The code wasn’t created: the shared limit had been reached.");
  expect(has("invites-email-create")).toBe(true);
  await openCreate(); // a new attempt clears the old explanation once it succeeds
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  expect(has("invites-rejected")).toBe(false);
});

test("Revoke confirms on open and reserved codes, says Revoking code…, then shows the revoked state; Cancel and Escape return to Revoke", async () => {
  serve({ codes: MIXED() });
  await ready();
  await userEvent.click(byId(`invites-revoke-${uuid(2)}`));
  await focused("invites-cancel");
  expect(text("invites-dialog-title")).toContain("Revoke code?");
  expect(text("invites-dialog")).toContain("This code will no longer work.");
  expect(text("invites-dialog")).toContain("No label");
  await userEvent.keyboard("{Escape}");
  await focused(`invites-revoke-${uuid(2)}`);
  await userEvent.click(byId(`invites-revoke-${uuid(1)}`));
  await userEvent.click(byId("invites-cancel"));
  await focused(`invites-revoke-${uuid(1)}`);
  expect(text("invites-dialog")).not.toContain("[LABEL_1]"); // closed dialogs hold nothing
  await userEvent.click(byId(`invites-revoke-${uuid(1)}`));
  expect(text("invites-dialog")).toContain("[LABEL_1]");
  const release = hold(REVOKE);
  await userEvent.click(byId("invites-submit"));
  await expect.poll(() => text("invites-dialog-status")).toContain("Revoking code…");
  expect(disabled("invites-submit")).toBe(true);
  byId("invites-submit").click();
  await userEvent.keyboard("{Escape}");
  expect(dialogOpen()).toBe(true);
  release();
  await expect.poll(dialogOpen).toBe(false);
  expect(to(REVOKE).map((c) => c.body)).toEqual([{ id: uuid(1) }]);
  expect(text(`invites-state-${uuid(1)}`)).toContain("Revoked");
  expect(has(`invites-revoke-${uuid(1)}`)).toBe(false);
  expect(text("invites-capacity")).toContain("2/50 places used");
  expect(result()).toContain("Code revoked.");
  await focused(`invites-name-${uuid(1)}`);
});

test("Revoke failures: 503 keeps the dialog with Try again; 404 says the code is gone and reads the list", async () => {
  serve({ codes: MIXED() });
  await ready();
  answer(REVOKE, { status: 503 });
  await userEvent.click(byId(`invites-revoke-${uuid(1)}`));
  await userEvent.click(byId("invites-submit"));
  await expect.poll(() => text("invites-dialog-status")).toContain("Couldn’t confirm the revoke. Try again.");
  await focused("invites-submit");
  expect(text("invites-submit")).toContain("Try again");
  await userEvent.click(byId("invites-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(to(REVOKE).map((c) => c.body)).toEqual([{ id: uuid(1) }, { id: uuid(1) }]);
  answer(REVOKE, { status: 404 });
  await userEvent.click(byId(`invites-revoke-${uuid(2)}`));
  await userEvent.click(byId("invites-submit"));
  await expect.poll(dialogOpen).toBe(false);
  expect(result()).toContain("This code is no longer listed.");
  await expect.poll(() => to(READ)).toHaveLength(2);
  await focused("invites-title");
});

test("Remove account opens O15 with the code's Member; none is offered once the Member is gone", async () => {
  serve({ codes: MIXED() });
  const { onRemove } = await ready();
  expect(text(`invites-remove-${uuid(3)}`)).toContain("Remove account");
  await userEvent.click(byId(`invites-remove-${uuid(3)}`));
  expect(onRemove).toHaveBeenCalledWith(uuid(201));
});

test("401, 403 and setup on a create or a revoke close the dialog, clear the list and focus Sign in, Log out or Open setup", async () => {
  const cases: [Reply, string, string][] = [
    [{ status: 401 }, "invites-signin", "Your session expired."],
    [{ status: 403 }, "invites-logout", "Access is no longer available."],
    [{ status: 409, body: { error: "setup_not_finished" } }, "invites-setup", "Finish setup first."],
  ];
  for (const url of [CREATE, REVOKE]) {
    for (const [reply, target, words] of cases) {
      serve({ codes: MIXED() });
      await ready();
      answer(url, reply);
      if (url === CREATE) await openCreate();
      else await userEvent.click(byId(`invites-revoke-${uuid(1)}`));
      await userEvent.click(byId("invites-submit"));
      await focused(target);
      expect(dialogOpen(), words).toBe(false);
      expect(has("invites-capacity")).toBe(false);
      expect(has(`invites-row-${uuid(1)}`)).toBe(false);
      expect(result()).toContain(words);
      expect(text("invites-error")).toContain(words);
      cleanup();
    }
  }
});

test("read failures: 503 offers Try again; 401 offers Sign in in a new tab and Try again; offline before the first read waits for reconnecting", async () => {
  serve();
  answer(READ, { status: 503 });
  mount();
  await focused("invites-retry");
  expect(text("invites-error")).toContain("Couldn’t load this. Try again.");
  await userEvent.click(byId("invites-retry"));
  await shown("invites-capacity");
  cleanup();
  serve();
  answer(READ, { status: 401 });
  mount();
  await focused("invites-signin");
  expect(byId("invites-signin").getAttribute("href")).toBe("/login?next=%2Fapp");
  expect(byId("invites-signin").getAttribute("target")).toBe("_blank");
  await userEvent.click(byId("invites-retry"));
  await shown("invites-capacity");
  expect(result()).toBe("");
  cleanup();
  serve();
  offline(true);
  answer(READ, "network");
  mount();
  await shown("invites-error");
  expect(text("invites-error")).toContain("You’re offline.");
  expect(has("invites-capacity")).toBe(false);
  offline(false);
  await shown("invites-capacity");
});

test("offline with a snapshot: Last known, Create and Revoke wait with the reason; Remove account still navigates", async () => {
  serve({ codes: MIXED() });
  const { onRemove } = await ready();
  offline(true);
  await shown("invites-offline");
  expect(text("invites-offline")).toContain("Last known");
  expect(disabled("invites-create")).toBe(true);
  expect(described("invites-create")).toContain("You’re offline.");
  expect(disabled(`invites-revoke-${uuid(1)}`)).toBe(true);
  expect(has("invites-email-create")).toBe(false);
  byId("invites-create").click();
  byId(`invites-revoke-${uuid(1)}`).click();
  expect(dialogOpen()).toBe(false);
  await userEvent.click(byId(`invites-remove-${uuid(3)}`));
  expect(onRemove).toHaveBeenCalledWith(uuid(201));
});

test("long labels and Vietnamese at 320 px with 200 % text, also in the dialogs: nothing scrolls sideways and every target stays 44 px", async () => {
  serve({ codes: [code(1, "open", { label: "[LABEL_LONG_PLACEHOLDER]".repeat(2).slice(0, 40) }), ...MIXED().slice(1)] });
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  await ready();
  const check = (scope: string) => {
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    for (const el of host!.querySelectorAll<HTMLElement>(`${scope} button, ${scope} a, ${scope} input:not([type=radio])`)) {
      const box = el.getBoundingClientRect();
      if (!box.width) continue;
      expect(box.height, el.id).toBeGreaterThanOrEqual(44);
      expect(box.width, el.id).toBeGreaterThanOrEqual(44);
      expect(box.right, el.id).toBeLessThanOrEqual(320.5);
    }
  };
  check("main");
  await openCreate();
  check("dialog");
  expect(byId("invites-expiry-7").closest("label")!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await userEvent.click(byId("invites-submit"));
  await shown("invites-code");
  check("dialog");
});
