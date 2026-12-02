import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { GUEST_COOKIE, guestCookieOptions, isToken } from "./guest";

// Design 1 §3: 32 random bytes, base64url without padding = 43 characters.
test.each([
  ["A".repeat(43), true],
  ["abcXYZ019-_".padEnd(43, "x"), true],
  ["A".repeat(42), false],
  ["A".repeat(44), false],
  ["A".repeat(42) + "+", false],
  ["A".repeat(42) + "/", false],
  ["A".repeat(42) + "=", false],
  ["", false],
  [undefined, false],
  [43, false],
])("isToken(%j) is %s", (value, expected) => {
  expect(isToken(value)).toBe(expected);
});

// Privacy design §2 and Q34b: vegenus_g, HttpOnly, SameSite=Lax, 30 days; Secure on HTTPS.
test("the guest cookie options", () => {
  expect(GUEST_COOKIE).toBe("vegenus_g");
  expect(guestCookieOptions(true)).toEqual({ httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 30 * 24 * 60 * 60 });
  expect(guestCookieOptions(false).secure).toBe(false);
});

// T3.1a: guest media URLs. The database decides what qualifies; the secret key only signs those paths, 5 minutes (Q29).
test("guestMedia signs exactly the paths guest_media returns, per bucket, for 5 minutes", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({
    data: [
      { media_id: "m1", bucket: "media-thumb", path: "p/m1/thumb" },
      { media_id: "m2", bucket: "media-thumb", path: "p/m2/thumb" },
      { media_id: "m3", bucket: "media-video", path: "p/m3/video" },
    ],
    error: null,
  });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const signObjects = vi.fn(async (bucket: string, paths: string[]) =>
    paths.map((path) => ({ path, signedUrl: path === "p/m2/thumb" ? null : `https://s.example.test/${bucket}/${path}` })));
  vi.doMock("./storage-admin", () => ({ signObjects }));
  const { guestMedia } = await import("./guest");

  expect(await guestMedia("tok", ["m1", "m2", "m3", "m4"], "thumb")).toEqual({
    m1: "https://s.example.test/media-thumb/p/m1/thumb",
    m3: "https://s.example.test/media-video/p/m3/video",
  });
  expect(rpc).toHaveBeenCalledWith("guest_media", { token: "tok", ids: ["m1", "m2", "m3", "m4"], variant: "thumb" });
  expect(signObjects.mock.calls).toEqual([
    ["media-thumb", ["p/m1/thumb", "p/m2/thumb"], 300],
    ["media-video", ["p/m3/video"], 300],
  ]);
});

test("guestMedia throws on a database or storage failure, without the token in the message", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  vi.doMock("./storage-admin", () => ({ signObjects: vi.fn().mockResolvedValue(null) }));
  const { guestMedia } = await import("./guest");
  await expect(guestMedia("secret-token", ["m1"], "thumb")).rejects.toThrow(/^guest_media failed$/);

  rpc.mockResolvedValue({ data: [{ media_id: "m1", bucket: "media-thumb", path: "p" }], error: null });
  await expect(guestMedia("secret-token", ["m1"], "thumb")).rejects.toThrow(/^signing failed$/);
});

test("guestList and guestWishes pass the cursor to the database and throw without the token on failure", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({ data: [{ id: "i1" }], error: null });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { guestList, guestWishes } = await import("./guest");

  expect(await guestList("tok", "memories", null)).toEqual([{ id: "i1" }]);
  expect(rpc).toHaveBeenLastCalledWith("guest_list", { token: "tok", section: "memories", after_sort: null, after_id: null });
  await guestList("tok", "together", { sort: 3, id: "i1" });
  expect(rpc).toHaveBeenLastCalledWith("guest_list", { token: "tok", section: "together", after_sort: 3, after_id: "i1" });
  await guestWishes("tok", { created_at: "2026-11-20T10:00:00Z", id: "e1" });
  expect(rpc).toHaveBeenLastCalledWith("guest_guestbook_list", { token: "tok", after_created_at: "2026-11-20T10:00:00Z", after_id: "e1" });

  rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  await expect(guestList("secret-token", "memories", null)).rejects.toThrow(/^guest_list failed$/);
  await expect(guestWishes("secret-token", null)).rejects.toThrow(/^guest_guestbook_list failed$/);
});

