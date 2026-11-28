import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.8b: O18's wording read, save and publish (data model §3.12; editable wording §4). The database decides; the
// routes check the call's shape, pass it on and turn each status into an answer the screen can act on.
const getUser = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
const save = (await import("./route")).POST;
const get = (await import("./get/route")).POST;
const publish = (await import("./publish/route")).POST;

const call = (handler: typeof save, path: string, body?: unknown, origin = "http://localhost:3000") =>
  handler(
    new NextRequest(`http://localhost:3000/api/owner/copy${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const CHANGE = { key: "wishes.button", lang: "en", text: "Write to us soon", version: 2 };

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000f1" } } });
  rpc.mockReset();
});

test("read answers the editor's data, with no-store", async () => {
  rpc.mockResolvedValue({ data: { draft_rev: 0, keys: [], fields: {} }, error: null });
  const res = await call(get, "/get");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ copy: { draft_rev: 0, keys: [], fields: {} } });
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(rpc).toHaveBeenCalledWith("owner_copy_get");
});

test("every route: another origin, no session, not the owner, before Finish, an outage", async () => {
  for (const [handler, path, body] of [
    [get, "/get", undefined],
    [save, "", { changes: [CHANGE] }],
    [publish, "/publish", { expected_draft_rev: 1 }],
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

test("a save passes the changes on and answers each status", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "saved", draft_rev: 4, rows: [{ ...CHANGE, version: 3 }] }, error: null });
  const saved = await call(save, "", { changes: [CHANGE] });
  expect(rpc).toHaveBeenCalledWith("owner_copy_save", { changes: [CHANGE] });
  expect([saved.status, await saved.json()]).toEqual([200, { saved: { draft_rev: 4, rows: [{ ...CHANGE, version: 3 }] } }]);

  const rows = [{ key: "wishes.button", lang: "en", draft: "Saved elsewhere", version: 5 }];
  rpc.mockResolvedValueOnce({ data: { status: "conflict", rows }, error: null });
  const conflict = await call(save, "", { changes: [CHANGE] });
  expect([conflict.status, await conflict.json()]).toEqual([409, { error: "conflict", rows }]);

  rpc.mockResolvedValueOnce({ data: { status: "invalid", key: "home.days", lang: "vi", rule: "token_required" }, error: null });
  const invalid = await call(save, "", { changes: [CHANGE] });
  expect([invalid.status, await invalid.json()]).toEqual([400, { error: "invalid", key: "home.days", lang: "vi", rule: "token_required" }]);
});

test("a malformed save is refused before the database", async () => {
  const many = Array.from({ length: 55 }, (_, i) => ({ ...CHANGE, key: `k${i}` }));
  for (const body of [
    null,
    {},
    { changes: [] },
    { changes: CHANGE },
    { changes: many },
    { changes: [{ ...CHANGE, lang: "fr" }] },
    { changes: [{ ...CHANGE, version: 0 }] },
    { changes: [{ ...CHANGE, version: 1.5 }] },
    { changes: [{ ...CHANGE, text: null }] },
    { changes: [{ ...CHANGE, text: "x".repeat(6001) }] },
    { changes: [{ ...CHANGE, key: 7 }] },
    { changes: [{ ...CHANGE, extra: true }] },
  ]) {
    expect((await call(save, "", body)).status, JSON.stringify(body)?.slice(0, 80)).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("publish names the draft revision it read and answers each status", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "published", published_rev: 4, published_at: "2026-11-28T00:00:00Z", languages: ["en"] },
    error: null,
  });
  const ok = await call(publish, "/publish", { expected_draft_rev: 4 });
  expect(rpc).toHaveBeenCalledWith("owner_copy_publish", { expected_draft_rev: 4 });
  expect([ok.status, await ok.json()]).toEqual([
    200,
    { published: { published_rev: 4, published_at: "2026-11-28T00:00:00Z", languages: ["en"] } },
  ]);
  for (const status of ["conflict", "default_incomplete"]) {
    rpc.mockResolvedValueOnce({ data: { status }, error: null });
    const refused = await call(publish, "/publish", { expected_draft_rev: 4 });
    expect([refused.status, await refused.json()]).toEqual([409, { error: status }]);
  }
  rpc.mockClear();
  for (const body of [null, {}, { expected_draft_rev: -1 }, { expected_draft_rev: 1.5 }, { expected_draft_rev: "4" }]) {
    expect((await call(publish, "/publish", body)).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});
