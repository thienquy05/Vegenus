import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";

// T2.3c: the daily storage job (design 3 §3.4; design 7 §3 machine callers; Q134). Vercel cron calls it with
// "Authorization: Bearer <CRON_SECRET>" (Vercel docs, read through context7). It expires overdue uploads, reconciles
// the buckets, deletes the due files through the Storage API and marks a deletion done only when the database confirms
// the object is gone. Anything without the secret gets one refusal and does no work.
const db = vi.hoisted(() => ({
  expireUploads: vi.fn(),
  reconcile: vi.fn(),
  dueDeletions: vi.fn(),
  deletionDone: vi.fn(),
  jobRecord: vi.fn(),
  purgeWishes: vi.fn(),
  dueAuthDeletions: vi.fn(),
  authDeletionDone: vi.fn(),
  memberSweep: vi.fn(),
  subscriberSweep: vi.fn(),
}));
const storage = vi.hoisted(() => ({ removeObjects: vi.fn(), deleteAuthUser: vi.fn() }));
const email = vi.hoisted(() => ({ runEmailJob: vi.fn(), runUpdatesJob: vi.fn() }));
vi.mock("@/lib/server-db", () => db);
vi.mock("@/lib/email-job", () => email);
vi.mock("@/lib/storage-admin", () => storage);
const { GET, maxDuration } = await import("./route");

const run = (authorization?: string) =>
  GET(new Request("http://localhost:3000/api/cron/storage", { headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  process.env.CRON_SECRET = "cron-test-secret";
  db.expireUploads.mockReset().mockResolvedValue(1);
  db.reconcile.mockReset().mockResolvedValue({ orphans: 0, resized: 0 });
  db.dueDeletions.mockReset().mockResolvedValue([
    { id: "1", bucket: "media-thumb", path: "pages/p/media/m/thumb" },
    { id: "2", bucket: "media-display", path: "pages/p/media/m/display" },
    { id: "3", bucket: "media-thumb", path: "pages/p/media/n/thumb" },
  ]);
  db.deletionDone.mockReset().mockResolvedValue(true);
  storage.removeObjects.mockReset().mockResolvedValue(true);
  db.jobRecord.mockReset().mockResolvedValue(undefined);
  db.memberSweep.mockReset().mockResolvedValue({ finished: 0, cleaned: 0, expired: 0, invites: 0, sessions: 0 });
  db.purgeWishes.mockReset().mockResolvedValue(2);
  email.runEmailJob.mockReset().mockResolvedValue(null);
  email.runUpdatesJob.mockReset().mockResolvedValue(null);
  db.subscriberSweep.mockReset().mockResolvedValue({ expired: 0, cleared: 0 });
  db.dueAuthDeletions.mockReset().mockResolvedValue([]);
  db.authDeletionDone.mockReset().mockResolvedValue(true);
  storage.deleteAuthUser.mockReset().mockResolvedValue(null);
});

const noWork = () => {
  expect(db.expireUploads).not.toHaveBeenCalled();
  expect(db.dueDeletions).not.toHaveBeenCalled();
  expect(storage.removeObjects).not.toHaveBeenCalled();
  expect(db.jobRecord).not.toHaveBeenCalled();
  expect(db.purgeWishes).not.toHaveBeenCalled();
  expect(email.runEmailJob).not.toHaveBeenCalled();
  expect(email.runUpdatesJob).not.toHaveBeenCalled();
  expect(db.subscriberSweep).not.toHaveBeenCalled();
  expect(db.dueAuthDeletions).not.toHaveBeenCalled();
  expect(storage.deleteAuthUser).not.toHaveBeenCalled();
};

test("without the secret, with a wrong one, or with no secret configured, it refuses and does nothing", async () => {
  for (const header of [undefined, "Bearer wrong", "cron-test-secret", "Bearer cron-test-secretX"]) {
    const res = await run(header);
    expect(res.status, String(header)).toBe(403);
  }
  delete process.env.CRON_SECRET;
  expect((await run("Bearer undefined")).status).toBe(403);
  expect((await run("Bearer ")).status).toBe(403);
  noWork();
});

test("with the secret it expires, reconciles, deletes per bucket and marks each confirmed deletion done", async () => {
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ expired: 1, orphans: 0, resized: 0, deleted: 3, failed: 0, wishes_purged: 2, emails: null,
    updates: null, subscribers: { expired: 0, cleared: 0 },
    members: { finished: 0, cleaned: 0, expired: 0, invites: 0, sessions: 0 }, auth_deletions: { deleted: 0, failed: 0 } });
  expect(storage.removeObjects).toHaveBeenCalledWith("media-thumb", ["pages/p/media/m/thumb", "pages/p/media/n/thumb"]);
  expect(storage.removeObjects).toHaveBeenCalledWith("media-display", ["pages/p/media/m/display"]);
  expect(db.deletionDone.mock.calls.map((c) => c[0]).sort()).toEqual(["1", "2", "3"]);
  // Reconcile runs before the due list, so orphans it queues are deleted the same day.
  expect(db.reconcile.mock.invocationCallOrder[0]).toBeLessThan(db.dueDeletions.mock.invocationCallOrder[0]);
});