// Re-review, T3.1b: a section turned off mid-visit is not-available too, not "nothing yet" (token flow §6, E5).
test("stillOpen: the token opens the page and, when asked, the section is still enabled", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({ data: { sections: ["home", "memories"] }, error: null });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { stillOpen } = await import("./guest");
  expect(await stillOpen("tok")).toBe(true);
  expect(await stillOpen("tok", "memories")).toBe(true);
  expect(await stillOpen("tok", "guestbook")).toBe(false);
  rpc.mockResolvedValue({ data: null, error: null });
  expect(await stillOpen("tok", "memories")).toBe(false);
});

// T3.1c: G3 reads one item through guest_item; none is null; a failure throws without the token.
test("guestItem returns the one row or null, and throws without the token", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({ data: [{ id: "i1" }], error: null });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { guestItem } = await import("./guest");
  expect(await guestItem("tok", "i1")).toEqual({ id: "i1" });
  expect(rpc).toHaveBeenCalledWith("guest_item", { token: "tok", item_id: "i1" });
  rpc.mockResolvedValue({ data: [], error: null });
  expect(await guestItem("tok", "i1")).toBeNull();
  rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  await expect(guestItem("tok", "i1")).rejects.toThrow(/^guest_item failed$/);
});

// T4.5 (MAP.md): G4 re-reads one loaded place through *_together_item, by each reader; G3's guest_item stays Memories-only.
test("guestItem for Together reads through the *_together_item functions of each reader", async () => {
  vi.resetModules();
  const rpc = vi.fn().mockResolvedValue({ data: [{ id: "i1", map: { x: 1, y: 2 } }], error: null });
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { guestItem } = await import("./guest");
  expect(await guestItem("tok", "i1", "together")).toEqual({ id: "i1", map: { x: 1, y: 2 } });
  await guestItem({ page: "our-page" }, "i1", "together");
  await guestItem({ account: { rpc } as never }, "i1", "together");
  expect(rpc.mock.calls).toEqual([
    ["guest_together_item", { token: "tok", item_id: "i1" }],
    ["public_together_item", { page_selector: "our-page", item_id: "i1" }],
    ["account_together_item", { item_id: "i1" }],
  ]);
  rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  await expect(guestItem("tok", "i1", "together")).rejects.toThrow(/^guest_together_item failed$/);
});

// T3.1pc (Q155): a visitor at /p/<name> reads a Published page by its name through the public_* functions, with the
// same arguments as the guest_* ones; no token is involved.
test("a Published page's name reads through the public_* functions", async () => {
  vi.resetModules();
  const rpc = vi.fn(async (name: string) => ({ data: name === "public_open" ? { sections: ["home"] } : name === "public_media" ? [] : [{ id: "i1" }], error: null }));
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  vi.doMock("./storage-admin", () => ({ signObjects: vi.fn() }));
  const { guestOpen, guestList, guestWishes, guestItem, guestMedia } = await import("./guest");
  const page = { page: "our-page" };
  expect(await guestOpen(page)).toEqual({ sections: ["home"] });
  await guestList(page, "memories", { sort: 1, id: "i0" });
  await guestWishes(page, null);
  expect(await guestItem(page, "i1")).toEqual({ id: "i1" });
  expect(await guestMedia(page, ["m1"], "thumb")).toEqual({});
  expect(rpc.mock.calls).toEqual([
    ["public_open", { page_selector: "our-page" }],
    ["public_list", { page_selector: "our-page", section: "memories", after_sort: 1, after_id: "i0" }],
    ["public_guestbook_list", { page_selector: "our-page", after_created_at: null, after_id: null }],
    ["public_item", { page_selector: "our-page", item_id: "i1" }],
    ["public_media", { page_selector: "our-page", ids: ["m1"], variant: "thumb" }],
  ]);
});

