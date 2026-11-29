import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { NOTICE, PRIVACY } from "@/lib/privacy";
import * as route from "./route";

// T3.7 versioned notice read (.design/subscribers CHECKS "Carried to build"): an open tab whose bundled notice is older
// than the server's reads the current version, date and P1 text without a reload, keeping its draft in memory.
const call = ({ origin = "http://localhost:3000", guest = "1" } = {}) =>
  route.POST(new NextRequest("http://localhost:3000/api/privacy/notice", { method: "POST", headers: { origin, "x-vegenus-guest": guest, "content-type": "application/json" }, body: "{}" }));

test("only POST, same origin with the guest header; the current version, date and notice, never cached", async () => {
  expect(Object.keys(route)).toEqual(["POST"]);
  expect((await call({ origin: "https://evil.example.test" })).status).toBe(403);
  expect((await call({ guest: "" })).status).toBe(403);
  const res = await call();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ version: PRIVACY.version, updated: PRIVACY.updated, notice: JSON.parse(JSON.stringify(NOTICE)) });
});
