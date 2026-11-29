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
  updatesPages: vi.fn(),
  claimUpdates: vi.fn(),
  updatesRetry: vi.fn(),
  updatesDone: vi.fn(),
}));
const mail = vi.hoisted(() => ({ sendEmail: vi.fn(), mailReady: vi.fn() }));
const timers = vi.hoisted(() => ({ setTimeout: vi.fn() }));
vi.mock("./server-db", () => db);
vi.mock("./email", () => mail);
vi.mock("node:timers/promises", () => timers);
process.env.VEGENUS_HMAC_SECRET = "test-secret";
const { runEmailJob, runUpdatesJob, sendTest } = await import("./email-job");
const { readUnsubscribe } = await import("./join");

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

// T3.7 the updates digest (token flow §10.5; S18, E50, E58): per due page, oldest first, one mail per address, each
// claimed through the dispatch gate and looked at again before the one retry; the count comes from the claim; the
// page's baseline moves only once every recipient was claimed or skipped; the cap or the time budget leaves the rest due.
const SUB = "00000000-0000-0000-0000-0000000005a1";
const MEMBER = "00000000-0000-0000-0000-0000000000d1";
const CONFIRMED = 1_764_000_000; // the subscription's confirmation time, in its unsubscribe link (L3)
const CONSENTED = 1_763_000_000; // the Member's consent time, in its unsubscribe link
const UPAGE = { page_id: PAGE_ID, count: 2, vanity_name: null, recipients: [
  { address: "sub1@example.test", lang: "en", subscription: SUB, confirmed: CONFIRMED, member: null },
  { address: "member1@example.test", lang: "vi", subscription: null, confirmed: CONSENTED, member: MEMBER },
] };
const ukey = (address: string) => `updates:${PAGE_ID}:2027-02-25:${address.length.toString(16).padStart(64, "0")}`;
const unsubscribeOf = (text: string) => readUnsubscribe(decodeURIComponent(/\/unsubscribe#(\S+)/.exec(text)![1]));

function updatesSetup() {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.updatesPages.mockReset().mockResolvedValue([UPAGE]);
  db.claimUpdates.mockReset().mockImplementation(async (_page: string, address: string) => ({ status: "claimed", id: `id-${address}`, key: ukey(address), count: 3 }));
  db.updatesRetry.mockReset().mockResolvedValue(true);
  db.updatesDone.mockReset().mockResolvedValue(undefined);
}

test("not configured: no digest is read or sent", async () => {
  updatesSetup();
  mail.mailReady.mockReturnValue(false);
  expect(await runUpdatesJob(new Date())).toBeNull();
  expect(db.updatesPages).not.toHaveBeenCalled();
});

test("each recipient is claimed through the gate and gets the count, the site link and its own unsubscribe link", async () => {
  updatesSetup();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 2, failed: 0, suppressed: 0, cap_reached: 0, skipped: 0 });
  expect(db.claimUpdates.mock.calls).toEqual([[PAGE_ID, "sub1@example.test"], [PAGE_ID, "member1@example.test"]]);
  expect(db.claimEmail).not.toHaveBeenCalled();
  const [toSub, toMember] = mail.sendEmail.mock.calls.map((c) => c[0]);
  expect(toSub).toMatchObject({ to: "sub1@example.test", idempotencyKey: ukey("sub1@example.test"), subject: "New memories were added" });
  expect(toSub.text).toContain("3 new memories were added"); // the claim's recount, not the listing's 2
  expect(toSub.text).toContain("https://vegenus.example.test/g\n"); // a Token-only page: the site's tap-the-tag notice
  expect(unsubscribeOf(toSub.text)).toEqual({ kind: "s", id: SUB, confirmed: CONFIRMED });
  expect(toMember.text).toContain("C\u00f3 3 k\u1ef7 ni\u1ec7m m\u1edbi");
  expect(unsubscribeOf(toMember.text)).toEqual({ kind: "m", id: MEMBER, confirmed: CONSENTED });
  expect(db.updatesDone).toHaveBeenCalledExactlyOnceWith(PAGE_ID);
  expect(db.updatesDone.mock.invocationCallOrder[0]).toBeGreaterThan(db.emailResult.mock.invocationCallOrder.at(-1)!);
  // E58: counts only, never an address or a link.
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/example\.test|unsubscribe/);
});

test("a Published page links its own address; a Member who also subscribed gets the subscription's link", async () => {
  updatesSetup();
  db.updatesPages.mockResolvedValue([{ ...UPAGE, vanity_name: "our-page", recipients: [{ address: "both@example.test", lang: "en", subscription: SUB, confirmed: CONFIRMED, member: MEMBER }] }]);
  await runUpdatesJob(new Date());
  const sent = mail.sendEmail.mock.calls[0][0];
  expect(sent.text).toContain("https://vegenus.example.test/p/our-page");
  expect(unsubscribeOf(sent.text)).toEqual({ kind: "s", id: SUB, confirmed: CONFIRMED });
});