test("requireVisitor: a Published page by its exact name, else the ordinary not-found without asking the database", async () => {
  vi.resetModules();
  const rpc = vi.fn(async (_: string, args: { page_selector: string }) => ({ data: args.page_selector === "our-page" ? { sections: ["home"] } : null, error: null }));
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { requireVisitor } = await import("./guest");
  expect(await requireVisitor("our-page")).toEqual({ sections: ["home"] });
  await expect(requireVisitor("not-published")).rejects.toThrow();
  for (const name of ["Our-Page", "a b", "x", "-our-page"]) await expect(requireVisitor(name)).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(2);
});

// Owner decision 2026-11-27: a name typed with capitals or spaces (/p/Our-Page) goes to its normalized address, whether
// or not a page has it, so the redirect says nothing about the name; anything that does not normalize to a valid name
// is the not-found.
test("requireVisitor sends a name that normalizes to a valid one to its normalized address, keeping the rest", async () => {
  vi.resetModules();
  const rpc = vi.fn(async () => ({ data: null, error: null }));
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
  const { requireVisitor } = await import("./guest");
  const where = async (name: string, rest?: string) => {
    try {
      await requireVisitor(name, rest);
    } catch (e) {
      return String((e as { digest?: string }).digest ?? e);
    }
  };
  expect(await where("Our-Page", "/memories")).toMatch(/NEXT_REDIRECT;\w+;\/p\/our-page\/memories;308/);
  expect(await where("%20OUR-PAGE%20")).toMatch(/NEXT_REDIRECT;\w+;\/p\/our-page;308/);
  expect(await where("Our Page")).toMatch(/404/);
  expect(rpc).not.toHaveBeenCalled();
});

// T3.6b (token flow §5.1, §10.1): a signed-in Member reads through the account_* functions with its own session, the
// same arguments as the guest_* ones minus the token. A valid token wins for reading; with no token, or one that no
// longer opens the page, a validated Member session is the reader. Without a session cookie Auth is never asked.
const memberClient = (member: boolean, rpc = vi.fn()) => ({
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u", app_metadata: member ? { member: true } : {} } }, error: null }) },
  rpc,
});

test("a Member reads through the account_* functions with its own session", async () => {
  vi.resetModules();
  vi.doMock("./storage-admin", () => ({ signObjects: vi.fn() }));
  const { guestOpen, guestList, guestWishes, guestItem, guestMedia } = await import("./guest");
  const rpc = vi.fn(async (name: string) => ({ data: name === "account_open" ? { sections: ["home"] } : name === "account_media" ? [] : [{ id: "i1" }], error: null }));
  const account = { account: memberClient(true, rpc) as never };
  expect(await guestOpen(account)).toEqual({ sections: ["home"] });
  await guestList(account, "memories", null);
  await guestWishes(account, null);
  await guestItem(account, "i1");
  await guestMedia(account, ["m1"], "thumb");
  expect(rpc.mock.calls).toEqual([
    ["account_open", {}],
    ["account_list", { section: "memories", after_sort: null, after_id: null }],
    ["account_guestbook_list", { after_created_at: null, after_id: null }],
    ["account_item", { item_id: "i1" }],
    ["account_media", { ids: ["m1"], variant: "thumb" }],
  ]);
});

