import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.7: the signed-in Member's updates switch (Q81; privacy design §4.2). Same origin with the guest header, then a
// Member's session; turning on carries the notice version it showed and the database refuses another (needs_consent,
// nothing stored).
const getUser = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
const { POST } = await import("./route");

const call = (body: unknown, { origin = "http://localhost:3000", guest = "1" } = {}) =>
  POST(
    new NextRequest("http://localhost:3000/api/account/updates", {
      method: "POST",
      headers: { origin, "x-vegenus-guest": guest, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const read = async (res: Response) => [res.status, await res.json().catch(() => null)];

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000d1", app_metadata: { member: true } } }, error: null });
  rpc.mockReset().mockResolvedValue({ data: { updates: true }, error: null });
});

test("another origin, a missing guest header, no session, an owner's session, an Auth outage", async () => {
  expect((await call({ updates: true, consent_version: 2 }, { origin: "https://evil.example.test" })).status).toBe(403);
  expect((await call({ updates: true, consent_version: 2 }, { guest: "" })).status).toBe(403);
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await call({ updates: true, consent_version: 2 })).status).toBe(401);
  getUser.mockResolvedValueOnce({ data: { user: { id: "o", app_metadata: {} } }, error: null });
  expect((await call({ updates: true, consent_version: 2 })).status).toBe(401);
  getUser.mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthRetryableFetchError", status: 0, message: "down" } });
  expect((await call({ updates: true, consent_version: 2 })).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});

test("on with the notice version, off without one; the answer is the switch, never cached", async () => {
  const on = await call({ updates: true, consent_version: 2 });
  expect(await read(on)).toEqual([200, { updates: true }]);
  expect(on.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("account_set_updates", { updates: true, consent_version: 2 });
  rpc.mockResolvedValue({ data: { updates: false }, error: null });
  expect(await read(await call({ updates: false }))).toEqual([200, { updates: false }]);
  expect(rpc).toHaveBeenLastCalledWith("account_set_updates", { updates: false, consent_version: null });
});

test("needs_consent is a 400; a Member gone meanwhile 401; an outage 503; a malformed call reaches no database", async () => {
  rpc.mockResolvedValueOnce({ data: { error: "needs_consent" }, error: null });
  expect(await read(await call({ updates: true, consent_version: 1 }))).toEqual([400, { error: "needs_consent" }]);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect((await call({ updates: true, consent_version: 2 })).status).toBe(401);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
  expect((await call({ updates: true, consent_version: 2 })).status).toBe(503);
  rpc.mockClear();
  for (const body of [null, {}, { updates: "true" }, { updates: true, consent_version: "2" }, { updates: true, consent_version: 1e300 }]) {
    expect((await call(body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});