test("a bucket whose delete fails keeps its charges, and each of its rows is still checked by the database", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  storage.removeObjects.mockImplementation(async (bucket: string) => bucket !== "media-thumb");
  // The thumb files are still there, so the database does not confirm them (and counts an attempt).
  db.deletionDone.mockImplementation(async (id: string) => id === "2");
  const res = await run("Bearer cron-test-secret");
  expect(await res.json()).toMatchObject({ deleted: 1, failed: 2 });
  expect(db.deletionDone.mock.calls.map((c) => c[0]).sort()).toEqual(["1", "2", "3"]);
  expect(alert).toHaveBeenCalled();
  alert.mockRestore();
});

test("a bucket whose delete throws (network error) counts as failed and the other buckets still run", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  storage.removeObjects.mockImplementation(async (bucket: string) => {
    if (bucket === "media-thumb") throw new Error("fetch failed");
    return true;
  });
  db.deletionDone.mockImplementation(async (id: string) => id === "2");
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 1, failed: 2 });
  alert.mockRestore();
});

test("a bucket whose delete never answers is given up after 5 seconds; its rows are still checked and others progress", async () => {
  vi.useFakeTimers();
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  storage.removeObjects.mockImplementation((bucket: string) => (bucket === "media-thumb" ? new Promise(() => {}) : Promise.resolve(true)));
  db.deletionDone.mockImplementation(async (id: string) => id === "2");
  const pending = run("Bearer cron-test-secret");
  await vi.advanceTimersByTimeAsync(5_000);
  const res = await pending;
  expect(await res.json()).toMatchObject({ deleted: 1, failed: 2 });
  expect(db.deletionDone.mock.calls.map((c) => c[0]).sort()).toEqual(["1", "2", "3"]);
  alert.mockRestore();
  vi.useRealTimers();
});

test("a deletion the database does not confirm (the object is still there) counts as failed and is reported", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.deletionDone.mockResolvedValueOnce(false);
  expect(await (await run("Bearer cron-test-secret")).json()).toMatchObject({ deleted: 2, failed: 1 });
  expect(alert).toHaveBeenCalled();
  alert.mockRestore();
});

test("reconcile findings are reported as an alert", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.reconcile.mockResolvedValue({ orphans: 2, resized: 1 });
  expect(await (await run("Bearer cron-test-secret")).json()).toMatchObject({ orphans: 2, resized: 1 });
  expect(alert).toHaveBeenCalled();
  alert.mockRestore();
});

test("a database outage answers 503", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.expireUploads.mockRejectedValue(new Error("connection refused"));
  expect((await run("Bearer cron-test-secret")).status).toBe(503);
  alert.mockRestore();
});

// T2.5a (Q145 3, 4, 12): every run the cron makes is recorded once, with its start time, result and counts (no
// personal data); the health route and O10 read these rows. A refused call records nothing (noWork above).
test("a successful run is recorded as 200 with its counts and its start time", async () => {
  const before = Date.now();
  expect((await run("Bearer cron-test-secret")).status).toBe(200);
  expect(db.jobRecord).toHaveBeenCalledOnce();
  const [started, result, counts] = db.jobRecord.mock.calls[0];
  expect(result).toBe("200");
  expect(counts).toEqual({ expired: 1, orphans: 0, resized: 0, deleted: 3, failed: 0 });
  expect(started).toBeInstanceOf(Date);
  expect(started.getTime()).toBeGreaterThanOrEqual(before);
  expect(started.getTime()).toBeLessThanOrEqual(Date.now());
  // Recorded after the work, so a success means the deletions were really checked.
  expect(db.jobRecord.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...db.deletionDone.mock.invocationCallOrder));
});

