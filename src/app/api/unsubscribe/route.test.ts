import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// T3.7: one-click unsubscribe, no sign-in (token flow §10.5; S19a, E48). The link's secret is derived from the recipient
// with the server's secret (src/lib/join.ts), checked in constant time here; only a valid one reaches the database. Every
// answer is the same 200, so a link says nothing about whether it was known or already used.
const db = vi.hoisted(() => ({ unsubscribe: vi.fn() }));
vi.mock("@/lib/server-db", () => db);
process.env.VEGENUS_HMAC_SECRET = "test-secret";
const route = await import("./route");
const { unsubscribeSecret } = await import("@/lib/join");

const ID = "00000000-0000-0000-0000-0000000005a1";
const STAMP = 1_764_000_000; // the subscription's confirmation time: a link of an earlier confirmation names another one
const call = (body: unknown, { origin = "http://localhost:3000", guest = "1" } = {}) =>
  route.POST(
    new NextRequest("http://localhost:3000/api/unsubscribe", {
      method: "POST",
      headers: { origin, "x-vegenus-guest": guest, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const read = async (res: Response) => [res.status, await res.json()];

beforeEach(() => {
  db.unsubscribe.mockReset().mockResolvedValue(undefined);
});

test("only POST; another origin or a missing guest header is refused", async () => {
  expect(Object.keys(route)).toEqual(["POST"]);
  expect((await call({ secret: unsubscribeSecret("s", ID, STAMP) }, { origin: "https://evil.example.test" })).status).toBe(403);
  expect((await call({ secret: unsubscribeSecret("s", ID, STAMP) }, { guest: "" })).status).toBe(403);
  expect(db.unsubscribe).not.toHaveBeenCalled();
});

test("a valid link unsubscribes its subscription or Member, with no sign-in", async () => {
  const res = await call({ secret: unsubscribeSecret("s", ID, STAMP) });
  expect(await read(res)).toEqual([200, {}]);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(db.unsubscribe).toHaveBeenCalledExactlyOnceWith("s", ID, STAMP);
  expect(await read(await call({ secret: unsubscribeSecret("m", ID, STAMP) }))).toEqual([200, {}]);
  expect(db.unsubscribe).toHaveBeenLastCalledWith("m", ID, STAMP);
});

test("a forged, altered or malformed link gets the same 200 and reaches no database", async () => {
  const good = unsubscribeSecret("s", ID, STAMP);
  for (const secret of [
    good.replace(/^s/, "m"), // the kind is under the MAC
    good.replace(ID, ID.replace("5a1", "5a2")),
    good.replace(`.${STAMP}.`, `.${STAMP - 1}.`), // the confirmation time is under the MAC
    `${good.slice(0, -2)}AA`,
    `s.${ID}.${STAMP}.${"A".repeat(43)}`,
    `s.${ID}.${"A".repeat(43)}`, // a subscription's link without its confirmation time
    `m.${ID}.${"A".repeat(43)}`, // a Member's link without its consent time
    "nope",
    7,
    undefined,
  ]) {
    expect(await read(await call({ secret })), String(secret)).toEqual([200, {}]);
  }
  expect(db.unsubscribe).not.toHaveBeenCalled();
});

test("a database outage is a 503, so the landing can offer a retry", async () => {
  db.unsubscribe.mockRejectedValue(new Error("down"));
  expect(await read(await call({ secret: unsubscribeSecret("s", ID, STAMP) }))).toEqual([503, { error: "unavailable" }]);
});