const guestCall = (cookie: string, body: object = {}) =>
  new NextRequest("http://localhost:3000/api/guest/list", {
    method: "POST",
    headers: { origin: "http://localhost:3000", "x-vegenus-guest": "1", cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("guestRequest: a Member session reads when no token opens the page; a valid token wins; no session cookie asks nobody", async () => {
  vi.resetModules();
  const anonRpc = vi.fn(async (_: string, args: { token: string }) => ({ data: args.token === "A".repeat(43) ? { sections: [] } : null, error: null }));
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: anonRpc }) }));
  const member = memberClient(true);
  const requestAuth = vi.fn(async () => member);
  vi.doMock("./auth", async (original) => ({ ...(await original<typeof import("./auth")>()), requestAuth }));
  const { guestRequest } = await import("./guest");
  const SB = "sb-x-auth-token=v";
  expect((await guestRequest(guestCall(SB)))!.cred).toEqual({ account: member });
  expect((await guestRequest(guestCall(`${SB}; vegenus_g=${"A".repeat(43)}`)))!.cred).toBe("A".repeat(43));
  expect((await guestRequest(guestCall(`${SB}; vegenus_g=${"B".repeat(43)}`)))!.cred).toEqual({ account: member });
  requestAuth.mockClear();
  expect((await guestRequest(guestCall(`vegenus_g=${"B".repeat(43)}`)))!.cred).toBe("B".repeat(43));
  expect((await guestRequest(guestCall("")))!.cred).toBeNull();
  expect(requestAuth).not.toHaveBeenCalled();
  // A visitor naming a Published page reads it as a visitor, whoever is signed in.
  expect((await guestRequest(guestCall(SB, { page: "our-page" })))!.cred).toEqual({ page: "our-page" });
  // An owner session is not a Member.
  requestAuth.mockResolvedValue(memberClient(false));
  expect((await guestRequest(guestCall(SB)))!.cred).toBeNull();
});

test("requireGuest: the summary names the signed-in Member on its own page, and a Member alone opens the page", async () => {
  vi.resetModules();
  let jar: { name: string; value: string }[] = [];
  vi.doMock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => jar.find((c) => c.name === n), getAll: () => jar }) }));
  const redirect = vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  });
  vi.doMock("next/navigation", () => ({ redirect, notFound: vi.fn(), permanentRedirect: vi.fn() }));
  vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: vi.fn(async () => ({ data: { sections: ["home"] }, error: null })) }) }));
  const rpc = vi.fn(async () => ({ data: { sections: ["home"], account: { display_name: "[GUEST]" } }, error: null }));
  let member: ReturnType<typeof memberClient> = memberClient(true, rpc);
  const supabaseAuth = vi.fn(() => member);
  vi.doMock("./auth", async (original) => ({ ...(await original<typeof import("./auth")>()), supabaseAuth }));
  const { requireGuest } = await import("./guest");

  jar = [{ name: "vegenus_g", value: "A".repeat(43) }];
  expect(await requireGuest()).toEqual({ sections: ["home"], account: null });
  expect(supabaseAuth).not.toHaveBeenCalled();
  jar.push({ name: "sb-x-auth-token", value: "v" });
  expect(await requireGuest()).toEqual({ sections: ["home"], account: { display_name: "[GUEST]" } });
  jar = [{ name: "sb-x-auth-token", value: "v" }];
  expect(await requireGuest()).toEqual({ sections: ["home"], account: { display_name: "[GUEST]" } });
  // A token for another page wins and names no Member: the Member's own summary differs.
  rpc.mockResolvedValueOnce({ data: { sections: ["memories"], account: { display_name: "[GUEST]" } }, error: null });
  jar = [{ name: "vegenus_g", value: "A".repeat(43) }, { name: "sb-x-auth-token", value: "v" }];
  expect(await requireGuest()).toEqual({ sections: ["home"], account: null });
  member = memberClient(false, rpc); // an owner's session alone opens nothing
  jar = [{ name: "sb-x-auth-token", value: "v" }];
  await expect(requireGuest()).rejects.toThrow("NEXT_REDIRECT");
  expect(redirect).toHaveBeenCalledWith("/g");
});