test("a run with a failed deletion is recorded as a failure even though it answers 200", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.deletionDone.mockResolvedValueOnce(false);
  expect((await run("Bearer cron-test-secret")).status).toBe(200);
  expect(db.jobRecord).toHaveBeenCalledExactlyOnceWith(expect.any(Date), "200-deletion-failed", expect.objectContaining({ deleted: 2, failed: 1 }));
  alert.mockRestore();
});

test("a run that fails is recorded as 503 with no counts, and still answers 503 when that record fails too", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.reconcile.mockRejectedValue(new Error("connection reset"));
  expect((await run("Bearer cron-test-secret")).status).toBe(503);
  expect(db.jobRecord).toHaveBeenCalledExactlyOnceWith(expect.any(Date), "503", null);
  db.jobRecord.mockRejectedValue(new Error("connection refused"));
  expect((await run("Bearer cron-test-secret")).status).toBe(503);
  alert.mockRestore();
});

test("a run whose success cannot be recorded answers 503, so the cron log shows it, and tries to record the failure", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.jobRecord.mockRejectedValueOnce(new Error("connection reset"));
  expect((await run("Bearer cron-test-secret")).status).toBe(503);
  expect(db.jobRecord.mock.calls.map((c) => c[1])).toEqual(["200", "503"]);
  alert.mockRestore();
});

// The Supabase secret key bypasses every policy: only this route and the guest media signer may use it (design 7 §3;
// owner, 2026-11-26: the signer signs only the paths guest_media admits).
// T3.6b: Member sign-up (phase b creates the confirmed Auth user) and the reset mail (Auth's recovery token) need the
// Auth admin API too.
test("only the storage cron route, the guest media signer, Member sign-up and the reset mail import storage-admin", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .map((f) => join("src", f))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && f !== join("src", "lib", "storage-admin.ts"));
  const importers = files.filter((f) => /from\s+["'][^"']*storage-admin["']/.test(readFileSync(f, "utf8")));
  expect(importers.sort()).toEqual([join("src", "app", "api", "cron", "storage", "route.ts"), join("src", "app", "api", "join", "verify", "route.ts"),
    join("src", "lib", "guest.ts"), join("src", "lib", "member-mail.ts")]);
});

// T3.2a (Q45, design 3 §7): the same daily run deletes rejected wishes 30 days after the decision (the database
// decides which); the run record keeps its storage counts.
test("the run purges old rejected wishes and reports how many", async () => {
  expect(await (await run("Bearer cron-test-secret")).json()).toMatchObject({ wishes_purged: 2 });
  expect(db.purgeWishes).toHaveBeenCalledOnce();
  expect(db.jobRecord.mock.calls[0][2]).not.toHaveProperty("wishes_purged");
});

test("a failed wish purge never stops the storage work: it runs after, is logged, and reports null", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.purgeWishes.mockRejectedValue(new Error("lock timeout"));
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 3, wishes_purged: null });
  expect(db.jobRecord.mock.calls[0][1]).toBe("200");
  expect(db.purgeWishes.mock.invocationCallOrder[0]).toBeGreaterThan(db.jobRecord.mock.invocationCallOrder[0]);
  expect(console.error).toHaveBeenCalledWith("wish purge failed", expect.any(Error));
});

// T3.10 (S18, E39, E58): the email step runs after the wish purge, apart from the storage run: its counts go in the
// answer (null while mail is not set up), and its failure is logged without any address and changes nothing else.
test("the email step runs after the purge and reports its counts", async () => {
  const counts = { sent: 1, failed: 0, suppressed: 0, cap_reached: 0 };
  email.runEmailJob.mockResolvedValue(counts);
  const res = await run("Bearer cron-test-secret");
  expect(await res.json()).toMatchObject({ wishes_purged: 2, emails: counts });
  expect(email.runEmailJob.mock.invocationCallOrder[0]).toBeGreaterThan(db.purgeWishes.mock.invocationCallOrder[0]);
  expect(email.runEmailJob.mock.invocationCallOrder[0]).toBeGreaterThan(db.jobRecord.mock.invocationCallOrder[0]);
  // Given the run's start, for its time budget.
  expect(email.runEmailJob).toHaveBeenCalledExactlyOnceWith(db.jobRecord.mock.calls[0][0]);
});

