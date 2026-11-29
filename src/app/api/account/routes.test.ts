import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.6b: Member sign-in, sign-out and password reset (token flow §10.3 step 4; privacy design §4.3; E22, E33, Q169).
// One "wrong" answer for an unknown address, a wrong password and an owner account (signed straight out); "Keep me
// signed in" records the session before its cookies are written; reset answers {} for every address and mails our own
// link only to a Member, after the answer; the reset link signs in only a Member.
const db = vi.hoisted(() => ({ loginAllowed: vi.fn(), sessionKeepAdd: vi.fn(), sessionKeepReset: vi.fn() }));
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
const memberMail = vi.hoisted(() => ({ sendReset: vi.fn() }));
const plain = { signInWithPassword: vi.fn(), signOut: vi.fn(), verifyOtp: vi.fn(), updateUser: vi.fn() };
const startSession = vi.fn();
const endSession = vi.fn();
const later = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/server-db", () => db);
vi.mock("@/lib/email", () => mail);
vi.mock("@/lib/member-mail", () => memberMail);
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  plainAuth: () => plain,
  startSession,
  endSession,
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => later.push(task()),
}));
const login = (await import("./login/route")).POST;
const logout = (await import("./logout/route")).POST;
const reset = (await import("./reset/route")).POST;
const confirm = (await import("./reset/confirm/route")).POST;

type Handler = typeof login;
const call = (handler: Handler, path: string, body: unknown, { origin = "http://localhost:3000", guest = "1" } = {}) =>
  handler(
    new NextRequest(`http://localhost:3000/api/account${path}`, {
      method: "POST",
      headers: { origin, "x-vegenus-guest": guest, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const read = async (res: Response) => [res.status, await res.json()];
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const SID = "00000000-0000-0000-0000-00000000c001";
const UID = "00000000-0000-0000-0000-0000000000d1";
const session = (member: boolean) => ({
  access_token: ["h", b64({ sub: UID, session_id: SID }), "s"].join("."),
  refresh_token: "r",
  user: { id: UID, app_metadata: member ? { member: true } : {} },
});
const LOGIN = { email: "Member1@Example.test ", password: "placeholder-pass-1", keep: false };
const TOKEN = "a".repeat(56);

beforeEach(() => {
  for (const f of [...Object.values(db), ...Object.values(plain), memberMail.sendReset, startSession, endSession]) f.mockReset();
  later.length = 0;
  mail.mailReady.mockReset().mockReturnValue(true);
  db.loginAllowed.mockResolvedValue(true);
  plain.signInWithPassword.mockResolvedValue({ data: { session: session(true) }, error: null });
  plain.signOut.mockResolvedValue({ error: null });
  startSession.mockResolvedValue(true);
  endSession.mockResolvedValue(undefined);
});

test("every account route refuses another origin or a missing guest header", async () => {
  for (const [handler, path, body] of [[login, "/login", LOGIN], [logout, "/logout", {}], [reset, "/reset", { email: LOGIN.email, lang: "en" }], [confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }]] as const) {
    expect((await call(handler, path, body, { origin: "https://evil.example.test" })).status, path).toBe(403);
    expect((await call(handler, path, body, { guest: "" })).status, path).toBe(403);
  }
  expect(db.loginAllowed).not.toHaveBeenCalled();
  expect(endSession).not.toHaveBeenCalled();
});

test("a Member signs in session-only; the address is trimmed and lower-cased", async () => {
  const res = await call(login, "/login", LOGIN);
  expect(await read(res)).toEqual([200, {}]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(plain.signInWithPassword).toHaveBeenCalledWith({ email: "member1@example.test", password: LOGIN.password });
  expect(db.loginAllowed).toHaveBeenCalledWith(expect.any(Request), "member1@example.test");
  expect(startSession).toHaveBeenCalledExactlyOnceWith(session(true), false, false);
  expect(db.sessionKeepAdd).not.toHaveBeenCalled();
});

test("Keep me signed in: the session is recorded before its cookies are written", async () => {
  expect((await call(login, "/login", { ...LOGIN, keep: true })).status).toBe(200);
  expect(db.sessionKeepAdd).toHaveBeenCalledExactlyOnceWith(SID, UID);
  expect(startSession).toHaveBeenCalledWith(session(true), false, true);
  expect(db.sessionKeepAdd.mock.invocationCallOrder[0]).toBeLessThan(startSession.mock.invocationCallOrder[0]);
});

test("an owner account, a wrong password, an unknown address and junk are all 'wrong'; an owner is signed straight out", async () => {
  plain.signInWithPassword.mockResolvedValue({ data: { session: session(false) }, error: null });
  expect(await read(await call(login, "/login", LOGIN))).toEqual([400, { error: "wrong" }]);
  expect(plain.signOut).toHaveBeenCalledWith({ scope: "local" });
  plain.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { code: "invalid_credentials" } });
  expect(await read(await call(login, "/login", LOGIN))).toEqual([400, { error: "wrong" }]);
  for (const body of [{}, { email: "x", password: 7 }, { email: "a@example.test", password: "" }]) {
    expect(await read(await call(login, "/login", body))).toEqual([400, { error: "wrong" }]);
  }
  expect(startSession).not.toHaveBeenCalled();
});

test("the login limit is 429; an outage is the same 'wrong' as a failed login (E22)", async () => {
  db.loginAllowed.mockResolvedValue(false);
  expect(await read(await call(login, "/login", LOGIN))).toEqual([429, { error: "rate_limited" }]);
  expect(plain.signInWithPassword).not.toHaveBeenCalled();
  db.loginAllowed.mockRejectedValue(new Error("down"));
  expect(await read(await call(login, "/login", LOGIN))).toEqual([400, { error: "wrong" }]);
});

test("logout ends the session, its kept row and both cookies", async () => {
  const res = await call(logout, "/logout", {});
  expect(await read(res)).toEqual([200, {}]);
  expect(endSession).toHaveBeenCalledExactlyOnceWith(false);
});

test("reset answers {} for any address and sends after the answer; the limit is 429; no mail set up is 503", async () => {
  const res = await call(reset, "/reset", { email: LOGIN.email, lang: "vi" });
  expect(await read(res)).toEqual([200, {}]);
  expect(later).toHaveLength(1);
  expect(memberMail.sendReset).toHaveBeenCalledExactlyOnceWith("member1@example.test", "vi");
  expect(db.loginAllowed).toHaveBeenCalledWith(expect.any(Request), "reset:member1@example.test");
  db.loginAllowed.mockResolvedValue(false);
  expect(await read(await call(reset, "/reset", { email: LOGIN.email, lang: "en" }))).toEqual([429, { error: "rate_limited" }]);
  mail.mailReady.mockReturnValue(false);
  expect(await read(await call(reset, "/reset", { email: LOGIN.email, lang: "en" }))).toEqual([503, { error: "email_unavailable" }]);
  expect(memberMail.sendReset).toHaveBeenCalledTimes(1);
});

test("reset: a malformed address or language is 400 invalid and sends nothing", async () => {
  expect(await read(await call(reset, "/reset", { email: "nope", lang: "en" }))).toEqual([400, { error: "invalid", field: "email" }]);
  expect(await read(await call(reset, "/reset", { email: LOGIN.email, lang: "fr" }))).toEqual([400, { error: "invalid", field: "lang" }]);
  expect(memberMail.sendReset).not.toHaveBeenCalled();
});

test("reset confirm: a Member's link sets the password, ends every other session and its kept row, and signs in", async () => {
  plain.verifyOtp.mockResolvedValue({ data: { session: session(true) }, error: null });
  plain.updateUser.mockResolvedValue({ error: null });
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([200, {}]);
  expect(plain.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: "recovery" });
  expect(plain.updateUser).toHaveBeenCalledWith({ password: LOGIN.password });
  // An old kept session must not outlive a reset (review fix 7): Auth revokes the others, the database drops their rows.
  expect(plain.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "others" });
  expect(db.sessionKeepReset).toHaveBeenCalledExactlyOnceWith(SID, UID);
  expect(startSession).toHaveBeenCalledWith(session(true), false, false);
  expect(plain.updateUser.mock.invocationCallOrder[0]).toBeLessThan(plain.signOut.mock.invocationCallOrder[0]);
  expect(db.sessionKeepReset.mock.invocationCallOrder[0]).toBeLessThan(startSession.mock.invocationCallOrder[0]);
});

