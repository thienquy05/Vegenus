import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.6a: O15's Members (token flow §10.3; data model §3.6, §3.8; E33, E38, Q38). The database decides the owner and
// which ids are still this page's Members, enqueues each Auth id and deletes the rows; the routes check the call's shape.
const getUser = vi.fn();
const rpc = vi.fn();
const mail = vi.hoisted(() => ({ mailReady: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
vi.mock("@/lib/email", () => mail);
const get = (await import("./get/route")).POST;
const remove = (await import("./remove/route")).POST;

const call = (handler: typeof get, path: string, body?: unknown, origin = "http://localhost:3000") =>
  handler(
    new NextRequest(`http://localhost:3000/api/owner/members${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const A = "00000000-0000-0000-0000-0000000000d1";
const B = "00000000-0000-0000-0000-0000000000d2";
const LIST = { cap: 50, used: 2, accounts: [{ user_id: B, display_name: "[GUEST]", created_at: "2026-11-28T00:00:00.000Z" }] };

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000e1" } } });
  rpc.mockReset();
  mail.mailReady.mockReset().mockReturnValue(true);
});

test("read answers the Members with whether mail works, with no-store", async () => {
  rpc.mockResolvedValue({ data: LIST, error: null });
  const res = await call(get, "/get");
  expect([res.status, await res.json()]).toEqual([200, { members: { ...LIST, email_ready: true } }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("owner_members_get");
});

test("every route: another origin, no session, not the owner, before Finish, an outage", async () => {
  for (const [handler, path, body] of [
    [get, "/get", undefined],
    [remove, "/remove", { user_ids: [A] }],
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

test("a removal passes the ids the owner saw and answers the new list and how many were removed", async () => {
  rpc.mockResolvedValue({ data: { members: LIST, removed: 1 }, error: null });
  const res = await call(remove, "/remove", { user_ids: [A, B.toUpperCase()] });
  expect([res.status, await res.json()]).toEqual([200, { members: { ...LIST, email_ready: true }, removed: 1 }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("owner_remove_members", { user_ids: [A, B.toUpperCase()] });
});

test("a malformed removal is refused before the database", async () => {
  const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
  for (const body of [null, [], {}, { user_ids: [] }, { user_ids: A }, { user_ids: ["x"] }, { user_ids: [A, null] }, { user_ids: many }, { user_ids: [A], extra: 1 }]) {
    expect((await call(remove, "/remove", body)).status, JSON.stringify(body)).toBe(400);
  }
  rpc.mockResolvedValue({ data: null, error: { code: "08006" } });
  expect((await call(remove, "/remove", { user_ids: many.slice(0, 50) })).status).toBe(503);
  expect(rpc).toHaveBeenCalledTimes(1);
});
