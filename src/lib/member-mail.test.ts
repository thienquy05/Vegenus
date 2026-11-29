import { beforeEach, expect, test, vi } from "vitest";

// T3.6b (token flow §10.3, §11; data model §3.7; Q169): the verification and reset mails go through the T3.10 path:
// claimed in email_log first (dedupe key, suppression, daily cap; no address stored), sent with the key as the
// provider's Idempotency-Key, the result recorded. The verification link carries its secret in the fragment; a reset is
// asked of Auth only for a Member's address and mails our own link. Neither throws (they run after the answer), and no
// log line holds an address or a link.
const db = vi.hoisted(() => ({ claimEmail: vi.fn(), emailResult: vi.fn(), memberResetTarget: vi.fn() }));
const mail = vi.hoisted(() => ({ sendEmail: vi.fn() }));
const admin = vi.hoisted(() => ({ recoveryToken: vi.fn() }));
vi.mock("./server-db", () => db);
vi.mock("./email", () => mail);
vi.mock("./storage-admin", () => admin);
const { sendJoinMail, sendReset, sendSubscribeMail } = await import("./member-mail");

const PAGE = "00000000-0000-0000-0000-00000000000a";
const REG = { registration_id: "00000000-0000-0000-0000-0000000000a1", resend: 2, expires_at: "2026-11-28T10:30:00.000Z", email: "member1@example.test", lang: "en" as const, page_id: PAGE, timezone: "UTC" };
const SECRET = "S".repeat(43);

beforeEach(() => {
  process.env.VEGENUS_SITE_URL = "https://vegenus.example.test/";
  db.claimEmail.mockReset().mockResolvedValue({ status: "claimed", id: "log-1" });
  db.emailResult.mockReset().mockResolvedValue("sent");
  db.memberResetTarget.mockReset().mockResolvedValue({ page_id: PAGE, timezone: "UTC" });
  mail.sendEmail.mockReset().mockResolvedValue("provider-1");
  admin.recoveryToken.mockReset().mockResolvedValue("a".repeat(56));
});

test("the verification mail: claimed by registration and resend, the secret only in the link's fragment", async () => {
  expect(await sendJoinMail(REG, SECRET)).toBe("sent");
  expect(db.claimEmail).toHaveBeenCalledWith(`join:${REG.registration_id}:2`, PAGE, "join", REG.email);
  const sent = mail.sendEmail.mock.calls[0][0];
  expect(sent).toMatchObject({ to: REG.email, idempotencyKey: `join:${REG.registration_id}:2`, subject: "Confirm your email" });
  expect(sent.text).toContain(`https://vegenus.example.test/join/verify#${SECRET}`);
  expect(db.emailResult).toHaveBeenCalledWith("log-1", "provider-1");
});

test("a suppressed address, a duplicate or the daily cap sends nothing", async () => {
  for (const status of ["suppressed", "duplicate", "cap_reached"]) {
    db.claimEmail.mockResolvedValue({ status });
    expect(await sendJoinMail(REG, SECRET)).toBe(status);
  }
  expect(mail.sendEmail).not.toHaveBeenCalled();
});

test("a reset for a Member: Auth's recovery token in our own link, logged under the Member's page", async () => {
  await sendReset("member1@example.test", "vi");
  expect(admin.recoveryToken).toHaveBeenCalledWith("member1@example.test");
  const [key, page, template, to] = db.claimEmail.mock.calls[0];
  expect(key).toMatch(/^reset:[0-9a-f-]{36}$/);
  expect([page, template, to]).toEqual([PAGE, "reset", "member1@example.test"]);
  const sent = mail.sendEmail.mock.calls[0][0];
  expect(sent.text).toContain(`https://vegenus.example.test/signin/reset#${"a".repeat(56)}`);
  expect(sent.idempotencyKey).toBe(key);
});

test("a reset for anyone else (unknown, owner, removed) asks Auth for nothing and sends nothing", async () => {
  db.memberResetTarget.mockResolvedValue(null);
  await sendReset("owner@example.test", "en");
  expect(admin.recoveryToken).not.toHaveBeenCalled();
  expect(mail.sendEmail).not.toHaveBeenCalled();
});

test("failures are swallowed and logged without the address or the link", async () => {
  const lines: unknown[] = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void lines.push(...a));
  db.claimEmail.mockRejectedValue(Object.assign(new Error("member1@example.test"), { code: "08006" }));
  expect(await sendJoinMail(REG, SECRET)).toBe("failed");
  admin.recoveryToken.mockRejectedValue(new Error("member1@example.test"));
  await expect(sendReset("member1@example.test", "en")).resolves.toBeUndefined();
  expect(lines.length).toBeGreaterThan(0);
  expect(JSON.stringify(lines)).not.toMatch(/member1@example\.test|SSSS/);
});

// T3.7 (token flow §10.5; S19a, E48): the subscription confirmation, claimed by subscription and send count, the secret
// only in the landing's fragment (the landing POSTs it from a button), never throwing.
test("the subscription confirmation: claimed by subscription and count, the secret only in the fragment", async () => {
  const sub = { subscription_id: "00000000-0000-0000-0000-0000000005a1", n: 1, email: "sub1@example.test", lang: "vi" as const, page_id: PAGE, expires_at: "2026-11-30T10:30:00.000Z", timezone: "UTC" };
  expect(await sendSubscribeMail(sub, SECRET)).toBe("sent");
  expect(db.claimEmail).toHaveBeenCalledWith(`subscribe:${sub.subscription_id}:1`, PAGE, "subscribe", sub.email);
  const sent = mail.sendEmail.mock.calls[0][0];
  expect(sent).toMatchObject({ to: sub.email, idempotencyKey: `subscribe:${sub.subscription_id}:1` });
  expect(sent.text).toContain(`https://vegenus.example.test/subscribe/confirm#${SECRET}`);
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  db.claimEmail.mockRejectedValue(Object.assign(new Error("[EMAIL] in the message"), { code: "08006" }));
  expect(await sendSubscribeMail(sub, SECRET)).toBe("failed");
  expect(JSON.stringify(err.mock.calls)).not.toContain("[EMAIL]");
  err.mockRestore();
});
