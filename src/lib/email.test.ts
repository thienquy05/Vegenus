import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mailReady, sendEmail } from "./email";

// T3.10 (plan §R, token flow §11): the one call to the mail provider, behind a small interface so the vendor can
// change. No SDK: a fetch with the API key, the Idempotency-Key (the email_log dedupe key) and a timeout. It never
// throws: any failure is null, so the caller records a failed attempt and the request that caused it goes on (E39).
const MAIL = { to: "owner@example.test", subject: "Subject", text: "Text", html: "<p>Text</p>", idempotencyKey: "test:00000000-0000-0000-0000-000000000001" };
const fetchMock = vi.fn();

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.VEGENUS_MAIL_FROM = "Vegenus <noreply@example.test>";
  process.env.VEGENUS_SITE_URL = "https://vegenus.example.test";
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ id: "provider-1" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test("it posts one message with the key, the idempotency key and the sender, and answers the provider id", async () => {
  expect(await sendEmail(MAIL)).toBe("provider-1");
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails");
  expect(init.method).toBe("POST");
  expect(init.headers).toMatchObject({
    Authorization: "Bearer re_test_key",
    "Content-Type": "application/json",
    "Idempotency-Key": MAIL.idempotencyKey,
  });
  expect(JSON.parse(init.body)).toEqual({ from: "Vegenus <noreply@example.test>", to: ["owner@example.test"], subject: "Subject", text: "Text", html: "<p>Text</p>" });
  expect(init.signal).toBeInstanceOf(AbortSignal);
});

test("a refusal, an answer without an id or a network error is a failure, never a throw", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ name: "validation_error" }), { status: 422 }));
  expect(await sendEmail(MAIL)).toBeNull();
  fetchMock.mockResolvedValueOnce(new Response("not json", { status: 200 }));
  expect(await sendEmail(MAIL)).toBeNull();
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: "" }), { status: 200 }));
  expect(await sendEmail(MAIL)).toBeNull();
  fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
  expect(await sendEmail(MAIL)).toBeNull();
});

// AbortSignal.timeout runs on Node's own timers, out of reach of fake timers: the test fires the timeout itself.
test("a provider that never answers is given up after a few seconds", async () => {
  const timeout = new AbortController();
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
  fetchMock.mockImplementation((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
  const pending = sendEmail(MAIL);
  const ms = timer.mock.calls[0][0];
  expect(ms).toBeGreaterThanOrEqual(1_000);
  expect(ms).toBeLessThanOrEqual(10_000);
  timeout.abort(new DOMException("The operation timed out.", "TimeoutError"));
  expect(await pending).toBeNull();
  timer.mockRestore();
});

test("mail is ready only with the key, the sender and the site address", () => {
  expect(mailReady()).toBe(true);
  for (const name of ["RESEND_API_KEY", "VEGENUS_MAIL_FROM", "VEGENUS_SITE_URL"]) {
    const saved = process.env[name];
    process.env[name] = "";
    expect(mailReady(), name).toBe(false);
    delete process.env[name];
    expect(mailReady(), name).toBe(false);
    process.env[name] = saved;
  }
});

// The API key is server-only: only the email job, the owner email routes and (for mailReady, T3.6a) the owner invite
// and Member routes import this module.
const ALLOWED = [
  // T3.6b: sign-up says whether mail works, and refuses to reserve without it; the reset refuses without it.
  "src/app/api/account/reset/route.ts",
  "src/app/api/join/code/route.ts",
  "src/app/api/join/register/route.ts",
  "src/app/api/owner/email/get/route.ts",
  "src/app/api/owner/email/route.ts",
  "src/app/api/owner/email/test/route.ts",
  "src/app/api/owner/invites/get/route.ts",
  "src/app/api/owner/invites/revoke/route.ts",
  "src/app/api/owner/invites/route.ts",
  "src/app/api/owner/members/get/route.ts",
  "src/app/api/owner/members/remove/route.ts",
  // T3.7: subscribe refuses before storing anything while mail is not set up.
  "src/app/api/subscribe/route.ts",
  "src/lib/email-job.ts",
];

test("only the listed server modules import email", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .map((f) => join("src", f))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && f !== join("src", "lib", "email.ts"));
  const importers = files.filter((f) => /from\s+["'][^"']*\/email["']|import\s+["'][^"']*\/email["']/.test(readFileSync(f, "utf8")));
  expect(importers.sort()).toEqual(ALLOWED);
});
