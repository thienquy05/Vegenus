import { beforeEach, expect, test, vi } from "vitest";

// T3.10 (S18, E39, E58): the daily email step and the test send. Each message is claimed in the database first
// (dedupe key, suppression, daily cap, test limit), then sent with the key as the provider's Idempotency-Key, then its
// result recorded; a first failure is retried once, about 2 s later in the same run, with the same key and body.
// Nothing runs while mail is not configured.
const db = vi.hoisted(() => ({
  emailPages: vi.fn(),
  claimEmail: vi.fn(),
  emailResult: vi.fn(),
  emailSweep: vi.fn(),
}));
const mail = vi.hoisted(() => ({ sendEmail: vi.fn(), mailReady: vi.fn() }));
const timers = vi.hoisted(() => ({ setTimeout: vi.fn() }));
vi.mock("./server-db", () => db);
vi.mock("./email", () => mail);
vi.mock("node:timers/promises", () => timers);
const { runEmailJob, sendTest } = await import("./email-job");

const PAGE_ID = "00000000-0000-0000-0000-00000000000a";
const TARGET = { page_id: PAGE_ID, address: "owner@example.test", lang: "en" as const };
const REMINDER = `reminder:00000000-0000-0000-0000-0000000001a1:2027-02-28`;
const DIGEST = `wish_digest:${PAGE_ID}:2027-02-25`;
// The database's answer to each attempt: a provider id means sent; a first failure stays queued, a second is final.
const tries = new Map<string, number>();
const result = async (id: string, provider: string | null) => {
  tries.set(id, (tries.get(id) ?? 0) + 1);
  return provider ? "sent" : tries.get(id)! >= 2 ? "failed" : "queued";
};

beforeEach(() => {
  vi.useRealTimers();
  tries.clear();
  process.env.VEGENUS_SITE_URL = "https://vegenus.example.test/";
  mail.mailReady.mockReset().mockReturnValue(true);
  mail.sendEmail.mockReset().mockResolvedValue("provider-1");
  timers.setTimeout.mockReset().mockResolvedValue(undefined);
  db.emailPages.mockReset().mockResolvedValue([{ ...TARGET, pending: 2, reminders: [{ key: REMINDER, date: "2027-02-28" }], digest: DIGEST }]);
  db.claimEmail.mockReset().mockImplementation(async (key: string) => ({ status: "claimed", id: `id-${key.split(":")[0]}`, ...(key === DIGEST ? { wish_count: 2 } : {}) }));
  db.emailResult.mockReset().mockImplementation(result);
  db.emailSweep.mockReset().mockResolvedValue(0);
});

test("not configured: nothing is read or sent", async () => {
  mail.mailReady.mockReturnValue(false);
  expect(await runEmailJob(new Date())).toBeNull();
  expect(db.emailPages).not.toHaveBeenCalled();
  expect(db.emailSweep).not.toHaveBeenCalled();
  expect(mail.sendEmail).not.toHaveBeenCalled();
});

test("a due reminder and the digest are claimed, sent with their key and recorded", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await runEmailJob(new Date())).toEqual({ sent: 2, failed: 0, suppressed: 0, cap_reached: 0 });
  expect(db.claimEmail.mock.calls).toEqual([
    [REMINDER, PAGE_ID, "reminder", "owner@example.test"],
    [DIGEST, PAGE_ID, "wish_digest", "owner@example.test"],
  ]);
  const [reminder, digest] = mail.sendEmail.mock.calls.map((c) => c[0]);
  expect(reminder).toMatchObject({ to: "owner@example.test", subject: "An anniversary is coming up", idempotencyKey: REMINDER });
  expect(reminder.text).toContain("February 28, 2027");
  expect(reminder.text).toContain("https://vegenus.example.test/login?next=/app");
  expect(reminder.text.startsWith("Hi,")).toBe(true);
  expect(digest).toMatchObject({ idempotencyKey: DIGEST });
  expect(digest.text).toContain("2 wishes are waiting for your review.");
  expect(db.emailResult.mock.calls).toEqual([["id-reminder", "provider-1"], ["id-wish_digest", "provider-1"]]);
  expect(timers.setTimeout).not.toHaveBeenCalled();
  // Leftover queued rows of an earlier run are closed first, never resent.
  expect(db.emailSweep).toHaveBeenCalledOnce();
  expect(db.emailSweep.mock.invocationCallOrder[0]).toBeLessThan(db.claimEmail.mock.invocationCallOrder[0]);
  // E58: the run is logged with its counts, never an address.
  expect(JSON.stringify(log.mock.calls)).not.toContain("owner@example.test");
  log.mockRestore();
});

test("nothing due: nothing is sent and the counts are zero (E58)", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.emailPages.mockResolvedValue([{ ...TARGET, pending: 0, reminders: [], digest: null }]);
  expect(await runEmailJob(new Date())).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0 });
  expect(mail.sendEmail).not.toHaveBeenCalled();
});

