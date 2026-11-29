// The only connection as vegenus_server (design 3 §3.9): writes made without a verified identity. Its
// credentials are server-only; src/lib/server-db.test.ts fails if a module outside the routes that need it imports this.
import { createHmac } from "node:crypto";
import postgres from "postgres";
import type { Cred, Lang } from "./guest";

// prepare: false because the Supabase pooler runs in transaction mode.
const sql = postgres(process.env.VEGENUS_SERVER_DB_URL!, { max: 1, prepare: false });

// Keys for rate_limit_hits: no raw IP or address reaches the database. A missing secret throws.
const hmac = (value: string) => createHmac("sha256", process.env.VEGENUS_HMAC_SECRET!).update(value).digest();

// ponytail: the client IP is the first x-forwarded-for entry, which Vercel sets (unverified until the
// first deploy); on another host this must change
const clientIp = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";

export async function exchangeAllowed(request: Request): Promise<boolean> {
  const [row] = await sql`select public.guest_exchange_attempt(${hmac(`ip:${clientIp(request)}`)}) as ok`;
  return row.ok;
}

// The address budget is kept per IP, so failed attempts from another client cannot lock the owner out
// (Codex, Phase 1 security review; owner, 2026-10-30). Guessing from many IPs stays bounded by the per-IP budget.
export async function loginAllowed(request: Request, email: string): Promise<boolean> {
  const ip = clientIp(request);
  const [row] = await sql`select public.login_attempt(${hmac(`ip:${ip}`)}, ${hmac(`email:${ip}:${email}`)}) as ok`;
  return row.ok;
}

// A wish (T3.2a; design 3 §3.9): by token or by a Published page's name, keyed by the device cookie and the client IP.
// The database applies every rule; null is the one not-available answer. A refusal of the text throws with code 22023.
// consent: the privacy notice version the guest ticked (T3.2c); the database refuses any other.
export type Wish = { submission_id: string; display_name: string; body: string; lang: Lang; consent: number };
export type WishResult =
  | { status: "sent" }
  | { status: "needs_consent" }
  | { status: "rate_limited"; retry_after: number; shared: boolean }
  | null;
export async function postWish(cred: Cred, w: Wish, device: string, request: Request): Promise<WishResult> {
  const d = hmac(`device:${device}`);
  const i = hmac(`ip:${clientIp(request)}`);
  const [row] =
    typeof cred === "string"
      ? await sql`select public.guest_guestbook_post(${cred}, ${w.submission_id}::uuid, ${d}, ${i}, ${w.display_name}, ${w.body}, ${w.lang}::public.lang, ${w.consent}::int) as r`
      : await sql`select public.public_guestbook_post(${cred.page}, ${w.submission_id}::uuid, ${d}, ${i}, ${w.display_name}, ${w.body}, ${w.lang}::public.lang, ${w.consent}::int) as r`;
  return row.r;
}

// Q45: rejected wishes 30 days after the decision, run by the daily job.
export async function purgeWishes(): Promise<number> {
  const [row] = await sql`select public.worker_purge_wishes() as n`;
  return row.n;
}

// The daily storage job (T2.3c; design 3 §3.4). Deletion ids are Postgres bigints, kept as strings.
export async function expireUploads(): Promise<number> {
  const [row] = await sql`select public.worker_expire_uploads() as n`;
  return row.n;
}

export async function reconcile(): Promise<{ orphans: number; resized: number }> {
  const [row] = await sql`select public.worker_reconcile() as r`;
  return row.r;
}

export async function dueDeletions(max: number): Promise<{ id: string; bucket: string; path: string }[]> {
  const rows = await sql`select id::text as id, bucket, path from public.worker_due_deletions(${max})`;
  return rows.map((r) => ({ id: r.id, bucket: r.bucket, path: r.path }));
}

export async function deletionDone(id: string): Promise<boolean> {
  const [row] = await sql`select public.worker_deletion_done(${id}::bigint) as ok`;
  return row.ok;
}

// T2.5a (Q145 3, 4): one row per daily run, no personal data. counts is null for a run that failed before it finished.
type JobResult = "200" | "200-deletion-failed" | "503";
type JobCounts = { expired: number; orphans: number; resized: number; deleted: number; failed: number };
export async function jobRecord(started: Date, result: JobResult, counts: JobCounts | null): Promise<void> {
  const c = counts ?? { expired: null, orphans: null, resized: null, deleted: null, failed: null };
  await sql`select public.worker_job_record(${started}, ${result}, ${c.expired}, ${c.orphans}, ${c.resized}, ${c.deleted}, ${c.failed})`;
}

// Q145 5, 6: a successful daily run in the last 26 hours.
export async function healthOk(): Promise<boolean> {
  const [row] = await sql`select public.health_ok() as ok`;
  return row.ok;
}

// T3.10 owner email (data model §3.7). The address reaches the database only as a keyed hash, trimmed and lowercased,
// so a send and a provider's bounce report agree on it.
const recipient = (address: string) => hmac(`recipient:${address.trim().toLowerCase()}`);
export type EmailTemplate = "reminder" | "wish_digest" | "test";
export type EmailTarget = { page_id: string; address: string; lang: Lang };
export type EmailPage = EmailTarget & { pending: number; reminders: { key: string; date: string }[]; digest: string | null };
export type EmailClaim =
  | { status: "claimed"; id: string; wish_count?: number }
  | { status: "duplicate" | "suppressed" | "cap_reached" }
  | { status: "rate_limited"; retry_after: number };

// Each finished page with its owner's target and its due reminders and digest.
export async function emailPages(): Promise<EmailPage[]> {
  const [row] = await sql`select public.worker_email_pages() as r`;
  return row.r;
}

export async function claimEmail(key: string, page: string, template: EmailTemplate, address: string): Promise<EmailClaim> {
  const [row] = await sql`select public.worker_email_claim(${key}, ${page}::uuid, ${template}::public.email_template, ${recipient(address)}) as r`;
  return row.r;
}

// providerId: the provider's message id, or null for a failed attempt. Answers the row's new status.
export async function emailResult(id: string, providerId: string | null): Promise<"sent" | "queued" | "failed" | null> {
  const [row] = await sql`select public.worker_email_result(${id}::uuid, ${providerId}) as s`;
  return row.s;
}

// Retention, then every row an earlier run left queued is failed, never resent. Answers how many it failed.
export async function emailSweep(): Promise<number> {
  const [row] = await sql`select public.worker_email_sweep() as n`;
  return row.n;
}

export async function suppressAddress(address: string, reason: "bounce" | "complaint"): Promise<void> {
  await sql`select public.worker_email_suppress(${recipient(address)}, ${reason}::public.suppression_reason)`;
}

// T3.6a (data model §3.8): removed Members' Auth users, by outbox row. A row is done only when the database finds the
// user gone from Auth; otherwise the attempt and the Auth error code (never its message) are recorded. null: the row
// was no longer pending (another run finished it).
export async function dueAuthDeletions(max: number): Promise<{ id: string; user_id: string }[]> {
  const rows = await sql`select id::text as id, user_id::text as user_id from public.worker_auth_deletions_due(${max})`;
  return rows.map((r) => ({ id: r.id, user_id: r.user_id }));
}

export async function authDeletionDone(id: string, error: string | null): Promise<boolean | null> {
  const [row] = await sql`select public.worker_auth_deletion_done(${id}::uuid, ${error}) as ok`;
  return row.ok;
}
