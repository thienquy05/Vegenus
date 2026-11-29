import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PRIVACY } from "@/lib/privacy";

// T3.6b: Member sign-up routes (token flow §10.3; privacy design §4.2; E38, E44, E45, E48). Same origin with the guest
// header; the database decides codes, reservations, consent and the account; the routes check shapes, keep secrets out
// of every answer and log, send the verification mail after the answer (so a new address and a quiet one take the same
// time), and run phase b against Auth with the id phase a stored.
const db = vi.hoisted(() => ({
  joinCode: vi.fn(),
  joinRegister: vi.fn(),
  joinVerifyOpen: vi.fn(),
  joinVerifyStart: vi.fn(),
  joinVerifyRelease: vi.fn(),
  joinVerifyFinish: vi.fn(),
  joinStaleUser: vi.fn(),
  authDeletionDone: vi.fn(),
}));
const admin = vi.hoisted(() => ({ authUserExists: vi.fn(), createMember: vi.fn(), setMemberPassword: vi.fn(), deleteAuthUser: vi.fn() }));
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
const memberMail = vi.hoisted(() => ({ sendJoinMail: vi.fn() }));
const signInWithPassword = vi.fn();
const startSession = vi.fn();
const later = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/server-db", () => db);
vi.mock("@/lib/storage-admin", () => admin);
vi.mock("@/lib/email", () => mail);
vi.mock("@/lib/member-mail", () => memberMail);
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  plainAuth: () => ({ signInWithPassword }),
  startSession,
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => later.push(task()),
}));
const code = (await import("./code/route")).POST;
const register = (await import("./register/route")).POST;
const open = (await import("./verify/open/route")).POST;
const verify = (await import("./verify/route")).POST;

