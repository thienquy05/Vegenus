import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KEEP_COOKIE, supabaseAuth } from "./auth";

// "Keep me signed in" (privacy design §4.3, §7, §8 test 3; Q99, Q100), at the one cookie writer. Unticked: the session
// cookies have no lifetime (they end with the browser). Ticked: the writer finds the session_keep row with the session's
// own token and gives the cookies the rest of its 30 days, never more, also on a refresh; vegenus_keep names the
// session. A forged vegenus_keep with no row is session-only, and a sign-out clears both. Real @supabase/ssr and
// auth-js; only the network is stubbed.
const URL_ = "http://auth.invalid";
const COOKIE = "sb-auth-auth-token";
const SESSION_ID = "00000000-0000-0000-0000-00000000c001";
const b64 = (value: object | string) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const accessToken = (exp: number, sid = SESSION_ID) =>
  [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: "member", exp, aud: "authenticated", session_id: sid }), "sig"].join(".");
const user = { id: "00000000-0000-0000-0000-0000000000d1", aud: "authenticated", role: "authenticated", app_metadata: { member: true }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const session = (exp: number, refresh = "placeholder-refresh") =>
  ({ access_token: accessToken(exp), refresh_token: refresh, token_type: "bearer", expires_in: 3600, expires_at: exp, user });

type Written = { name: string; value: string; maxAge?: number };
let jar: Map<string, string>;
let written: Written[];
let keepUntil: string | null | Error;
let keepAsked: string[];
const client = (keep = false) =>
  supabaseAuth(
    {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll(list) {
        for (const { name, value, options } of list) {
          written.push({ name, value, maxAge: options.maxAge });
          if (options.maxAge === 0) jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
    false,
    true,
    keep,
  );

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", URL_);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "placeholder-key");
  jar = new Map();
  written = [];
  keepUntil = null;
  keepAsked = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/rest/v1/rpc/session_keep_until")) {
      keepAsked.push(new Headers(init?.headers).get("authorization") ?? "");
      if (keepUntil instanceof Error) throw keepUntil;
      return Response.json(keepUntil);
    }
    if (url.includes("grant_type=refresh_token")) return Response.json(session(now() + 3600, "placeholder-refresh-2"));
    if (url.includes("/logout")) return new Response(null, { status: 204 });
    return Response.json(user);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sessionCookie = () => written.find((w) => w.name === COOKIE && w.maxAge !== 0);
const keepCookie = () => written.find((w) => w.name === KEEP_COOKIE);

test("unticked: the session cookie has no lifetime, no vegenus_keep, and nothing is looked up", async () => {
  await client().auth.setSession(session(now() + 3600));
  expect(sessionCookie()).toBeDefined();
  expect(sessionCookie()!.maxAge).toBeUndefined();
  expect(keepCookie()).toBeUndefined();
  expect(keepAsked).toEqual([]);
});

test("ticked: the cookies last the rest of the 30 days the row holds, and vegenus_keep names the session", async () => {
  keepUntil = new Date(Date.now() + 30 * 86400_000).toISOString();
  await client(true).auth.setSession(session(now() + 3600));
  const maxAge = sessionCookie()!.maxAge!;
  expect(maxAge).toBeGreaterThan(30 * 86400 - 5);
  expect(maxAge).toBeLessThanOrEqual(30 * 86400);
  expect(keepCookie()).toEqual({ name: KEEP_COOKIE, value: SESSION_ID, maxAge });
  // The row is read with the new session's own token, so the database names the session, not the cookie.
  expect(keepAsked).toEqual([`Bearer ${accessToken(JSON.parse(Buffer.from(jar.get(COOKIE)!.slice(7), "base64url").toString()).expires_at)}`]);
});

test("a refresh of a kept session keeps its sign-in deadline and does not extend it", async () => {
  keepUntil = new Date(Date.now() + 10 * 86400_000).toISOString(); // signed in 20 days ago
  jar.set(COOKIE, `base64-${b64(session(now() - 600))}`);
  jar.set(KEEP_COOKIE, SESSION_ID);
  expect((await client().auth.getUser()).data.user?.id).toBe(user.id);
  const maxAge = sessionCookie()!.maxAge!;
  expect(maxAge).toBeGreaterThan(10 * 86400 - 5);
  expect(maxAge).toBeLessThanOrEqual(10 * 86400);
  expect(keepCookie()?.maxAge).toBe(maxAge);
});

test("a forged vegenus_keep with no matching row gives a session-only cookie and is removed", async () => {
  keepUntil = null;
  jar.set(COOKIE, `base64-${b64(session(now() - 600))}`);
  jar.set(KEEP_COOKIE, SESSION_ID);
  await client().auth.getUser();
  expect(sessionCookie()!.maxAge).toBeUndefined();
  expect(keepCookie()).toEqual({ name: KEEP_COOKIE, value: "", maxAge: 0 });
});

test("a vegenus_keep naming another session is not looked up", async () => {
  jar.set(COOKIE, `base64-${b64(session(now() - 600))}`);
  jar.set(KEEP_COOKIE, "00000000-0000-0000-0000-00000000c099");
  await client().auth.getUser();
  expect(keepAsked).toEqual([]);
  expect(sessionCookie()!.maxAge).toBeUndefined();
});

test("when the row cannot be read the cookie is session-only (the shorter lifetime)", async () => {
  keepUntil = new Error("network");
  await client(true).auth.setSession(session(now() + 3600));
  expect(sessionCookie()!.maxAge).toBeUndefined();
  expect(keepCookie()).toBeUndefined();
});

test("a sign-out clears the session cookies and vegenus_keep", async () => {
  jar.set(COOKIE, `base64-${b64(session(now() + 3600))}`);
  jar.set(KEEP_COOKIE, SESSION_ID);
  await client().auth.signOut({ scope: "local" });
  expect(jar.has(COOKIE)).toBe(false);
  expect(jar.has(KEEP_COOKIE)).toBe(false);
});