test("skipped, suppressed and refused claims send nothing; nothing due or nobody eligible sends nothing (E58)", async () => {
  updatesSetup();
  db.claimUpdates.mockResolvedValueOnce({ status: "ineligible" }).mockResolvedValueOnce({ status: "duplicate" });
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0, skipped: 2 });
  db.claimUpdates.mockResolvedValue({ status: "suppressed" });
  expect(await runUpdatesJob(new Date())).toMatchObject({ suppressed: 2 });
  expect(mail.sendEmail).not.toHaveBeenCalled();
  expect(db.updatesDone).toHaveBeenCalledTimes(2); // all claimed or skipped: the page is done
  db.updatesPages.mockResolvedValue([{ ...UPAGE, recipients: [] }]);
  db.claimUpdates.mockClear();
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0, skipped: 0 });
  expect(db.claimUpdates).not.toHaveBeenCalled();
  db.updatesPages.mockResolvedValue([]);
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0, skipped: 0 });
});

test("the cap stops the digest for this run: the page stays due and later pages wait", async () => {
  updatesSetup();
  const LATER = "00000000-0000-0000-0000-00000000000c";
  db.updatesPages.mockResolvedValue([UPAGE, { ...UPAGE, page_id: LATER }]);
  db.claimUpdates.mockResolvedValueOnce({ status: "claimed", id: "id-1", key: ukey("a"), count: 2 }).mockResolvedValueOnce({ status: "cap_reached" });
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 1, failed: 0, suppressed: 0, cap_reached: 1, skipped: 0 });
  expect(db.claimUpdates).toHaveBeenCalledTimes(2);
  expect(db.updatesDone).not.toHaveBeenCalled();
});

test("no new send starts once the run's time is up; the page stays due", async () => {
  updatesSetup();
  expect(await runUpdatesJob(new Date(Date.now() - 41_000))).toEqual({ sent: 0, failed: 0, suppressed: 0, cap_reached: 0, skipped: 0 });
  expect(db.claimUpdates).not.toHaveBeenCalled();
  expect(db.updatesDone).not.toHaveBeenCalled();
});

test("before the one retry the gate looks again: still eligible retries the same mail, no longer eligible never does", async () => {
  updatesSetup();
  db.updatesPages.mockResolvedValue([{ ...UPAGE, recipients: [UPAGE.recipients[0]] }]);
  mail.sendEmail.mockResolvedValueOnce(null);
  expect(await runUpdatesJob(new Date())).toMatchObject({ sent: 1 });
  expect(db.updatesRetry).toHaveBeenCalledExactlyOnceWith("id-sub1@example.test", "sub1@example.test");
  expect(mail.sendEmail.mock.calls[1]).toEqual(mail.sendEmail.mock.calls[0]);
  mail.sendEmail.mockReset().mockResolvedValue(null);
  db.updatesRetry.mockResolvedValue(false);
  tries.clear();
  expect(await runUpdatesJob(new Date())).toMatchObject({ sent: 0, failed: 1 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(1);
});

// M1: news after a completed run the same page-local day is held for the next day's key: counted as skipped, and the page
// is not marked done, so its baseline stays and the news is mailed the next day.
test("a held recipient sends nothing and leaves the page due", async () => {
  updatesSetup();
  db.claimUpdates.mockResolvedValueOnce({ status: "held" });
  expect(await runUpdatesJob(new Date())).toEqual({ sent: 1, failed: 0, suppressed: 0, cap_reached: 0, skipped: 1 });
  expect(mail.sendEmail).toHaveBeenCalledTimes(1);
  expect(db.updatesDone).not.toHaveBeenCalled();
});

// A mail that failed both tries (or is still queued) told its recipient nothing: the page stays due, so the recipient is
// claimed again the next day under a new key while everyone already mailed answers duplicate.
test("a failed or still queued mail leaves the page due", async () => {
  for (const result of [null, "queued"]) {
    updatesSetup();
    db.updatesPages.mockResolvedValue([{ ...UPAGE, recipients: [UPAGE.recipients[0]] }]);
    tries.clear();
    mail.sendEmail.mockReset().mockResolvedValue("provider-1");
    db.emailResult.mockReset().mockResolvedValue(result === null ? "failed" : "queued");
    await runUpdatesJob(new Date());
    expect(db.updatesDone, String(result)).not.toHaveBeenCalled();
  }
});
