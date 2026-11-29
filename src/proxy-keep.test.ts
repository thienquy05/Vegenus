import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KEEP_COOKIE } from "./lib/auth";
import { proxy } from "./proxy";

// T3.6b review: "Keep me signed in" through the proxy, which refreshes a Member's session on a guest page. With the real
// @supabase/ssr and auth-js (only the network is stubbed: the Auth token endpoint answers a refreshed session, the
// session_keep_until call the row's deadline), every cookie it writes lasts exactly the rest of the row's 30 days and a
// refresh never extends it (privacy design §4.3, §7, Q100). Placeholder values only.
const COOKIE = "sb-auth-auth-token"; // the cookie name @supabase/ssr derives from http://auth.invalid
const SESSION_ID = "00000000-0000-0000-0000-00000000c001";
const b64 = (value: object | string) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const accessToken = (exp: number) =>
  [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: "member", exp, aud: "authenticated", session_id: SESSION_ID }), "sig"].join(".");
const user = { id: "00000000-0000-0000-0000-0000000000d1", aud: "authenticated", role: "authenticated", app_metadata: { member: true }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const session = (exp: number, refresh: string) => ({ access_token: accessToken(exp), refresh_token: refresh, token_type: "bearer", expires_in: 3600, expires_at: exp, user });

let refreshed = 0;
let until = 0;
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "http://auth.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "placeholder-key");
  refreshed = 0;
  until = Date.now() + 10 * 86400_000; // signed in with Keep me signed in 20 days ago
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/rest/v1/rpc/session_keep_until")) return Response.json(new Date(until).toISOString());
    if (url.includes("grant_type=refresh_token")) {
      refreshed++;
      return Response.json(session(now() + 3600, "placeholder-refresh-2"));
    }
    return Response.json(user);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("a kept session refreshed on a guest page: every cookie's Max-Age is the row's remaining time, never more", async () => {
  const cookie = `${COOKIE}=base64-${b64(session(now() - 600, "placeholder-refresh"))}; ${KEEP_COOKIE}=${SESSION_ID}`;
  const res = await proxy(new NextRequest("http://localhost:3000/g/home", { headers: { cookie } }));
  expect(refreshed).toBe(1);
  const written = res.headers.getSetCookie().filter((c) => c.startsWith("sb-") || c.startsWith(`${KEEP_COOKIE}=`));
  expect(written.map((c) => c.split("=")[0]).sort()).toEqual([COOKIE, KEEP_COOKIE]);
  const left = (until - Date.now()) / 1000;
  for (const c of written) {
    const age = Number(c.match(/Max-Age=(\d+)/i)?.[1]);
    expect(age, c.split("=")[0]).toBeLessThanOrEqual(left);
    expect(age, c.split("=")[0]).toBeGreaterThan(left - 5);
  }
  const stored = JSON.parse(Buffer.from(res.cookies.get(COOKIE)!.value.slice("base64-".length), "base64url").toString());
  expect(stored.refresh_token).toBe("placeholder-refresh-2"); // the refreshed session was written
  expect(res.cookies.get(KEEP_COOKIE)?.value).toBe(SESSION_ID);
});