test("a first failure is retried once in the same run, about 2 s later, with the same key and body", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.emailPages.mockResolvedValue([{ ...TARGET, pending: 2, reminders: [{ key: REMINDER, date: "2027-02-28" }], digest: null }]);
  mail.sendEmail.mockResolvedValueOnce(null);
  expect(await runEmailJob(new Date())).toEqual({ sent: 1, failed: 0, suppressed: 0, cap_reached: 0 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(2);
  expect(mail.sendEmail.mock.calls[1]).toEqual(mail.sendEmail.mock.calls[0]);
  expect(mail.sendEmail.mock.calls[0][0]).toMatchObject({ idempotencyKey: REMINDER });
  expect(timers.setTimeout).toHaveBeenCalledExactlyOnceWith(2_000);
  expect(timers.setTimeout.mock.invocationCallOrder[0]).toBeGreaterThan(db.emailResult.mock.invocationCallOrder[0]);
  expect(db.emailResult.mock.calls).toEqual([["id-reminder", null], ["id-reminder", "provider-1"]]);
  expect(tries.get("id-reminder")).toBe(2); // attempts 2

  mail.sendEmail.mockReset().mockResolvedValue(null);
  tries.clear();
  expect(await runEmailJob(new Date())).toEqual({ sent: 0, failed: 1, suppressed: 0, cap_reached: 0 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(2);
  expect(mail.sendEmail.mock.calls[1]).toEqual(mail.sendEmail.mock.calls[0]);
  expect(tries.get("id-reminder")).toBe(2); // never a third attempt
});

test("a result the database no longer accepts (a row already closed) counts as failed, with no second send", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.emailPages.mockResolvedValue([{ ...TARGET, pending: 0, reminders: [{ key: REMINDER, date: "2027-02-28" }], digest: null }]);
  db.emailResult.mockResolvedValueOnce(null);
  expect(await runEmailJob(new Date())).toEqual({ sent: 0, failed: 1, suppressed: 0, cap_reached: 0 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(1);
});

test("refused claims send nothing", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.claimEmail.mockImplementation(async (key: string) => (key === DIGEST ? { status: "cap_reached" } : { status: "claimed", id: "id-r" }));
  expect(await runEmailJob(new Date())).toEqual({ sent: 1, failed: 0, suppressed: 0, cap_reached: 1 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(1);
  mail.sendEmail.mockClear();
  db.claimEmail.mockResolvedValue({ status: "duplicate" });
  await runEmailJob(new Date());
  db.claimEmail.mockResolvedValue({ status: "suppressed" });
  expect(await runEmailJob(new Date())).toMatchObject({ suppressed: 2 });
  expect(mail.sendEmail).not.toHaveBeenCalled();
});

test("no new send starts once about 40 s of the run have passed; the rest stays due for the next run", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await runEmailJob(new Date(Date.now() - 41_000))).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0 });
  expect(db.claimEmail).not.toHaveBeenCalled();
  // The reminder's send uses the time up: the digest is not claimed.
  vi.useFakeTimers({ toFake: ["Date"] });
  const started = new Date();
  mail.sendEmail.mockImplementation(async () => (vi.setSystemTime(started.getTime() + 40_500), "provider-1"));
  expect(await runEmailJob(started)).toEqual({ sent: 1, failed: 0, suppressed: 0, cap_reached: 0 });
  expect(db.claimEmail.mock.calls.map((c) => c[0])).toEqual([REMINDER]);
});

test("a test send goes to the owner's own address with a fresh key, retries once and answers sent or failed", async () => {
  expect(await sendTest(TARGET)).toEqual({ status: "sent" });
  const [key, page, template, address] = db.claimEmail.mock.calls[0];
  expect([page, template, address]).toEqual([PAGE_ID, "test", "owner@example.test"]);
  expect(key).toMatch(/^test:[0-9a-f-]{36}$/);
  expect(mail.sendEmail.mock.calls[0][0]).toMatchObject({ to: "owner@example.test", idempotencyKey: key, subject: "Test email from Vegenus" });
  db.claimEmail.mockResolvedValue({ status: "claimed", id: "id-t2" });
  mail.sendEmail.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce("provider-2");
  expect(await sendTest(TARGET)).toEqual({ status: "sent" });
  expect(mail.sendEmail.mock.calls[1]).toEqual(mail.sendEmail.mock.calls[0]);
  expect(mail.sendEmail.mock.calls[0][0].idempotencyKey).not.toBe(key);
  db.claimEmail.mockResolvedValue({ status: "claimed", id: "id-t3" });
  mail.sendEmail.mockReset().mockResolvedValue(null);
  expect(await sendTest(TARGET)).toEqual({ status: "failed" });
  expect(mail.sendEmail).toHaveBeenCalledTimes(2);
  db.claimEmail.mockResolvedValueOnce({ status: "rate_limited", retry_after: 600 });
  expect(await sendTest(TARGET)).toEqual({ status: "rate_limited", retry_after: 600 });
  db.claimEmail.mockResolvedValueOnce({ status: "suppressed" });
  expect(await sendTest(TARGET)).toEqual({ status: "suppressed" });
});
