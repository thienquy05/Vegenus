import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.7: O15's subscriber removal (data model §3.7; E33). The database decides the owner and which ids are this page's;
// the route checks the call's shape. Member and co-editor are refused like on every owner route.
const getUser = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
const remove = (await import("./remove/route")).POST;

const call = (body?: unknown, origin = "http://localhost:3000") =>
  remove(
    new NextRequest("http://localhost:3000/api/owner/subscribers/remove", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const A = "00000000-0000-0000-0000-0000000005a1";

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000e1" } } });
  rpc.mockReset();
});

test("a removal passes the ids and answers how many went and how many were already gone, with no-store", async () => {
  rpc.mockResolvedValue({ data: { removed: 1, gone: 1 }, error: null });
  const res = await call({ ids: [A, A.toUpperCase()] });
  expect([res.status, await res.json()]).toEqual([200, { removed: 1, gone: 1 }]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("owner_remove_subscribers", { ids: [A, A.toUpperCase()] });
});

test("another origin, no session, a Member, a co-editor (42501), before Finish, an outage", async () => {
  expect((await call({ ids: [A] }, "https://evil.example")).status).toBe(403);
  getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await call({ ids: [A] })).status).toBe(401);
  getUser.mockResolvedValueOnce({ data: { user: { id: "m", app_metadata: { member: true } } } });
  expect((await call({ ids: [A] })).status).toBe(401);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect((await call({ ids: [A] })).status).toBe(403);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "55000" } });
  const early = await call({ ids: [A] });
  expect([early.status, await early.json()]).toEqual([409, { error: "setup_not_finished" }]);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "08006" } });
  expect((await call({ ids: [A] })).status).toBe(503);
});

test("a malformed removal is refused before the database", async () => {
  const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
  for (const body of [null, [], {}, { ids: [] }, { ids: A }, { ids: ["x"] }, { ids: [A, null] }, { ids: many }, { ids: [A], extra: 1 }, { user_ids: [A] }]) {
    expect((await call(body)).status, JSON.stringify(body)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});