type Handler = typeof code;
const call = (handler: Handler, path: string, body: unknown, { origin = "http://localhost:3000", guest = "1", cookie = "" } = {}) =>
  handler(
    new NextRequest(`http://localhost:3000/api/join${path}`, {
      method: "POST",
      headers: { origin, "x-vegenus-guest": guest, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const read = async (res: Response) => [res.status, await res.json()];
const SECRET = "S".repeat(43);
const sha = (s: string) => createHash("sha256").update(s).digest();
const ID = "00000000-0000-0000-0000-0000000000a1";
const REG = { code: "ABCDE-FGHJK", email: "member1@example.test", display_name: "[GUEST]", lang: "en" };
const VERIFY = { secret: SECRET, password: "placeholder-pass-1", account_consent: true, updates: false, consent_version: 1 };
const SESSION = { access_token: "a", refresh_token: "r", user: { id: ID, app_metadata: { member: true } } };

beforeEach(() => {
  for (const f of [...Object.values(db), ...Object.values(admin), memberMail.sendJoinMail, signInWithPassword, startSession]) f.mockReset();
  later.length = 0;
  mail.mailReady.mockReset().mockReturnValue(true);
  db.joinVerifyRelease.mockResolvedValue(undefined);
  admin.authUserExists.mockResolvedValue(false);
  admin.createMember.mockResolvedValue(null);
  db.joinVerifyFinish.mockResolvedValue("done");
  db.joinStaleUser.mockResolvedValue(null);
  signInWithPassword.mockResolvedValue({ data: { session: SESSION }, error: null });
  startSession.mockResolvedValue(true);
});
afterEach(() => vi.restoreAllMocks());

test("every join route refuses another origin or a missing guest header and touches nothing", async () => {
  for (const [handler, path, body] of [[code, "/code", { code: REG.code }], [register, "/register", REG], [open, "/verify/open", { secret: SECRET }], [verify, "/verify", VERIFY]] as const) {
    expect((await call(handler, path, body, { origin: "https://evil.example.test" })).status, path).toBe(403);
    expect((await call(handler, path, body, { guest: "" })).status, path).toBe(403);
  }
  for (const f of Object.values(db)) expect(f).not.toHaveBeenCalled();
});

// join/code (E38).
test("a valid code: ok with whether mail works, no-store, keyed by the device cookie it sets", async () => {
  db.joinCode.mockResolvedValue("ok");
  const res = await call(code, "/code", { code: REG.code });
  expect(await read(res)).toEqual([200, { ok: true, email_ready: true }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const device = res.headers.getSetCookie().find((c) => c.startsWith("vegenus_d="))!;
  expect(device).toMatch(/Max-Age=86400/);
  expect(db.joinCode).toHaveBeenCalledExactlyOnceWith(expect.any(Request), REG.code, device.slice(10, device.indexOf(";")));
  mail.mailReady.mockReturnValue(false);
  expect(await read(await call(code, "/code", { code: REG.code }))).toEqual([200, { ok: true, email_ready: false }]);
});

test("wrong, used, revoked and expired codes are one answer; the limit is 429; junk never reaches the database", async () => {
  db.joinCode.mockResolvedValue("invalid");
  expect(await read(await call(code, "/code", { code: REG.code }))).toEqual([400, { error: "code_invalid" }]);
  db.joinCode.mockResolvedValue("rate_limited");
  expect(await read(await call(code, "/code", { code: REG.code }))).toEqual([429, { error: "rate_limited" }]);
  db.joinCode.mockClear();
  for (const body of [null, {}, { code: 7 }, { code: "x".repeat(65) }]) {
    expect(await read(await call(code, "/code", body))).toEqual([400, { error: "code_invalid" }]);
  }
  expect(db.joinCode).not.toHaveBeenCalled();
  db.joinCode.mockRejectedValue(new Error("down"));
  expect((await call(code, "/code", { code: REG.code })).status).toBe(503);
});

// join/register (E44, E45, Q37).
test("mail not set up: 503 email_unavailable and nothing reserved", async () => {
  mail.mailReady.mockReturnValue(false);
  expect(await read(await call(register, "/register", REG))).toEqual([503, { error: "email_unavailable" }]);
  expect(db.joinRegister).not.toHaveBeenCalled();
});

test.each([
  [{ ...REG, email: "not-an-address" }, "email"],
  [{ ...REG, email: `${"a".repeat(250)}@x.io` }, "email"],
  [{ ...REG, email: 7 }, "email"],
  [{ ...REG, display_name: 7 }, "display_name"],
  [{ ...REG, display_name: "n".repeat(401) }, "display_name"],
  [{ ...REG, lang: "fr" }, "lang"],
])("a malformed field %j is 400 invalid with its name", async (body, field) => {
  expect(await read(await call(register, "/register", body))).toEqual([400, { error: "invalid", field }]);
  expect(db.joinRegister).not.toHaveBeenCalled();
});

test("a malformed code is code_invalid without the database", async () => {
  expect(await read(await call(register, "/register", { ...REG, code: "nope" }))).toEqual([400, { error: "code_invalid" }]);
  expect(db.joinRegister).not.toHaveBeenCalled();
});

test("a new address and a quiet one get the same answer; only the new one sends, after the answer, with its secret", async () => {
  const EXP = "2026-11-28T10:30:00.000Z";
  const sent = { status: "send", registration_id: ID, resend: 0, expires_at: EXP, email: REG.email, lang: "en", page_id: ID, timezone: "UTC" };
  db.joinRegister.mockResolvedValue(sent);
  const a = await call(register, "/register", { ...REG, display_name: null });
  expect(await read(a)).toEqual([200, { expires_at: EXP }]);
  expect(a.headers.get("cache-control")).toBe("no-store");
  expect(later).toHaveLength(1);
  const [reg, secret] = memberMail.sendJoinMail.mock.calls[0];
  expect(reg).toEqual(sent);
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const [codeArg, emailArg, nameArg, langArg, secretHash] = db.joinRegister.mock.calls[0].slice(1);
  expect([codeArg, emailArg, nameArg, langArg]).toEqual([REG.code, REG.email, null, "en"]);
  expect(secretHash).toEqual(sha(secret)); // only the hash reaches the database

  db.joinRegister.mockResolvedValue({ status: "quiet", expires_at: EXP });
  memberMail.sendJoinMail.mockClear();
  expect(await read(await call(register, "/register", REG))).toEqual([200, { expires_at: EXP }]);
  expect(memberMail.sendJoinMail).not.toHaveBeenCalled();
});

test("register: a refused code, the IP limit and an outage", async () => {
  db.joinRegister.mockResolvedValue({ status: "invalid" });
  expect(await read(await call(register, "/register", REG))).toEqual([400, { error: "code_invalid" }]);
  db.joinRegister.mockResolvedValue({ status: "rate_limited" });
  expect(await read(await call(register, "/register", REG))).toEqual([429, { error: "rate_limited" }]);
  db.joinRegister.mockRejectedValue(Object.assign(new Error("x"), { code: "22023" }));
  expect(await read(await call(register, "/register", REG))).toEqual([400, { error: "invalid", field: "display_name" }]);
  db.joinRegister.mockRejectedValue(new Error("down"));
  expect((await call(register, "/register", REG)).status).toBe(503);
});

// join/verify/open (G24).
test("open: a live link shows the landing with the notice version; a dead or malformed one is gone", async () => {
  db.joinVerifyOpen.mockResolvedValue({ display_name: "[GUEST]", expires_at: "2026-11-28T10:30:00.000Z", theme: null, lang: "vi", consent_recorded: false });
  expect(await read(await call(open, "/verify/open", { secret: SECRET }))).toEqual([200,
    { display_name: "[GUEST]", expires_at: "2026-11-28T10:30:00.000Z", theme: null, lang: "vi", consent_recorded: false, consent_version: PRIVACY.version }]);
  expect(db.joinVerifyOpen).toHaveBeenCalledExactlyOnceWith(sha(SECRET));
  db.joinVerifyOpen.mockResolvedValue(null);
  expect(await read(await call(open, "/verify/open", { secret: SECRET }))).toEqual([410, { error: "gone" }]);
  db.joinVerifyOpen.mockClear();
  expect(await read(await call(open, "/verify/open", { secret: "short" }))).toEqual([410, { error: "gone" }]);
  expect(db.joinVerifyOpen).not.toHaveBeenCalled();
});

// join/verify (phases a, b, c).
const go = { status: "go", auth_user_id: ID, email: REG.email, display_name: "[GUEST]" };

test("a short password is weak_password before anything is stored", async () => {
  expect(await read(await call(verify, "/verify", { ...VERIFY, password: "short" }))).toEqual([400, { error: "weak_password" }]);
  expect(db.joinVerifyStart).not.toHaveBeenCalled();
});

test("phase a's refusals: needs_consent, in_progress, gone; a malformed secret is gone", async () => {
  db.joinVerifyStart.mockResolvedValue({ status: "needs_consent" });
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([400, { error: "needs_consent" }]);
  expect(db.joinVerifyStart).toHaveBeenCalledWith(sha(SECRET), true, false, 1);
  db.joinVerifyStart.mockResolvedValue({ status: "in_progress" });
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([409, { error: "in_progress" }]);
  db.joinVerifyStart.mockResolvedValue({ status: "gone" });
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([410, { error: "gone" }]);
  expect(await read(await call(verify, "/verify", { ...VERIFY, secret: "x" }))).toEqual([410, { error: "gone" }]);
  expect(admin.createMember).not.toHaveBeenCalled();
});

test("a retry of a confirming registration posts no consent fields and still goes ahead (privacy §4.2)", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  expect((await call(verify, "/verify", { secret: SECRET, password: VERIFY.password })).status).toBe(200);
  expect(db.joinVerifyStart).toHaveBeenCalledWith(sha(SECRET), false, false, null);
});

test("go: Auth user created with the stored id, confirmed, then phase c, then signed in session-only", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  const res = await call(verify, "/verify", VERIFY);
  expect(await read(res)).toEqual([200, {}]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(admin.createMember).toHaveBeenCalledExactlyOnceWith(ID, REG.email, VERIFY.password);
  expect(db.joinVerifyFinish).toHaveBeenCalledExactlyOnceWith(sha(SECRET), ID);
  expect(signInWithPassword).toHaveBeenCalledWith({ email: REG.email, password: VERIFY.password });
  expect(startSession).toHaveBeenCalledExactlyOnceWith(SESSION, false, false);
  expect(admin.createMember.mock.invocationCallOrder[0]).toBeLessThan(db.joinVerifyFinish.mock.invocationCallOrder[0]);
});

test("recovery: the Auth user with the stored id already exists, so only its password is set", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.authUserExists.mockResolvedValue(true);
  admin.setMemberPassword.mockResolvedValue(null);
  expect((await call(verify, "/verify", VERIFY)).status).toBe(200);
  expect(admin.createMember).not.toHaveBeenCalled();
  expect(admin.setMemberPassword).toHaveBeenCalledWith(ID, VERIFY.password);
});

test("Auth refuses the password: weak_password, and the claim is released so a retry can go ahead", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockResolvedValue("weak_password");
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([400, { error: "weak_password" }]);
  expect(db.joinVerifyRelease).toHaveBeenCalledWith(sha(SECRET));
  expect(db.joinVerifyFinish).not.toHaveBeenCalled();
});

test("the address belongs to a removed Member waiting for cleanup: that exact id is deleted inline, then created", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockResolvedValueOnce("email_exists").mockResolvedValueOnce(null);
  db.joinStaleUser.mockResolvedValue({ outbox_id: "o1", user_id: "00000000-0000-0000-0000-0000000000d5" });
  admin.deleteAuthUser.mockResolvedValue(null);
  db.authDeletionDone.mockResolvedValue(true);
  expect((await call(verify, "/verify", VERIFY)).status).toBe(200);
  expect(admin.deleteAuthUser).toHaveBeenCalledExactlyOnceWith("00000000-0000-0000-0000-0000000000d5");
  expect(db.authDeletionDone).toHaveBeenCalledWith("o1", null);
  expect(admin.createMember).toHaveBeenCalledTimes(2);
});

test("another run already finished that cleanup (null): it counts as done and the user is created", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockResolvedValueOnce("email_exists").mockResolvedValueOnce(null);
  db.joinStaleUser.mockResolvedValue({ outbox_id: "o1", user_id: "00000000-0000-0000-0000-0000000000d5" });
  admin.deleteAuthUser.mockResolvedValue(null);
  db.authDeletionDone.mockResolvedValue(null);
  expect((await call(verify, "/verify", VERIFY)).status).toBe(200);
  expect(admin.createMember).toHaveBeenCalledTimes(2);
});

test("that inline delete fails: try_later, and the claim is released", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockResolvedValue("email_exists");
  db.joinStaleUser.mockResolvedValue({ outbox_id: "o1", user_id: "00000000-0000-0000-0000-0000000000d5" });
  admin.deleteAuthUser.mockResolvedValue("http_500");
  db.authDeletionDone.mockResolvedValue(false);
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([409, { error: "try_later" }]);
  expect(db.authDeletionDone).toHaveBeenCalledWith("o1", "http_500"); // the failure is recorded on its outbox row
  expect(db.joinVerifyRelease).toHaveBeenCalled();
});

