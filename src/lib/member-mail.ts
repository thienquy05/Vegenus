// T3.6b Member mail (token flow §10.3, §11; data model §3.7; Q169): the verification link and the password reset, through
// the T3.10 claim and send path (dedupe key, suppression, daily cap; email_log holds no address). Both run after the
// answer (next/server after), so they never throw, and a log line holds only an error code.
import { randomUUID } from "node:crypto";
import { deliver, siteUrl } from "./email-job";
import type { Lang } from "./guest";
import { memberResetTarget, type JoinSend, type SubscribeSend } from "./server-db";
import { recoveryToken } from "./storage-admin";

const failure = (what: string, error: unknown) =>
  console.error(`${what} failed`, (error as { code?: string })?.code ?? "unexpected_failure");

// The secret only in the fragment, which browsers never send to a server.
export async function sendJoinMail(reg: JoinSend, secret: string): Promise<string> {
  try {
    const sent = await deliver(`join:${reg.registration_id}:${reg.resend}`, reg.page_id, "join", reg.email,
      { lang: reg.lang, until: reg.expires_at, timezone: reg.timezone }, siteUrl(`/join/verify#${secret}`));
    return sent.status;
  } catch (error) {
    failure("join mail", error);
    return "failed";
  }
}

// T3.7 (S19a): the subscription confirmation; the landing POSTs the fragment's secret from a button (a GET never confirms).
export async function sendSubscribeMail(sub: SubscribeSend, secret: string): Promise<string> {
  try {
    const sent = await deliver(`subscribe:${sub.subscription_id}:${sub.n}`, sub.page_id, "subscribe", sub.email,
      { lang: sub.lang, until: sub.expires_at, timezone: sub.timezone }, siteUrl(`/subscribe/confirm#${secret}`));
    return sent.status;
  } catch (error) {
    failure("subscribe mail", error);
    return "failed";
  }
}

// Only a Member's address gets a mail; Auth is not asked for anyone else. The token's lifetime is Auth's OTP expiry.
const RESET_SECONDS = 3600;
export async function sendReset(email: string, lang: Lang): Promise<void> {
  try {
    const target = await memberResetTarget(email);
    if (!target) return;
    const token = await recoveryToken(email);
    if (!token) return;
    await deliver(`reset:${randomUUID()}`, target.page_id, "reset", email,
      { lang, until: new Date(Date.now() + RESET_SECONDS * 1000).toISOString(), timezone: target.timezone }, siteUrl(`/signin/reset#${token}`));
  } catch (error) {
    failure("reset mail", error);
  }
}