test("a storage run that throws still purges wishes and runs the email step; it answers 503 and records the failure", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.reconcile.mockRejectedValue(new Error("connection reset"));
  const res = await run("Bearer cron-test-secret");
  expect([res.status, await res.text()]).toEqual([503, ""]);
  expect(db.jobRecord).toHaveBeenCalledExactlyOnceWith(expect.any(Date), "503", null);
  expect(db.purgeWishes).toHaveBeenCalledOnce();
  expect(email.runEmailJob).toHaveBeenCalledExactlyOnceWith(db.jobRecord.mock.calls[0][0]);
  alert.mockRestore();
});

// Vercel's limit for the run (route segment config): the email step stops starting sends at about 40 s.
test("the route may run up to 60 s", () => {
  expect(maxDuration).toBe(60);
});

test("an email step that fails is logged without the error's text and the storage run still succeeds", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  email.runEmailJob.mockRejectedValue(new Error("no mail to owner@example.test"));
  db.purgeWishes.mockRejectedValue(new Error("purge down"));
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 3, failed: 0, wishes_purged: null, emails: null });
  expect(db.jobRecord).toHaveBeenCalledWith(expect.any(Date), "200", expect.anything());
  expect(db.jobRecord).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(alert.mock.calls.map((c) => c.map(String)))).not.toContain("owner@example.test");
  alert.mockRestore();
});

// T3.6a (data model §3.8): after the email step, apart from everything else, the removed Members' Auth users are
// deleted by their exact ids; each row is done only when the database confirms Auth no longer has the user, and a
// failure keeps it pending with its error code. Logs carry counts only.
const DUE = [
  { id: "00000000-0000-0000-0000-0000000000a1", user_id: "00000000-0000-0000-0000-0000000000d1" },
  { id: "00000000-0000-0000-0000-0000000000a2", user_id: "00000000-0000-0000-0000-0000000000d2" },
];

test("the Auth cleanup runs after the email step, deletes each due user by id and reports the counts", async () => {
  db.dueAuthDeletions.mockResolvedValue(DUE);
  const res = await run("Bearer cron-test-secret");
  expect(await res.json()).toMatchObject({ auth_deletions: { deleted: 2, failed: 0 } });
  expect(db.dueAuthDeletions).toHaveBeenCalledExactlyOnceWith(20);
  expect(storage.deleteAuthUser.mock.calls).toEqual([[DUE[0].user_id], [DUE[1].user_id]]);
  expect(db.authDeletionDone.mock.calls).toEqual([[DUE[0].id, null], [DUE[1].id, null]]);
  expect(db.dueAuthDeletions.mock.invocationCallOrder[0]).toBeGreaterThan(email.runEmailJob.mock.invocationCallOrder[0]);
  // Each row is checked only after its own Auth call.
  expect(db.authDeletionDone.mock.invocationCallOrder[0]).toBeGreaterThan(storage.deleteAuthUser.mock.invocationCallOrder[0]);
});

test("an Auth failure or a throw is passed on as a code, counts as failed, and the next row still runs", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.dueAuthDeletions.mockResolvedValue(DUE);
  storage.deleteAuthUser.mockResolvedValueOnce("unexpected_failure").mockRejectedValueOnce(new Error("fetch failed for x@example.test"));
  db.authDeletionDone.mockResolvedValue(false);
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 3, auth_deletions: { deleted: 0, failed: 2 } });
  expect(db.authDeletionDone.mock.calls).toEqual([[DUE[0].id, "unexpected_failure"], [DUE[1].id, "network"]]);
  expect(JSON.stringify(alert.mock.calls.map((c) => c.map(String)))).not.toContain("example.test");
  expect(JSON.stringify(alert.mock.calls)).not.toContain(DUE[0].user_id);
  alert.mockRestore();
});