test("the address belongs to anyone else (an owner, a Member): the generic error; nothing is reused or deleted", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockResolvedValue("email_exists");
  const res = await call(verify, "/verify", VERIFY);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "unavailable" });
  expect(admin.deleteAuthUser).not.toHaveBeenCalled();
  expect(admin.setMemberPassword).not.toHaveBeenCalled();
  expect(db.joinVerifyFinish).not.toHaveBeenCalled();
});

test("phase c refuses (revoked, expired, cap): the registration is gone, no session", async () => {
  db.joinVerifyStart.mockResolvedValue(go);
  db.joinVerifyFinish.mockResolvedValue("failed");
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([410, { error: "gone" }]);
  expect(startSession).not.toHaveBeenCalled();
});

test("already done (a lost answer): signed in with the password; a different password finds the link used", async () => {
  db.joinVerifyStart.mockResolvedValue({ status: "done", auth_user_id: ID, email: REG.email });
  expect((await call(verify, "/verify", VERIFY)).status).toBe(200);
  expect(admin.createMember).not.toHaveBeenCalled();
  signInWithPassword.mockResolvedValue({ data: { session: null }, error: { code: "invalid_credentials" } });
  expect(await read(await call(verify, "/verify", VERIFY))).toEqual([410, { error: "gone" }]);
});

test("no secret or password ever reaches a log line", async () => {
  const lines: unknown[] = [];
  for (const level of ["log", "error", "warn", "info"] as const) vi.spyOn(console, level).mockImplementation((...a) => void lines.push(...a));
  db.joinVerifyStart.mockResolvedValue(go);
  admin.createMember.mockRejectedValue(new Error(`boom ${VERIFY.password}`));
  await call(verify, "/verify", VERIFY);
  expect(JSON.stringify(lines)).not.toContain(VERIFY.password);
  expect(JSON.stringify(lines)).not.toContain(SECRET);
});
