import { NextResponse } from "next/server";
import { runEmailJob, runUpdatesJob } from "@/lib/email-job";
import { machineAllowed } from "@/lib/machine";
import { authDeletionDone, deletionDone, dueAuthDeletions, dueDeletions, expireUploads, jobRecord, memberSweep, purgeWishes, reconcile, subscriberSweep } from "@/lib/server-db";
import { deleteAuthUser, removeObjects } from "@/lib/storage-admin";

// The daily storage job (T2.3c; design 3 §3.4; Q134), called by Vercel cron (vercel.json). Order: expire overdue
// uploads, reconcile the buckets (queues orphans, corrects sizes), then delete the due files through the Storage API
// and mark each deletion done only when the database confirms the object is gone, so a failure keeps the bytes charged.
// Last, apart from that work and whatever it did, the wish purge (T3.2a, Q45) and owner email (T3.10: reminders and the
// wish digest; nothing while mail is not set up), then the removed Members' Auth users (T3.6a, data model §3.8): each
// failure is logged and never changes the storage run or its answer.
// It is also the keep-alive, and each run is recorded (T2.5a; Q145 3, 4): the health route and O10 read those rows.
const answer = (body: object | null, status: number) => {
  const res = body ? NextResponse.json(body, { status }) : new NextResponse(null, { status });
  res.headers.set("Cache-Control", "no-store");
  return res;
};

// ponytail: 500 deletions a run; a backlog drains over several days. Raise it if O10 shows held bytes growing.
const BATCH = 500;
// shortcut: 5 s per run for the storage calls, well inside a Hobby function's limit (unverified); revisit with real timings
const STORAGE_WAIT_MS = 5_000;
// Vercel's limit for this function; the email step stops starting sends at about 40 s (src/lib/email-job.ts).
export const maxDuration = 60;
// shortcut: 20 Auth deletions a run, one call each with no timeout of its own, kept small so the run fits its 60 s;
// a backlog drains over days and an unfinished row stays pending. Add a per-call timeout if Auth is ever slow.
const AUTH_BATCH = 20;

// Each due row by its exact Auth id; done only once the database confirms the user is gone. Logs carry counts only.
// null: an overlapping run already finished the row, so it counts as neither.
async function removeAuthUsers() {
  let deleted = 0;
  let failed = 0;
  for (const r of await dueAuthDeletions(AUTH_BATCH)) {
    const code = await deleteAuthUser(r.user_id).catch(() => "network");
    const done = await authDeletionDone(r.id, code);
    if (done) deleted++;
    else if (done === false) failed++;
  }
  if (failed) console.error("auth cleanup needs attention", { deleted, failed });
  return { deleted, failed };
}

export async function GET(request: Request) {
  if (!machineAllowed(request)) return answer(null, 403);
  const started = new Date();
  let counts: { expired: number; orphans: number; resized: number; deleted: number; failed: number } | null = null;
  try {
    const expired = await expireUploads();
    const { orphans, resized } = await reconcile();
    const byBucket = new Map<string, { id: string; path: string }[]>();
    for (const d of await dueDeletions(BATCH)) byBucket.set(d.bucket, [...(byBucket.get(d.bucket) ?? []), d]);

    // The buckets are deleted in parallel and given STORAGE_WAIT_MS at most, so a request that never answers cannot use
    // up the function's time (Codex T2.3c). Then, whatever storage answered, threw or left hanging, the database
    // decides each row: done only if its file is gone, otherwise it counts an attempt and goes behind untried rows.
    await Promise.all(
      [...byBucket].map(([bucket, rows]) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const giveUp = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), STORAGE_WAIT_MS)));
        return Promise.race([removeObjects(bucket, rows.map((r) => r.path)).catch(() => false), giveUp]).finally(() =>
          clearTimeout(timer),
        );
      }),
    );
    let deleted = 0;
    let failed = 0;
    for (const rows of byBucket.values()) {
      for (const r of rows) {
        if (await deletionDone(r.id)) deleted++;
        else failed++;
      }
    }
    // The log line is for the Vercel cron log; O10 and the health check read the recorded run.
    if (orphans || resized || failed) console.error("storage job needs attention", { orphans, resized, failed });
    // A success that cannot be recorded throws to the catch below: without its row the run looks missed, so say 503.
    // shortcut: a reply lost after the row committed records a 503 too (O10 shows failed while health stays 200); accept, it heals on the next run
    await jobRecord(started, failed ? "200-deletion-failed" : "200", { expired, orphans, resized, deleted, failed });
    counts = { expired, orphans, resized, deleted, failed };
  } catch (error) {
    console.error("storage job failed", error);
    await jobRecord(started, "503", null).catch((recordError) => console.error("storage job record failed", recordError));
  }
  // Rejected wishes 30 days after the decision; reported in the answer, not in the storage run record.
  const wishesPurged = await purgeWishes().catch((error) => (console.error("wish purge failed", error), null));
  // Logged by the error's code or name only: an error's text could carry an address.
  const emails = await runEmailJob(started).catch(
    (error) => (console.error("email job failed", (error as { code?: string })?.code ?? (error as Error)?.name), null),
  );
  // T3.7: the subscribers' updates digest after the owner mail (which goes first under the daily cap), then their purge.
  const updates = await runUpdatesJob(started).catch(
    (error) => (console.error("updates job failed", (error as { code?: string })?.code ?? (error as Error)?.name), null),
  );
  const subscribers = await subscriberSweep().catch(
    (error) => (console.error("subscriber sweep failed", (error as { code?: string })?.code ?? (error as Error)?.name), null),
  );
  // T3.6b: stuck sign-ups finished or cleaned up, old registrations, codes and kept sessions purged; before the Auth
  // cleanup, so an Auth user it enqueues is deleted in this run.
  const members = await memberSweep().catch(
    (error) => (console.error("member sweep failed", (error as { code?: string })?.code ?? (error as Error)?.name), null),
  );
  const authDeletions = await removeAuthUsers().catch(
    (error) => (console.error("auth cleanup failed", (error as { code?: string })?.code ?? (error as Error)?.name), null),
  );
  return counts ? answer({ ...counts, wishes_purged: wishesPurged, emails, updates, subscribers, members, auth_deletions: authDeletions }, 200) : answer(null, 503);
}
