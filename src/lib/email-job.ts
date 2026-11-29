// Owner mail (T3.10; S18, E39, E58): the daily step and O14's test send. Each message is claimed in the database first
// (dedupe key, suppression, the daily cap, the test limit), sent with its dedupe key as the provider's Idempotency-Key,
// and its result recorded. A first failure is retried once, about 2 s later in the same run, with the same key and
// body; a row is never resent in a later run, because the provider keeps a key only 24 hours.
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { mailReady, sendEmail } from "./email";
import { renderMail, type MailVars } from "./mail-text";
import { claimEmail, emailPages, emailResult, emailSweep, type EmailTarget, type EmailTemplate } from "./server-db";

const RETRY_WAIT_MS = 2_000;
// No new send starts after this much of the run (the cron route's maxDuration is 60 s; one send with its retry takes
// at most 12 s). What is left stays due: the reminders' catch-up window and the digest's key pick it up next run.
const BUDGET_MS = 40_000;

export const siteUrl = (path: string) => `${process.env.VEGENUS_SITE_URL!.replace(/\/+$/, "")}${path}`;

const send = (target: EmailTarget, template: EmailTemplate, key: string, detail: { date?: string } = {}) =>
  deliver(key, target.page_id, template, target.address, { lang: target.lang, ...detail }, siteUrl("/login?next=/app"));

// One message through the claim, send, record and one-retry path (also the Member mails, src/lib/member-mail.ts).
export async function deliver(key: string, page: string, template: EmailTemplate, to: string, vars: MailVars, link: string) {
  const claim = await claimEmail(key, page, template, to);
  if (claim.status !== "claimed") return claim;
  const mail = { to, ...renderMail(template, { ...vars, count: claim.wish_count }, link), idempotencyKey: key };
  let status = (await emailResult(claim.id, await sendEmail(mail))) ?? "failed";
  if (status === "queued") {
    await wait(RETRY_WAIT_MS);
    status = (await emailResult(claim.id, await sendEmail(mail))) ?? "failed";
  }
  return { status };
}

// Sent to the owner's own address only (the target comes from owner_email_target), each with a fresh key. Answers
// sent or failed after at most two attempts, or the claim's refusal.
export const sendTest = (target: EmailTarget) => send(target, "test", `test:${randomUUID()}`);

// The daily step: rows an earlier run left queued are failed, then due reminders and digests are sent while the time
// budget lasts. started: when the run began. Null while mail is not set up (Q37). Database errors throw to the caller,
// which keeps them apart from the storage run.
export async function runEmailJob(started: Date) {
  if (!mailReady()) return null;
  const counts = { sent: 0, failed: 0, suppressed: 0, cap_reached: 0 };
  const tally = (status: string) => {
    if (Object.hasOwn(counts, status)) counts[status as keyof typeof counts]++;
  };
  await emailSweep();
  const due = (await emailPages()).flatMap((page) => [
    ...page.reminders.map((r) => () => send(page, "reminder", r.key, { date: r.date })),
    ...(page.digest ? [() => send(page, "wish_digest", page.digest!)] : []),
  ]);
  for (const next of due) {
    if (Date.now() - started.getTime() >= BUDGET_MS) break;
    tally((await next()).status);
  }
  // E58: the run is logged with its counts (zero when nothing was due), never an address.
  console.log("email job", counts);
  return counts;
}
