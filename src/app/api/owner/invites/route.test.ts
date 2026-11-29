import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// T3.6a: O16's invite codes (token flow §10.3; data model §3.6; E38, Q38, Q79). The database decides the owner, the cap
// and each state; the routes check the call's shape, draw the code, send only its keyed hash, add whether mail works
// (nobody can redeem before it does) and turn each answer into one the screen can act on. The code is returned once.
const getUser = vi.fn();
const rpc = vi.fn();
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
vi.mock("@/lib/email", () => mail);
process.env.VEGENUS_HMAC_SECRET = "test-secret";
const create = (await import("./route")).POST;
const get = (await import("./get/route")).POST;
const revoke = (await import("./revoke/route")).POST;

const call = (handler: typeof create, path: string, body?: unknown, origin = "http://localhost:3000") =>
  handler(
    new NextRequest(`http://localhost:3000/api/owner/invites${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const ID = "00000000-0000-0000-0000-0000000000c1";
const CODE = { id: ID, label: "[CARD]", state: "open", created_at: "2026-11-28T00:00:00.000Z", expires_at: null, reserved_until: null, redeemed_at: null, member_user_id: null };
// A redeemed code names the live Member it made (O16 gates Remove account on it), passed through as the database gives it.
const REDEEMED = { ...CODE, id: "00000000-0000-0000-0000-0000000000c2", state: "redeemed", redeemed_at: "2026-11-28T01:00:00.000Z", member_user_id: "00000000-0000-0000-0000-0000000000d1" };
const LIST = { cap: 50, used: 4, codes: [REDEEMED, CODE] };
const logs: unknown[][] = [];

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000e1" } } });
  rpc.mockReset();
  mail.mailReady.mockReset().mockReturnValue(false);
  logs.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args));
  }
});
afterEach(() => vi.restoreAllMocks());

test("read answers the list with whether mail works, with no-store, and never a code", async () => {
  rpc.mockResolvedValue({ data: LIST, error: null });
  const res = await call(get, "/get");
  expect([res.status, await res.json()]).toEqual([200, { invites: { ...LIST, email_ready: false } }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("owner_invites_get");
  mail.mailReady.mockReturnValue(true);
  expect((await (await call(get, "/get")).json()).invites.email_ready).toBe(true);
});

test("every route: another origin, no session, not the owner, before Finish, an outage", async () => {
  for (const [handler, path, body] of [
    [get, "/get", undefined],
    [create, "", { label: null, expires_in_days: null }],
    [revoke, "/revoke", { id: ID }],
  ] as const) {
    expect((await call(handler, path, body, "https://evil.example")).status).toBe(403);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await call(handler, path, body)).status).toBe(401);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect((await call(handler, path, body)).status).toBe(403);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "55000" } });
    const early = await call(handler, path, body);
    expect([early.status, await early.json()]).toEqual([409, { error: "setup_not_finished" }]);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    expect((await call(handler, path, body)).status).toBe(503);
  }
});

test("a create draws a code, sends only its keyed hash, answers the code once with the list, and logs nothing", async () => {
  rpc.mockResolvedValue({ data: { invites: LIST }, error: null });
  const res = await call(create, "", { label: "  [CARD]  ", expires_in_days: 7 });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const { code, invites } = await res.json();
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
  expect(invites).toEqual({ ...LIST, email_ready: false });
  const hash = createHmac("sha256", "test-secret").update(`invite:${code.replace("-", "")}`).digest("hex");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("owner_create_invite_code", { label: "[CARD]", expires_in_days: 7, code_hash: hash });
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(code.slice(0, 5));
  expect(JSON.stringify(logs)).not.toContain(code.slice(0, 5));
  // A second create is a new code.
  const again = await (await call(create, "", { label: null, expires_in_days: null })).json();
  expect(again.code).not.toBe(code);
  expect(rpc).toHaveBeenLastCalledWith("owner_create_invite_code", { label: null, expires_in_days: null, code_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
});

test("a label is NFC-normalised; 30 days and no expiry are the other choices", async () => {
  rpc.mockResolvedValue({ data: { invites: LIST }, error: null });
  const decomposed = "Cà phê";
  expect((await call(create, "", { label: decomposed, expires_in_days: 30 })).status).toBe(200);
  expect(rpc.mock.calls[0][1]).toMatchObject({ label: decomposed.normalize("NFC"), expires_in_days: 30 });
});

test("at the cap the create answers cap_reached and no code", async () => {
  rpc.mockResolvedValue({ data: { error: "cap_reached" }, error: null });
  const res = await call(create, "", { label: null, expires_in_days: null });
  expect([res.status, await res.json()]).toEqual([409, { error: "cap_reached" }]);
});

test("a malformed create is refused before the database", async () => {
  for (const body of [
    null,
    [],
    {},
    { label: null },
    { expires_in_days: null },
    { label: null, expires_in_days: null, extra: 1 },
    { label: "", expires_in_days: null },
    { label: "   ", expires_in_days: null },
    { label: "a".repeat(41), expires_in_days: null },
    { label: "two\nlines", expires_in_days: null },
    { label: 5, expires_in_days: null },
    { label: null, expires_in_days: 1 },
    { label: null, expires_in_days: "7" },
    { label: null, expires_in_days: 7.5 },
  ]) {
    expect((await call(create, "", body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("a database refusal of the input is a 400", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "22023" } });
  expect((await call(create, "", { label: null, expires_in_days: null })).status).toBe(400);
});

test("a revoke names the code and answers the list; an unknown or foreign id is a 404", async () => {
  rpc.mockResolvedValueOnce({ data: { ...LIST, codes: [REDEEMED, { ...CODE, state: "revoked" }] }, error: null });
  const res = await call(revoke, "/revoke", { id: ID });
  expect([res.status, await res.json()]).toEqual([200, { invites: { ...LIST, codes: [REDEEMED, { ...CODE, state: "revoked" }], email_ready: false } }]);
  expect(rpc).toHaveBeenCalledWith("owner_revoke_invite_code", { code_id: ID });
  rpc.mockResolvedValueOnce({ data: null, error: { code: "P0002" } });
  expect((await call(revoke, "/revoke", { id: ID })).status).toBe(404);
});

test("a malformed revoke is refused before the database", async () => {
  for (const body of [null, [], {}, { id: "x" }, { id: ID, extra: 1 }, { id: 5 }]) {
    expect((await call(revoke, "/revoke", body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});