test("reset confirm: when the kept rows cannot be dropped, the Member is still signed in (those sessions are revoked)", async () => {
  const lines: unknown[] = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void lines.push(...a));
  plain.verifyOtp.mockResolvedValue({ data: { session: session(true) }, error: null });
  plain.updateUser.mockResolvedValue({ error: null });
  db.sessionKeepReset.mockRejectedValue(Object.assign(new Error("member1@example.test"), { code: "08006" }));
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([200, {}]);
  expect(startSession).toHaveBeenCalledWith(session(true), false, false);
  expect(JSON.stringify(lines)).toContain("08006");
  expect(JSON.stringify(lines)).not.toContain("member1@example.test");
  vi.mocked(console.error).mockRestore();
});

test("reset confirm: when the other sessions cannot be ended, nobody is signed in (503)", async () => {
  plain.verifyOtp.mockResolvedValue({ data: { session: session(true) }, error: null });
  plain.updateUser.mockResolvedValue({ error: null });
  plain.signOut.mockResolvedValue({ error: { code: "unexpected_failure" } });
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([503, { error: "unavailable" }]);
  expect(startSession).not.toHaveBeenCalled();
});

test("reset confirm: a short password is refused before the link is spent; Auth refusing it is weak_password", async () => {
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: "short" }))).toEqual([400, { error: "weak_password" }]);
  expect(plain.verifyOtp).not.toHaveBeenCalled();
  plain.verifyOtp.mockResolvedValue({ data: { session: session(true) }, error: null });
  plain.updateUser.mockResolvedValue({ error: { code: "weak_password" } });
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([400, { error: "weak_password" }]);
  expect(startSession).not.toHaveBeenCalled();
});

test("reset confirm: a used, unknown or malformed link, or one for an owner account, is gone", async () => {
  plain.verifyOtp.mockResolvedValue({ data: { session: null }, error: { code: "otp_expired" } });
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([410, { error: "gone" }]);
  plain.verifyOtp.mockResolvedValue({ data: { session: session(false) }, error: null });
  expect(await read(await call(confirm, "/reset/confirm", { token: TOKEN, password: LOGIN.password }))).toEqual([410, { error: "gone" }]);
  expect(plain.signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(plain.updateUser).not.toHaveBeenCalled();
  plain.verifyOtp.mockClear();
  expect(await read(await call(confirm, "/reset/confirm", { token: "x y", password: LOGIN.password }))).toEqual([410, { error: "gone" }]);
  expect(plain.verifyOtp).not.toHaveBeenCalled();
});
