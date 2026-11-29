import { beforeEach, expect, test, vi } from "vitest";

// T3.6a (data model §3.8): the daily job deletes a removed Member's Auth user by its exact id through the Auth admin
// API, never by address. "User not found" means it is already gone; any other failure answers its error code (never its
// message, which could carry an address) for the outbox row. The database then confirms the user is absent.
const deleteUser = vi.fn();
const createUser = vi.fn();
const getUserById = vi.fn();
const updateUserById = vi.fn();
const generateLink = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: { deleteUser, createUser, getUserById, updateUserById, generateLink } } }) }));
const { authUserExists, createMember, deleteAuthUser, recoveryToken, setMemberPassword } = await import("./storage-admin");
const ID = "00000000-0000-0000-0000-0000000000d1";

beforeEach(() => {
  for (const f of [deleteUser, createUser, getUserById, updateUserById, generateLink]) f.mockReset();
});

test("a deleted user answers null, by its id, as a hard delete", async () => {
  deleteUser.mockResolvedValue({ data: { user: {} }, error: null });
  expect(await deleteAuthUser(ID)).toBeNull();
  expect(deleteUser).toHaveBeenCalledExactlyOnceWith(ID);
});

test("a user Auth does not have is already gone", async () => {
  deleteUser.mockResolvedValue({ data: { user: null }, error: { code: "user_not_found", status: 404, message: "User not found" } });
  expect(await deleteAuthUser(ID)).toBeNull();
});

test("any other failure answers its code, or its status when it has none, never the message", async () => {
  deleteUser.mockResolvedValue({ data: { user: null }, error: { code: "unexpected_failure", status: 500, message: "x@example.test" } });
  expect(await deleteAuthUser(ID)).toBe("unexpected_failure");
  deleteUser.mockResolvedValue({ data: { user: null }, error: { status: 502, message: "Bad gateway" } });
  expect(await deleteAuthUser(ID)).toBe("http_502");
  deleteUser.mockResolvedValue({ data: { user: null }, error: { message: "fetch failed" } });
  expect(await deleteAuthUser(ID)).toBe("http_0");
});

// T3.6b phase b (token flow §10.3; checked against local Auth 2026-11-28): the user is created with the id phase a
// stored, its email confirmed, the chosen password and the Member mark in app metadata (which only the server can set,
// so requireOwner and the owner login can tell a Member). Failures answer the Auth code only.
test("createMember: the stored id, confirmed, the password and the Member mark; a refusal answers its code", async () => {
  createUser.mockResolvedValue({ data: { user: { id: ID } }, error: null });
  expect(await createMember(ID, "member1@example.test", "placeholder-pass-1")).toBeNull();
  expect(createUser).toHaveBeenCalledExactlyOnceWith({ id: ID, email: "member1@example.test", email_confirm: true, password: "placeholder-pass-1", app_metadata: { member: true } });
  createUser.mockResolvedValue({ data: { user: null }, error: { code: "email_exists", status: 422, message: "member1@example.test" } });
  expect(await createMember(ID, "member1@example.test", "placeholder-pass-1")).toBe("email_exists");
  createUser.mockResolvedValue({ data: { user: null }, error: { code: "weak_password", status: 422, message: "x" } });
  expect(await createMember(ID, "member1@example.test", "placeholder-pass-1")).toBe("weak_password");
});

test("authUserExists and setMemberPassword work by the exact id; an outage throws", async () => {
  getUserById.mockResolvedValue({ data: { user: { id: ID, app_metadata: { member: true } } }, error: null });
  expect(await authUserExists(ID)).toBe(true);
  // Backstop (review fix 8): a user without the Member mark is never reused, so its password is never set.
  getUserById.mockResolvedValue({ data: { user: { id: ID, app_metadata: {} } }, error: null });
  expect(await authUserExists(ID)).toBe(false);
  getUserById.mockResolvedValue({ data: { user: null }, error: { code: "user_not_found", status: 404 } });
  expect(await authUserExists(ID)).toBe(false);
  getUserById.mockResolvedValue({ data: { user: null }, error: { status: 502 } });
  await expect(authUserExists(ID)).rejects.toThrow(/^auth unavailable$/);
  updateUserById.mockResolvedValue({ data: {}, error: null });
  expect(await setMemberPassword(ID, "placeholder-pass-1")).toBeNull();
  expect(updateUserById).toHaveBeenCalledWith(ID, { password: "placeholder-pass-1" });
});

test("recoveryToken: Auth's hashed token for the address, or null", async () => {
  generateLink.mockResolvedValue({ data: { properties: { hashed_token: "a".repeat(56) } }, error: null });
  expect(await recoveryToken("member1@example.test")).toBe("a".repeat(56));
  expect(generateLink).toHaveBeenCalledWith({ type: "recovery", email: "member1@example.test" });
  generateLink.mockResolvedValue({ data: { properties: null }, error: { code: "user_not_found" } });
  expect(await recoveryToken("member1@example.test")).toBeNull();
});
