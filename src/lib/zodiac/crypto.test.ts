import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open, seal } from "./crypto";

// T3.9a: birth data sealed with AES-256-GCM in our server (design 3 §3.10 "Encryption"; token flow §11; PRD E40).
const KEY1 = Buffer.alloc(32, 1).toString("base64");
const KEY2 = Buffer.alloc(32, 2).toString("base64");
const PAGE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const birth = { date: "1990-07-15", time: "08:00", place: 1581130 };

beforeEach(() => vi.stubEnv("VEGENUS_BIRTH_KEYS", `k1:${KEY1}`));
afterEach(() => vi.unstubAllEnvs());

test("round trip; a fresh nonce each time; the ciphertext holds no plain value", () => {
  const a = seal(birth, PAGE, 1)!;
  const b = seal(birth, PAGE, 1)!;
  expect(a.keyId).toBe("k1");
  expect(Buffer.compare(a.data, b.data)).not.toBe(0);
  expect(a.data.toString("latin1")).not.toContain("1990");
  expect(open(a.data, a.keyId, PAGE, 1)).toEqual(birth);
});

test("bound to its page and slot: moved to another row, it does not open", () => {
  const s = seal(birth, PAGE, 1)!;
  expect(open(s.data, s.keyId, OTHER, 1)).toBeNull();
  expect(open(s.data, s.keyId, PAGE, 2)).toBeNull();
});

test("tampered or truncated data does not open", () => {
  const s = seal(birth, PAGE, 1)!;
  const bad = Buffer.from(s.data);
  bad[bad.length - 1] ^= 1;
  expect(open(bad, s.keyId, PAGE, 1)).toBeNull();
  expect(open(s.data.subarray(0, 20), s.keyId, PAGE, 1)).toBeNull();
});

test("rotation: the first key seals; an older key listed after it still opens what it sealed", () => {
  const old = seal(birth, PAGE, 1)!;
  vi.stubEnv("VEGENUS_BIRTH_KEYS", `k2:${KEY2},k1:${KEY1}`);
  expect(seal(birth, PAGE, 1)!.keyId).toBe("k2");
  expect(open(old.data, "k1", PAGE, 1)).toEqual(birth);
  vi.stubEnv("VEGENUS_BIRTH_KEYS", `k2:${KEY2}`);
  expect(open(old.data, "k1", PAGE, 1)).toBeNull();
});

test("a missing or malformed key never fails open: nothing is sealed and nothing opens", () => {
  const s = seal(birth, PAGE, 1)!;
  // A repeated id would open old records with the wrong key: refused as a configuration error.
  for (const keys of ["", "k1", `k1:${Buffer.alloc(16).toString("base64")}`, `:${KEY1}`, `k1:${KEY2},k1:${KEY1}`]) {
    vi.stubEnv("VEGENUS_BIRTH_KEYS", keys);
    expect(seal(birth, PAGE, 1)).toBeNull();
    expect(open(s.data, s.keyId, PAGE, 1)).toBeNull();
  }
});
