import { beforeEach, expect, test, vi } from "vitest";

// T3.6a (data model §3.8): the daily job deletes a removed Member's Auth user by its exact id through the Auth admin
// API, never by address. "User not found" means it is already gone; any other failure answers its error code (never its
// message, which could carry an address) for the outbox row. The database then confirms the user is absent.
const deleteUser = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: { deleteUser } } }) }));
const { deleteAuthUser } = await import("./storage-admin");
const ID = "00000000-0000-0000-0000-0000000000d1";

beforeEach(() => deleteUser.mockReset());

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
