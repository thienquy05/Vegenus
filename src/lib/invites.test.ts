import { createHmac } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

// T3.6a (token flow §10.3, E38): an invite code is 10 Crockford base32 characters (no I, L, O, U) from a CSPRNG, about
// 50 bits, shown as XXXXX-XXXXX and accepted in any case, with or without the dash or spaces. Only a keyed hash in its
// own domain ("invite:") ever reaches the database.
const crypto = vi.hoisted(() => ({ randomInt: vi.fn() }));
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  crypto.randomInt.mockImplementation((n: number) => real.randomInt(n));
  return { ...real, randomInt: crypto.randomInt };
});
process.env.VEGENUS_HMAC_SECRET = "test-secret";
const { INVITE_ALPHABET, inviteCodeHash, newInviteCode, normaliseInviteCode } = await import("./invites");

beforeEach(() => {
  crypto.randomInt.mockClear();
});

test("the alphabet is Crockford base32: 32 symbols, digits and capitals without I, L, O, U", () => {
  expect(INVITE_ALPHABET).toBe("0123456789ABCDEFGHJKMNPQRSTVWXYZ");
  expect(new Set(INVITE_ALPHABET).size).toBe(32);
});

test("a code is two groups of 5 symbols, each drawn with randomInt(32), so every symbol is equally likely", () => {
  const code = newInviteCode();
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
  expect(crypto.randomInt.mock.calls).toEqual(Array(10).fill([32]));
});

test("symbols follow the draws exactly, so no symbol is favoured", () => {
  let i = 0;
  crypto.randomInt.mockImplementation(() => i++ % 32);
  expect(newInviteCode()).toBe("01234-56789");
  expect(newInviteCode()).toBe("ABCDE-FGHJK");
  expect(newInviteCode()).toBe("MNPQR-STVWX");
  expect(newInviteCode()).toBe("YZ012-34567");
});

test("over many codes every symbol appears, none far from its share", async () => {
  const real = await vi.importActual<typeof import("node:crypto")>("node:crypto");
  crypto.randomInt.mockImplementation((n: number) => real.randomInt(n));
  const counts = new Map<string, number>();
  for (let n = 0; n < 3200; n++) for (const c of newInviteCode().replace("-", "")) counts.set(c, (counts.get(c) ?? 0) + 1);
  expect([...counts.keys()].sort().join("")).toBe(INVITE_ALPHABET);
  // 32000 draws, 1000 expected per symbol; 800-1200 is over 6 standard deviations either way.
  for (const n of counts.values()) {
    expect(n).toBeGreaterThan(800);
    expect(n).toBeLessThan(1200);
  }
});

test.each([
  ["ABCDE-FGHJK", "ABCDEFGHJK"],
  ["abcde-fghjk", "ABCDEFGHJK"],
  ["ABCDEFGHJK", "ABCDEFGHJK"],
  [" abcde fghjk ", "ABCDEFGHJK"],
  ["ab-cde-fg-hjk", "ABCDEFGHJK"],
])("normalise(%j) is %s", (input, expected) => {
  expect(normaliseInviteCode(input)).toBe(expected);
});

test.each(["", "ABCDE-FGHJ", "ABCDE-FGHJKM", "ABCDE-FGHJI", "LBCDE-FGHJK", "OBCDE-FGHJK", "UBCDE-FGHJK", "ABCDE_FGHJK", "ÄBCDE-FGHJK"])(
  "normalise(%j) is not a code",
  (input) => expect(normaliseInviteCode(input)).toBeNull(),
);

test("the hash is HMAC-SHA-256 of 'invite:' and the normalised code, in hex, the same however it is typed", () => {
  const expected = createHmac("sha256", "test-secret").update("invite:ABCDEFGHJK").digest("hex");
  expect(inviteCodeHash("ABCDE-FGHJK")).toBe(expected);
  expect(inviteCodeHash("abcde fghjk")).toBe(expected);
  // Its own domain: never equal to the email recipient hash of the same text (src/lib/server-db.ts).
  expect(inviteCodeHash("ABCDE-FGHJK")).not.toBe(createHmac("sha256", "test-secret").update("recipient:abcdefghjk").digest("hex"));
  expect(inviteCodeHash("ABCDE-FGHJK")).not.toContain("ABCDE");
});

test("a value that is not a code is never hashed", () => {
  expect(() => inviteCodeHash("not a code")).toThrow();
});