// Overlapping runs: the database answers null for a row another run already finished; it is neither deleted nor failed
// by this run and raises no alert.
test("a row another run finished counts as neither deleted nor failed and logs nothing", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.dueAuthDeletions.mockResolvedValue(DUE);
  storage.deleteAuthUser.mockResolvedValue("user_not_found");
  db.authDeletionDone.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
  const res = await run("Bearer cron-test-secret");
  expect(await res.json()).toMatchObject({ auth_deletions: { deleted: 1, failed: 0 } });
  expect(alert).not.toHaveBeenCalledWith("auth cleanup needs attention", expect.anything());
  alert.mockRestore();
});

test("a failed Auth cleanup step is logged by code only and changes nothing else", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.dueAuthDeletions.mockRejectedValue(Object.assign(new Error("connection to x@example.test refused"), { code: "08006" }));
  email.runEmailJob.mockRejectedValue(new Error("mail down"));
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 3, wishes_purged: 2, emails: null, auth_deletions: null });
  expect(alert).toHaveBeenCalledWith("auth cleanup failed", "08006");
  expect(JSON.stringify(alert.mock.calls.map((c) => c.map(String)))).not.toContain("example.test");
  alert.mockRestore();
});

test("a storage run that throws still runs the Auth cleanup", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.reconcile.mockRejectedValue(new Error("connection reset"));
  expect((await run("Bearer cron-test-secret")).status).toBe(503);
  expect(db.dueAuthDeletions).toHaveBeenCalledOnce();
  alert.mockRestore();
});

// T3.6b (token flow §10.3, data model §3.8, §7): the Member sweep finishes or cleans up stuck confirmations and purges old
// registrations, invite codes and kept sessions, before the Auth cleanup, so what it enqueues is deleted the same run.
// Its failure is logged by code only and changes nothing else.
test("the Member sweep runs before the Auth cleanup; its failure is logged and the run still answers", async () => {
  db.dueAuthDeletions.mockResolvedValue([]);
  await run("Bearer cron-test-secret");
  expect(db.memberSweep.mock.invocationCallOrder[0]).toBeLessThan(db.dueAuthDeletions.mock.invocationCallOrder[0]);
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  db.memberSweep.mockRejectedValue(Object.assign(new Error("member1@example.test"), { code: "08006" }));
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect((await res.json()).members).toBeNull();
  expect(JSON.stringify(alert.mock.calls)).not.toContain("member1@example.test");
  alert.mockRestore();
});

// T3.7 (token flow §10.5; data model §7): the subscribers' updates digest runs after the owner mail (so the owner's mail
// goes first under the daily cap) with the run's start for its time budget; then the subscriber purge. Each is isolated:
// a failure is logged by code only and changes nothing else.
test("the updates digest follows the owner mail, then the subscriber purge; both report their counts", async () => {
  const updates = { sent: 2, failed: 0, suppressed: 0, cap_reached: 0, skipped: 1 };
  email.runUpdatesJob.mockResolvedValue(updates);
  db.subscriberSweep.mockResolvedValue({ expired: 1, cleared: 2 });
  const res = await run("Bearer cron-test-secret");
  expect(await res.json()).toMatchObject({ updates, subscribers: { expired: 1, cleared: 2 } });
  expect(email.runUpdatesJob).toHaveBeenCalledExactlyOnceWith(db.jobRecord.mock.calls[0][0]);
  expect(email.runUpdatesJob.mock.invocationCallOrder[0]).toBeGreaterThan(email.runEmailJob.mock.invocationCallOrder[0]);
  expect(db.subscriberSweep.mock.invocationCallOrder[0]).toBeGreaterThan(email.runUpdatesJob.mock.invocationCallOrder[0]);
});

test("a failed updates digest or subscriber purge is logged by code only and the run still answers", async () => {
  const alert = vi.spyOn(console, "error").mockImplementation(() => {});
  email.runUpdatesJob.mockRejectedValue(Object.assign(new Error("sub1@example.test"), { code: "08006" }));
  db.subscriberSweep.mockRejectedValue(Object.assign(new Error("sub2@example.test"), { code: "57014" }));
  const res = await run("Bearer cron-test-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ deleted: 3, updates: null, subscribers: null });
  expect(alert).toHaveBeenCalledWith("updates job failed", "08006");
  expect(alert).toHaveBeenCalledWith("subscriber sweep failed", "57014");
  expect(db.dueAuthDeletions).toHaveBeenCalledOnce();
  expect(JSON.stringify(alert.mock.calls.map((c) => c.map(String)))).not.toContain("example.test");
  alert.mockRestore();
});
