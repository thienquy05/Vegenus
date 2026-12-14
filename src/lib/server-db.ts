// The only connection as vegenus_server (design 3 §3.9): writes made without a verified identity. Its
// credentials are server-only; src/lib/server-db.test.ts fails if a module outside the routes that need it imports this.
import { createHmac, randomBytes } from "node:crypto";
import { isIPv6 } from "node:net";
import postgres from "postgres";
import type { Cred, Lang } from "./guest";
import { inviteCodeHash, normaliseInviteCode } from "./invites";

// prepare: false because the Supabase pooler runs in transaction mode.
const sql = postgres(process.env.VEGENUS_SERVER_DB_URL!, { max: 1, prepare: false });

// Keys for rate_limit_hits: no raw IP or address reaches the database. A missing secret throws.
const hmac = (value: string) => createHmac("sha256", process.env.VEGENUS_HMAC_SECRET!).update(value).digest();

// ponytail: the client IP is the first x-forwarded-for entry, which Vercel sets (unverified until the
// first deploy); on another host this must change. Q163: an IPv6 address is keyed by its /64 (one home or phone
// network), so every limit keyed on it counts that network once; an IPv4 address stays whole, also when written
// the IPv6 way (::ffff:a.b.c.d or ::a.b.c.d). A zone id (%...) is not part of the network.
// shortcut: the uncompressed (0:0:0:0:0:ffff:a.b.c.d) and hex (::ffff:c000:201) spellings of an IPv4 client still share
// one bucket; normalise them if the Phase 6 header check shows the host sends them.
const clientIp = (request: Request) => {
  const raw = (request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown").split("%")[0];
  const ip = raw.replace(/^::(?:ffff:)?(?=\d+\.\d+\.\d+\.\d+$)/i, "");
  if (!isIPv6(ip)) return ip;
  const groups = (s = "") => s.split(":").filter(Boolean).flatMap((g) => (g.includes(".") ? ["0", "0"] : [g])); // a.b.c.d is 2 groups
  const [head, tail] = ip.split("::").map(groups);
  const all = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  return all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
};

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
  | { status: "rate_limited"; retry_after: number; shared: boolean; page: boolean }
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
export type EmailTemplate = "reminder" | "wish_digest" | "test" | "join" | "reset" | "subscribe" | "updates";
export type EmailTarget = { page_id: string; address: string; lang: Lang };
export type EmailPage = EmailTarget & { pending: number; reminders: { key: string; date: string }[]; digest: string | null };
export type EmailClaim =
  | { status: "claimed"; id: string; wish_count?: number; key?: string; count?: number }
  | { status: "duplicate" | "suppressed" | "cap_reached" | "ineligible" | "held" }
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

// T3.6b Member sign-up (token flow §10.3; design 3 §3.6, §3.8). A code reaches the database as inviteCodeHash (T3.6a);
// text that is no code at all still costs a wrong try, under a random hash nothing matches. The address goes as its
// recipient hash (so suppression and the reservation agree) and once in clear, for the mail. Link secrets go as SHA-256.
const codeKey = (code: string) => (normaliseInviteCode(code) ? Buffer.from(inviteCodeHash(code), "hex") : randomBytes(32));

export async function joinCode(request: Request, code: string, device: string): Promise<"ok" | "invalid" | "rate_limited"> {
  const [row] = await sql`select public.join_code(${codeKey(code)}, ${hmac(`ip:${clientIp(request)}`)}, ${hmac(`device:${device}`)}) as r`;
  return row.r;
}

export type JoinSend = { registration_id: string; resend: number; expires_at: string; email: string; lang: Lang; page_id: string; timezone: string };
export type JoinRegistered =
  | ({ status: "send" } & JoinSend)
  | { status: "quiet"; expires_at: string }
  | { status: "invalid" }
  | { status: "rate_limited" };
export async function joinRegister(request: Request, code: string, email: string, displayName: string | null, lang: Lang, secretHash: Buffer): Promise<JoinRegistered> {
  const [row] = await sql`select public.join_register(${codeKey(code)}, ${recipient(email)}, ${email}, ${displayName}, ${lang}::public.lang, ${secretHash}, ${hmac(`ip:${clientIp(request)}`)}) as r`;
  return row.r;
}

export async function joinVerifyOpen(secretHash: Buffer): Promise<{ display_name: string | null; expires_at: string; theme: string | null; lang: Lang; consent_recorded: boolean } | null> {
  const [row] = await sql`select public.join_verify_open(${secretHash}) as r`;
  return row.r;
}

export type JoinStart =
  | { status: "go"; auth_user_id: string; email: string; display_name: string | null }
  | { status: "done"; auth_user_id: string; email: string }
  | { status: "gone" }
  | { status: "needs_consent" }
  | { status: "in_progress" };
export async function joinVerifyStart(secretHash: Buffer, accountConsent: boolean, updates: boolean, consentVersion: number | null): Promise<JoinStart> {
  const [row] = await sql`select public.join_verify_start(${secretHash}, ${accountConsent}, ${updates}, ${consentVersion}::int) as r`;
  return row.r;
}

export async function joinVerifyRelease(secretHash: Buffer): Promise<void> {
  await sql`select public.join_verify_release(${secretHash})`;
}

export async function joinVerifyFinish(secretHash: Buffer, authUserId: string): Promise<"done" | "failed"> {
  const [row] = await sql`select public.join_verify_finish(${secretHash}, ${authUserId}::uuid) as r`;
  return row.r;
}

// The one Auth user phase b may delete inline: a removed Member's, waiting for cleanup, holding the address (T3.6a carry).
export async function joinStaleUser(secretHash: Buffer): Promise<{ outbox_id: string; user_id: string } | null> {
  const [row] = await sql`select outbox_id::text, user_id::text from public.join_stale_user(${secretHash})`;
  return row ? { outbox_id: row.outbox_id, user_id: row.user_id } : null;
}

// Q169: the page and zone of a Member's address, or null for anyone else (owner, unknown, removed).
export async function memberResetTarget(email: string): Promise<{ page_id: string; timezone: string } | null> {
  const [row] = await sql`select public.member_reset_target(${email}) as r`;
  return row.r;
}

// "Keep me signed in" (privacy design §7): the row for a session Auth just issued, 30 days from now.
export async function sessionKeepAdd(sessionId: string, userId: string): Promise<void> {
  await sql`select public.session_keep_add(${sessionId}::uuid, ${userId}::uuid)`;
}

// A password reset (Q169): every other kept session of the Member ends; the new one stays.
export async function sessionKeepReset(sessionId: string, userId: string): Promise<void> {
  await sql`select public.session_keep_reset(${sessionId}::uuid, ${userId}::uuid)`;
}

// The daily step: stuck confirmations finished or cleaned up, lapsed registrations, old codes and kept sessions purged.
export async function memberSweep(): Promise<{ finished: number; cleaned: number; expired: number; invites: number; sessions: number }> {
  const [row] = await sql`select public.worker_member_sweep() as r`;
  return row.r;
}

// T3.7 subscribers (token flow §10.5; data model §3.7). The address goes as its recipient hash (so suppression, the row
// and the digest's dedupe key agree) and once in clear, for the mail; the confirm secret as SHA-256; device and IP keyed.
export type SubscribeSend = { subscription_id: string; n: number; email: string; lang: Lang; page_id: string; timezone: string; expires_at: string };
export type Subscribed = ({ status: "send" } & SubscribeSend) | { status: "quiet" | "needs_consent" | "rate_limited" } | null;
export type Subscription = { email: string; lang: Lang; source: "wish" | "settings"; consent: number };
export async function subscribeRequest(from: Cred | { member: string }, s: Subscription, secretHash: Buffer, device: string, request: Request): Promise<Subscribed> {
  const token = typeof from === "string" ? from : null;
  const page = typeof from === "object" && "page" in from ? from.page : null;
  const member = typeof from === "object" && "member" in from ? from.member : null;
  const [row] = await sql`select public.subscribe_request(${token}, ${page}, ${member}::uuid, ${recipient(s.email)}, ${s.email}, ${s.lang}::public.lang, ${s.source}, ${s.consent}::int, ${secretHash}, ${hmac(`device:${device}`)}, ${hmac(`ip:${clientIp(request)}`)}) as r`;
  return row.r;
}

export async function subscribeConfirm(secretHash: Buffer): Promise<"ok" | "full" | "gone"> {
  const [row] = await sql`select public.subscribe_confirm(${secretHash}) as r`;
  return row.r;
}

// kind s: a subscription (with its confirmation time), m: a Member; from a link the app verified (src/lib/join.ts).
export async function unsubscribe(kind: "s" | "m", id: string, confirmed: number | null): Promise<void> {
  await sql`select public.email_unsubscribe(${kind}, ${id}::uuid, ${confirmed}::bigint)`;
}

export type UpdatesRecipient = { address: string; lang: Lang; subscription: string | null; confirmed: number | null; member: string | null };
export type UpdatesPage = { page_id: string; count: number; vanity_name: string | null; recipients: UpdatesRecipient[] };
export async function updatesPages(): Promise<UpdatesPage[]> {
  const [row] = await sql`select public.worker_updates_pages() as r`;
  return row.r;
}

// The dispatch gate (E50): claimed only while the address is still a recipient of the page.
export async function claimUpdates(page: string, address: string): Promise<EmailClaim> {
  const [row] = await sql`select public.worker_updates_claim(${page}::uuid, ${recipient(address)}, ${address}) as r`;
  return row.r;
}

export async function updatesRetry(id: string, address: string): Promise<boolean> {
  const [row] = await sql`select public.worker_updates_retry(${id}::uuid, ${address}) as ok`;
  return row.ok;
}

export async function updatesDone(page: string): Promise<void> {
  await sql`select public.worker_updates_done(${page}::uuid)`;
}

export async function subscriberSweep(): Promise<{ expired: number; cleared: number }> {
  const [row] = await sql`select public.worker_subscriber_sweep() as r`;
  return row.r;
}
