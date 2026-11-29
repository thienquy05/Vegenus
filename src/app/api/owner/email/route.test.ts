import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.10: O14's email read, save and test send (data model §3.7; S18, E39, Q37). The database decides the owner, the
// settings and the log; the routes add whether mail is configured, check the call's shape and turn each answer into
// one the screen can act on. Until mail is configured nothing is sent and the test answers not_ready.
const getUser = vi.fn();
const rpc = vi.fn();
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
const job = vi.hoisted(() => ({ sendTest: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
vi.mock("@/lib/email", () => mail);
vi.mock("@/lib/email-job", () => job);
const save = (await import("./route")).POST;
const get = (await import("./get/route")).POST;
const sendTest = (await import("./test/route")).POST;
const testDuration = (await import("./test/route")).maxDuration;

test("the test send may run its one retry (two 5 s waits and 2 s) inside the function limit", () => {
  expect(testDuration).toBe(30);
});

const call = (handler: typeof save, path: string, body?: unknown, origin = "http://localhost:3000") =>
  handler(
    new NextRequest(`http://localhost:3000/api/owner/email${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const SETTINGS = { address: "owner@example.test", reminder_lead_days: 7, digest_enabled: true, version: 1, sent_today: 0, daily_cap: 90, sends: [] };
const TARGET = { page_id: "00000000-0000-0000-0000-00000000000a", address: "owner@example.test", lang: "en" };
const SAVE = { reminder_lead_days: 10, digest_enabled: false, version: 1 };

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000e1" } } });
  rpc.mockReset();
  mail.mailReady.mockReset().mockReturnValue(false);
  job.sendTest.mockReset().mockResolvedValue({ status: "sent" });
});

test("read answers the settings with whether mail is set up, with no-store", async () => {
  rpc.mockResolvedValue({ data: SETTINGS, error: null });
  const res = await call(get, "/get");
  expect([res.status, await res.json()]).toEqual([200, { email: { ready: false, ...SETTINGS } }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("owner_email_get");
  mail.mailReady.mockReturnValue(true);
  expect((await (await call(get, "/get")).json()).email.ready).toBe(true);
});

test("every route: another origin, no session, not the owner, before Finish, an outage", async () => {
  for (const [handler, path, body] of [
    [get, "/get", undefined],
    [save, "", SAVE],
    [sendTest, "/test", undefined],
  ] as const) {
    expect((await call(handler, path, body, "https://evil.example")).status).toBe(403);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await call(handler, path, body)).status).toBe(401);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect((await call(handler, path, body)).status).toBe(403);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "55000" } });
    const early = await call(handler, path, body);
    expect([early.status, await early.json()]).toEqual([409, { error: "setup_not_finished" }]);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    expect((await call(handler, path, body)).status).toBe(503);
  }
  expect(job.sendTest).not.toHaveBeenCalled();
});

test("a save passes the values on, works while mail is not set up, and answers a moved version as a conflict", async () => {
  rpc.mockResolvedValueOnce({ data: { ...SETTINGS, reminder_lead_days: 10, digest_enabled: false, version: 2 }, error: null });
  const saved = await call(save, "", SAVE);
  expect(rpc).toHaveBeenCalledWith("owner_email_save", { reminder_lead_days: 10, digest_enabled: false, expected_version: 1 });
  expect([saved.status, await saved.json()]).toEqual([200, { email: { ready: false, ...SETTINGS, reminder_lead_days: 10, digest_enabled: false, version: 2 } }]);
  rpc.mockResolvedValueOnce({ data: null, error: null });
  const conflict = await call(save, "", SAVE);
  expect([conflict.status, await conflict.json()]).toEqual([409, { error: "conflict" }]);
});

test("a malformed save is refused before the database", async () => {
  for (const body of [
    null,
    [],
    {},
    { ...SAVE, reminder_lead_days: 0 },
    { ...SAVE, reminder_lead_days: 31 },
    { ...SAVE, reminder_lead_days: 7.5 },
    { ...SAVE, reminder_lead_days: "7" },
    { ...SAVE, digest_enabled: "true" },
    { ...SAVE, version: 0 },
    { ...SAVE, version: 2 ** 31 },
    { ...SAVE, extra: 1 },
    { reminder_lead_days: 7, digest_enabled: true },
  ]) {
    expect((await call(save, "", body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("a test send while mail is not set up answers not_ready and sends nothing", async () => {
  rpc.mockResolvedValue({ data: TARGET, error: null });
  const res = await call(sendTest, "/test");
  expect([res.status, await res.json()]).toEqual([200, { status: "not_ready" }]);
  expect(rpc).toHaveBeenCalledWith("owner_email_target");
  expect(job.sendTest).not.toHaveBeenCalled();
});

test("a test send goes to the owner's target and answers each status; the limit is a 429 in seconds", async () => {
  mail.mailReady.mockReturnValue(true);
  rpc.mockResolvedValue({ data: TARGET, error: null });
  for (const status of ["sent", "failed", "suppressed", "cap_reached"]) {
    job.sendTest.mockResolvedValueOnce({ status });
    const res = await call(sendTest, "/test");
    expect([res.status, await res.json()], status).toEqual([200, { status }]);
  }
  expect(job.sendTest).toHaveBeenCalledWith(TARGET);
  job.sendTest.mockResolvedValueOnce({ status: "rate_limited", retry_after: 3600 });
  const limited = await call(sendTest, "/test");
  expect([limited.status, await limited.json()]).toEqual([429, { error: "rate_limited", retry_after: 3600 }]);
  job.sendTest.mockRejectedValueOnce(new Error("database down"));
  expect((await call(sendTest, "/test")).status).toBe(503);
});

// owner_email_target is null when the owner's account has no address: nothing can be sent, which the screen shows as a
// failed test, not an outage.
test("a test send with no owner address answers failed and sends nothing", async () => {
  mail.mailReady.mockReturnValue(true);
  rpc.mockResolvedValue({ data: null, error: null });
  const res = await call(sendTest, "/test");
  expect([res.status, await res.json()]).toEqual([200, { status: "failed" }]);
  expect(job.sendTest).not.toHaveBeenCalled();
});

// T3.7 (O14, data model §3.7): the subscriber digest switch rides on the same save, version check and conflict answer;
// left out, the database keeps it as it is (the three-field save still works).
test("a save may carry the subscriber switch; a malformed one is refused before the database", async () => {
  rpc.mockResolvedValue({ data: { ...SETTINGS, version: 2 }, error: null });
  expect((await call(save, "", { ...SAVE, notify_subscribers: true })).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("owner_email_save", { reminder_lead_days: 10, digest_enabled: false, expected_version: 1, notify_subscribers: true });
  rpc.mockClear();
  for (const body of [{ ...SAVE, notify_subscribers: "true" }, { ...SAVE, notify_subscribers: null }, { ...SAVE, notify_subscribers: true, extra: 1 }]) {
    expect((await call(save, "", body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null, error: null });
  expect((await call(save, "", { ...SAVE, notify_subscribers: false })).status).toBe(409);
});
