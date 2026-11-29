import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

// Rules recheck (2026-10-29): a failing limiter or Auth call is the same generic answer as a wrong
// password (E22), a 303 back to the form, never a framework 500 (as Codex found for the guest route, T1.5a).
const signInWithPassword = vi.fn();
const signOut = vi.fn();
const startSession = vi.fn();
vi.mock("@/lib/server-db", () => ({ loginAllowed: vi.fn(), sessionKeepAdd: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  plainAuth: () => ({ signInWithPassword, signOut }),
  startSession,
}));
const { loginAllowed, sessionKeepAdd } = await import("@/lib/server-db");
const { POST } = await import("./route");

const FAILED = "http://localhost:3000/login?error=1&next=%2Fapp";
const login = (extra: Record<string, string> = {}) =>
  POST(
    new NextRequest("http://localhost:3000/api/owner/login", {
      method: "POST",
      headers: { origin: "http://localhost:3000" },
      body: new URLSearchParams({ email: "owner@example.test", password: "placeholder-password-1", next: "/app", ...extra }),
    }),
  );
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const session = (member: boolean) => ({
  access_token: ["h", b64({ sub: "00000000-0000-0000-0000-0000000000e1", session_id: "00000000-0000-0000-0000-00000000c001" }), "s"].join("."),
  refresh_token: "r",
  user: { id: "00000000-0000-0000-0000-0000000000e1", app_metadata: member ? { member: true } : {} },
});

beforeEach(() => {
  vi.mocked(loginAllowed).mockReset().mockResolvedValue(true);
  signInWithPassword.mockReset().mockResolvedValue({ data: { session: session(false) }, error: null });
  signOut.mockReset().mockResolvedValue({ error: null });
  startSession.mockReset().mockResolvedValue(true);
  vi.mocked(sessionKeepAdd).mockReset();
});

test("a valid login goes to the next owner page", async () => {
  const res = await login();
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("http://localhost:3000/app");
});

test("a limiter failure is the generic failed answer", async () => {
  vi.mocked(loginAllowed).mockRejectedValue(new Error("db down"));
  const res = await login();
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(FAILED);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(signInWithPassword).not.toHaveBeenCalled();
});

test("an Auth failure that throws is the generic failed answer", async () => {
  signInWithPassword.mockRejectedValue(new Error("auth down"));
  const res = await login();
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(FAILED);
});

// T3.6b (E33): a Member's password at the owner door is a failed login, and its session is ended at once.
test("a Member signing in at /login is the generic failed answer and is signed straight out", async () => {
  signInWithPassword.mockResolvedValue({ data: { session: session(true) }, error: null });
  const res = await login();
  expect(res.headers.get("location")).toBe(FAILED);
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(startSession).not.toHaveBeenCalled();
});

// Privacy design §4.3 (O1): unticked is session-only; ticked records the session before its cookies are written.
test("Keep me signed in on O1", async () => {
  await login();
  expect(startSession).toHaveBeenLastCalledWith(session(false), false, false);
  expect(sessionKeepAdd).not.toHaveBeenCalled();
  await login({ keep: "on" });
  expect(sessionKeepAdd).toHaveBeenCalledExactlyOnceWith("00000000-0000-0000-0000-00000000c001", "00000000-0000-0000-0000-0000000000e1");
  expect(startSession).toHaveBeenLastCalledWith(session(false), false, true);
});
