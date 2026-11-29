import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.7: subscribe and confirm (token flow §10.5; privacy design §4.2; S19a, E48, Q81). Same origin with the guest header
// and the wish's credential (token, a Published page's name, or a signed-in Member). One 200 for a new, pending, active
// or unsubscribed address, the mail after the answer (so the timing matches); the confirm secret goes only into the
// mail, its hash only to the database; the confirmation is a POST of the secret (a GET never confirms: no GET handler).
const db = vi.hoisted(() => ({ subscribeRequest: vi.fn(), subscribeConfirm: vi.fn() }));
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
const memberMail = vi.hoisted(() => ({ sendSubscribeMail: vi.fn() }));
const later = vi.hoisted(() => [] as unknown[]);
const getUser = vi.fn();
vi.mock("@/lib/server-db", () => db);
vi.mock("@/lib/email", () => mail);
vi.mock("@/lib/member-mail", () => memberMail);
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser } })),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => later.push(task()),
}));
const subscribe = await import("./route");
const confirm = await import("./confirm/route");

const TOKEN = "A".repeat(43);
const SECRET = "S".repeat(43);
const MEMBER = "00000000-0000-0000-0000-0000000000d1";
const SUB = { email: " Sub1@Example.test ", consent: true, consent_version: 2, lang: "vi", source: "wish" };
const call = (handler: (r: NextRequest) => Promise<Response>, path: string, body: unknown, { origin = "http://localhost:3000", guest = "1", cookie = `vegenus_g=${TOKEN}` } = {}) =>
  handler(
    new NextRequest(`http://localhost:3000/api/subscribe${path}`, {
      method: "POST",
      headers: { origin, "x-vegenus-guest": guest, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const ask = (body: unknown, opts?: Parameters<typeof call>[3]) => call(subscribe.POST, "", body, opts);
const read = async (res: Response) => [res.status, await res.json()];
const SEND = { status: "send", subscription_id: "00000000-0000-0000-0000-0000000005a1", n: 0, email: "sub1@example.test", lang: "vi", page_id: "00000000-0000-0000-0000-00000000000a", expires_at: "2026-11-30T10:30:00.000Z", timezone: "UTC" };

beforeEach(() => {
  for (const f of [...Object.values(db), memberMail.sendSubscribeMail]) f.mockReset();
  later.length = 0;
  mail.mailReady.mockReset().mockReturnValue(true);
  db.subscribeRequest.mockResolvedValue(SEND);
  getUser.mockReset().mockResolvedValue({ data: { user: { id: MEMBER, app_metadata: { member: true } } }, error: null });
});

test("only POST: a GET never confirms or subscribes", () => {
  expect(Object.keys(subscribe)).toEqual(["POST"]);
  expect(Object.keys(confirm)).toEqual(["POST"]);
});

test("another origin or a missing guest header is refused and touches nothing", async () => {
  for (const [handler, path, body] of [[subscribe.POST, "", SUB], [confirm.POST, "/confirm", { secret: SECRET }]] as const) {
    expect((await call(handler, path, body, { origin: "https://evil.example.test" })).status, path).toBe(403);
    expect((await call(handler, path, body, { guest: "" })).status, path).toBe(403);
  }
  for (const f of Object.values(db)) expect(f).not.toHaveBeenCalled();
});

test("mail not set up: 503 email_unavailable before anything is stored", async () => {
  mail.mailReady.mockReturnValue(false);
  expect(await read(await ask(SUB))).toEqual([503, { error: "email_unavailable" }]);
  expect(db.subscribeRequest).not.toHaveBeenCalled();
});

test.each([
  [{ ...SUB, email: "not-an-address" }, { error: "invalid", field: "email" }],
  [{ ...SUB, email: `${"a".repeat(250)}@x.io` }, { error: "invalid", field: "email" }],
  [{ ...SUB, email: 7 }, { error: "invalid", field: "email" }],
  [{ ...SUB, lang: "fr" }, { error: "invalid", field: "lang" }],
  [{ ...SUB, source: "door" }, { error: "invalid", field: "source" }],
  [{ ...SUB, consent: false }, { error: "needs_consent" }],
  [{ ...SUB, consent: "true" }, { error: "needs_consent" }],
  [{ ...SUB, consent_version: undefined }, { error: "needs_consent" }],
  [{ ...SUB, consent_version: 1.5 }, { error: "needs_consent" }],
  [{ ...SUB, consent_version: 0 }, { error: "needs_consent" }],
  [{ ...SUB, consent_version: 1e300 }, { error: "needs_consent" }],
])("%j is a 400 that reaches no database", async (body, answer) => {
  expect(await read(await ask(body))).toEqual([400, answer]);
  expect(db.subscribeRequest).not.toHaveBeenCalled();
});

test("a new address and a quiet one get the same answer; only the new one mails, after the answer, with its secret", async () => {
  const a = await ask(SUB);
  expect(await read(a)).toEqual([200, {}]);
  expect(a.headers.get("cache-control")).toBe("no-store");
  expect(a.headers.getSetCookie().find((c) => c.startsWith("vegenus_d="))).toMatch(/Max-Age=86400/);
  expect(later).toHaveLength(1);
  const [sent, secret] = memberMail.sendSubscribeMail.mock.calls[0];
  expect(sent).toEqual(SEND);
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const [from, fields, secretHash, device] = db.subscribeRequest.mock.calls[0];
  expect(from).toBe(TOKEN);
  expect(fields).toEqual({ email: "sub1@example.test", lang: "vi", source: "wish", consent: 2 });
  expect(secretHash).toEqual(createHash("sha256").update(secret).digest()); // only the hash reaches the database
  expect(device).toMatch(/^[A-Za-z0-9_-]{43}$/);
  for (const status of ["quiet"]) {
    db.subscribeRequest.mockResolvedValue({ status });
    memberMail.sendSubscribeMail.mockClear();
    const b = await ask(SUB);
    expect(await read(b)).toEqual([200, {}]);
    expect(memberMail.sendSubscribeMail).not.toHaveBeenCalled();
  }
});

test("the database's refusals: needs_consent 400, rate_limited 429, a page that opens nothing 404, an outage 503", async () => {
  db.subscribeRequest.mockResolvedValueOnce({ status: "needs_consent" });
  expect(await read(await ask(SUB))).toEqual([400, { error: "needs_consent" }]);
  db.subscribeRequest.mockResolvedValueOnce({ status: "rate_limited" });
  expect(await read(await ask(SUB))).toEqual([429, { error: "rate_limited" }]);
  db.subscribeRequest.mockResolvedValueOnce(null);
  expect(await read(await ask(SUB))).toEqual([404, { error: "not_available" }]);
  db.subscribeRequest.mockRejectedValueOnce(new Error("down"));
  expect(await read(await ask(SUB))).toEqual([503, { error: "unavailable" }]);
  expect(memberMail.sendSubscribeMail).not.toHaveBeenCalled();
});

test("the credential: a Published page's name, a signed-in Member's id, or none (404)", async () => {
  await ask({ ...SUB, page: "our-page" }, { cookie: "" });
  expect(db.subscribeRequest.mock.calls[0][0]).toEqual({ page: "our-page" });
  const member = await ask(SUB, { cookie: "sb-local-auth-token=x" });
  expect(db.subscribeRequest.mock.calls[1][0]).toEqual({ member: MEMBER });
  expect(member.headers.getSetCookie().find((c) => c.startsWith("vegenus_d="))).toBeUndefined();
  db.subscribeRequest.mockClear();
  expect(await read(await ask(SUB, { cookie: "" }))).toEqual([404, { error: "not_available" }]);
  getUser.mockResolvedValue({ data: { user: { id: "o", app_metadata: {} } }, error: null }); // an owner's session is no Member's
  expect((await ask(SUB, { cookie: "sb-local-auth-token=x" })).status).toBe(404);
  expect(db.subscribeRequest).not.toHaveBeenCalled();
});

// E48: the landing's button POSTs the secret from the fragment.
test("confirm: ok, already active (the same 200), full 409, gone 410; only the hash reaches the database", async () => {
  db.subscribeConfirm.mockResolvedValue("ok");
  const ok = await call(confirm.POST, "/confirm", { secret: SECRET });
  expect(await read(ok)).toEqual([200, {}]);
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect(db.subscribeConfirm).toHaveBeenCalledWith(createHash("sha256").update(SECRET).digest());
  db.subscribeConfirm.mockResolvedValue("full");
  expect(await read(await call(confirm.POST, "/confirm", { secret: SECRET }))).toEqual([409, { error: "full" }]);
  db.subscribeConfirm.mockResolvedValue("gone");
  expect(await read(await call(confirm.POST, "/confirm", { secret: SECRET }))).toEqual([410, { error: "gone" }]);
  db.subscribeConfirm.mockRejectedValue(new Error("down"));
  expect(await read(await call(confirm.POST, "/confirm", { secret: SECRET }))).toEqual([503, { error: "unavailable" }]);
  db.subscribeConfirm.mockClear();
  for (const body of [null, {}, { secret: 7 }, { secret: "short" }]) {
    expect(await read(await call(confirm.POST, "/confirm", body))).toEqual([410, { error: "gone" }]);
  }
  expect(db.subscribeConfirm).not.toHaveBeenCalled();
});
