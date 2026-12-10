import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const getUser = vi.fn();
vi.mock("./lib/auth", async (original) => ({ ...(await original<typeof import("./lib/auth")>()), supabaseAuth: vi.fn(() => ({ auth: { getUser } })) }));

const { supabaseAuth } = await import("./lib/auth");
const { proxy } = await import("./proxy");

beforeEach(() => vi.clearAllMocks());

const csp = async (path: string) => (await proxy(new NextRequest(`http://localhost:3000${path}`))).headers.get("content-security-policy") ?? "";
const nonceOf = (policy: string) => policy.match(/'nonce-([^']+)'/)?.[1];

// Design 7 §3: a strict CSP on every page (no 'unsafe-inline' scripts, no framing), with a fresh nonce
// that Next.js applies to its own scripts.
test.each(["/", "/login", "/g", "/g/home", "/app"])("%s gets a strict nonce CSP", async (path) => {
  const policy = await csp(path);
  const script = policy.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
  expect(nonceOf(script)).toBeTruthy();
  expect(script).toContain("'strict-dynamic'");
  expect(script).not.toContain("'unsafe-inline'");
  for (const directive of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) {
    expect(policy).toContain(directive);
  }
});

test("each request gets its own nonce, and rendering sees it", async () => {
  const response = await proxy(new NextRequest("http://localhost:3000/g"));
  const nonce = nonceOf(response.headers.get("content-security-policy") ?? "");
  // Next.js reads the nonce from the forwarded request CSP header (x-middleware-request-*).
  expect(response.headers.get("x-middleware-request-content-security-policy")).toContain(`'nonce-${nonce}'`);
  expect(nonceOf(await csp("/g"))).not.toBe(nonce);
});

// Over plain http (the local server e2e uses) the upgrade would send every script to https and break the page.
test("insecure requests are upgraded only on https", async () => {
  expect(await csp("/g")).not.toContain("upgrade-insecure-requests");
  expect((await proxy(new NextRequest("https://vegenus.example/g"))).headers.get("content-security-policy")).toContain("upgrade-insecure-requests");
});

test("owner routes refresh the session; guest pages only when a session cookie is there", async () => {
  await proxy(new NextRequest("http://localhost:3000/g/home"));
  const session = { headers: { cookie: "sb-x-auth-token=v" } };
  await proxy(new NextRequest("http://localhost:3000/login", session));
  await proxy(new NextRequest("http://localhost:3000/", session));
  expect(supabaseAuth).not.toHaveBeenCalled();
  await proxy(new NextRequest("http://localhost:3000/app"));
  expect(getUser).toHaveBeenCalledOnce();
  // T3.6b review: a Member reads the guest pages with its session, which a server component cannot refresh.
  for (const path of ["/g", "/g/home"]) await proxy(new NextRequest(`http://localhost:3000${path}`, session));
  await proxy(new NextRequest("http://localhost:3000/g/home", { headers: { cookie: "sb-x-auth-token.0=v" } }));
  expect(getUser).toHaveBeenCalledTimes(4);
  // Visitor pages never read a session (requireVisitor), so they cost no Auth call.
  await proxy(new NextRequest("http://localhost:3000/p/our-page/memories", session));
  expect(getUser).toHaveBeenCalledTimes(4);
});

test("a refreshed guest page forwards the new cookies to rendering and sets them on the answer", async () => {
  vi.mocked(supabaseAuth).mockImplementationOnce((methods) => ({
    auth: { getUser: async () => methods.setAll?.([{ name: "sb-x-auth-token", value: "new", options: { path: "/" } }], { "Cache-Control": "private, no-store" }) },
  }) as never);
  const res = await proxy(new NextRequest("http://localhost:3000/g/home", { headers: { cookie: "sb-x-auth-token=old" } }));
  expect(res.cookies.get("sb-x-auth-token")?.value).toBe("new");
  expect(res.headers.get("x-middleware-request-cookie")).toContain("sb-x-auth-token=new");
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("content-security-policy")).toContain("'nonce-");
});

afterEach(() => vi.unstubAllEnvs()); // also after a failed assertion

// O5 previews (owner UI "O4 Content list and O5 Item editor"): owner pages show images signed by Supabase Storage, so
// their img-src names the Supabase origin. Guest pages (Phase 4 gate) show photos, posters, map textures, video and
// voice from the 5-minute signed URLs (Q29), so their img-src and media-src name only the signed-object path. No other
// page names Supabase, and nothing else is loosened.
test("owner pages may show images from the Supabase origin, guest pages only its signed objects; other pages neither", async () => {
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.example/");
  const dir = (policy: string, name: string) => policy.split(";").find((d) => d.trim().startsWith(`${name} `))?.trim();
  const signed = "https://project.supabase.example/storage/v1/object/sign/";
  expect(dir(await csp("/app"), "img-src")).toBe("img-src 'self' blob: data: https://project.supabase.example");
  expect(dir(await csp("/app"), "media-src")).toBeUndefined();
  for (const path of ["/g", "/g/home", "/p/name"]) {
    expect(dir(await csp(path), "img-src"), path).toBe(`img-src 'self' blob: data: ${signed}`);
    expect(dir(await csp(path), "media-src"), path).toBe(`media-src 'self' ${signed}`);
  }
  for (const path of ["/", "/login", "/join", "/gallery", "/pp"]) {
    expect(dir(await csp(path), "img-src"), path).toBe("img-src 'self' blob: data:");
    expect(dir(await csp(path), "media-src"), path).toBeUndefined();
  }
});

// O6 uploads (owner UI "O6 Upload"): owner pages send files to their signed upload URLs on the Supabase origin.
test("owner pages may send files to Supabase signed upload URLs and nothing else there; other pages may not", async () => {
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.example/");
  const connect = (policy: string) => policy.split(";").find((d) => d.trim().startsWith("connect-src"))?.trim();
  // Only the signed-upload path (a trailing / matches as a prefix), not the whole origin: no REST or auth calls.
  expect(connect(await csp("/app"))).toBe("connect-src 'self' https://project.supabase.example/storage/v1/object/upload/sign/");
  for (const path of ["/", "/login", "/g", "/g/home", "/p/name"]) expect(connect(await csp(path)), path).toBe("connect-src 'self'");
});
