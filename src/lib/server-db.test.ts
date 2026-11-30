import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

// Captures the keys passed to the limiter functions instead of reaching a database.
const calls = vi.hoisted(() => [] as unknown[][]);
vi.mock("postgres", () => ({
  default: () => (_strings: TemplateStringsArray, ...values: unknown[]) => (calls.push(values), [{ ok: true }]),
}));
process.env.VEGENUS_HMAC_SECRET = "test-secret";
const { authDeletionDone, claimEmail, dueAuthDeletions, joinCode, joinRegister, loginAllowed, postWish, suppressAddress } = await import("./server-db");
const { inviteCodeHash } = await import("./invites");

const from = (ip: string) => new Request("http://localhost/api/owner/login", { headers: { "x-forwarded-for": ip } });
const addressKey = async (ip: string, email: string) => {
  await loginAllowed(from(ip), email);
  return calls.at(-1)![1] as Buffer;
};

// Codex Phase 1 security review: failed attempts from one client must not spend another client's address budget.
test("the address budget is kept per client IP", async () => {
  const owner = await addressKey("192.0.2.1", "owner@vegenus.example");
  expect(await addressKey("192.0.2.2", "owner@vegenus.example")).not.toEqual(owner);
  expect(await addressKey("192.0.2.1", "owner@vegenus.example")).toEqual(owner);
});

// Q163 (Phase 3 security gate): an IPv6 client is keyed by its /64, the block one home or phone network holds, so a
// caller cannot get a fresh IP budget from every address of its own network; an IPv4 address stays whole.
test("an IPv6 client is keyed by its /64, an IPv4 client by its whole address", async () => {
  const ipKey = async (ip: string) => {
    await loginAllowed(from(ip), "owner@vegenus.example");
    return calls.at(-1)![0] as Buffer;
  };
  const net = await ipKey("2001:db8:0:1::5");
  expect(await ipKey("2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd")).toEqual(net);
  expect(await ipKey("2001:DB8:0:1:ffff::1, 198.51.100.7")).toEqual(net);
  expect(await ipKey("2001:db8:0:2::5")).not.toEqual(net);
  expect(await ipKey("2001:db8:0:1::")).toEqual(net); // ending in "::" (Codex, Phase 3 gate)
  expect(await ipKey("2001:db8::")).toEqual(await ipKey("2001:db8:0:0:ffff::1"));
  expect(await ipKey("2001::db8:0:1:2:3:4")).toEqual(await ipKey("2001:0:db8:0:5:6:7:8")); // "::" early: the gap is one group
  expect(await ipKey("2001::db8:1:1:2:3:4")).not.toEqual(await ipKey("2001:0:db8:0:5:6:7:8"));
  expect(await ipKey("::ffff:192.0.2.1")).toEqual(await ipKey("192.0.2.1")); // an IPv4 client written the IPv6 way stays whole
  expect(await ipKey("::ffff:192.0.2.1")).not.toEqual(await ipKey("::ffff:192.0.2.200"));
  expect(await ipKey("fe80::1:2:3:4%a:b:c:d:e:f:g:h")).toEqual(await ipKey("fe80::9")); // a zone id is not part of the network
  expect(await ipKey("::ffff:192.0.2.1%eth0")).not.toEqual(await ipKey("::ffff:192.0.2.200%eth0"));
  expect(await ipKey("::192.0.2.1")).toEqual(await ipKey("192.0.2.1")); // the old IPv4-compatible form, too
  expect(await ipKey("192.0.2.1")).not.toEqual(await ipKey("192.0.2.2"));
  expect(await ipKey("not-an-address")).not.toEqual(await ipKey("not-an-address-2"));
});

// Design 3 §3.9: the vegenus_server connection is used only by the server routes listed here.
// T3.10: the email job (the daily step and the test send) and the bounce webhook.
// T3.6b: the sign-up, sign-in and reset routes and the Member mail. T3.7: subscribe, confirm and unsubscribe.
const ALLOWED = ["src/app/api/account/login/route.ts", "src/app/api/account/reset/confirm/route.ts", "src/app/api/account/reset/route.ts", "src/app/api/cron/storage/route.ts", "src/app/api/email/webhook/route.ts", "src/app/api/guest/session/route.ts", "src/app/api/guest/wish/route.ts", "src/app/api/health/route.ts", "src/app/api/join/code/route.ts", "src/app/api/join/register/route.ts", "src/app/api/join/verify/open/route.ts", "src/app/api/join/verify/route.ts", "src/app/api/owner/login/route.ts", "src/app/api/subscribe/confirm/route.ts", "src/app/api/subscribe/route.ts", "src/app/api/unsubscribe/route.ts", "src/lib/email-job.ts", "src/lib/member-mail.ts"];

test("only the listed routes import server-db", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .map((f) => join("src", f))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && f !== join("src", "lib", "server-db.ts"));
  const importers = files.filter((f) => /from\s+["'][^"']*server-db["']|import\s+["'][^"']*server-db["']/.test(readFileSync(f, "utf8")));
  expect(importers.sort()).toEqual(ALLOWED);
});

// T3.2a (design 3 §3.9): a wish reaches the database with HMAC keys only, never the raw device id or IP; the device key
// follows the cookie, the IP key the client address.
test("a wish carries keyed device and IP values, not the raw ones", async () => {
  const wish = { submission_id: "00000000-0000-0000-0000-000000000101", display_name: "[GUEST]", body: "[WISH_TEXT]", lang: "en" as const, consent: 1 };
  const keys = async (device: string, ip: string) => {
    await postWish({ page: "our-page" }, wish, device, from(ip));
    const values = calls.at(-1)!;
    expect(values).toContain("our-page");
    expect(values.at(-1)).toBe(1); // T3.2c: the notice version the guest consented to
    expect(values.join("|")).not.toContain(device);
    expect(values.join("|")).not.toContain(ip);
    return values.filter((v) => Buffer.isBuffer(v)) as Buffer[];
  };
  const [d1, i1] = await keys("D".repeat(43), "192.0.2.1");
  const [d2, i2] = await keys("E".repeat(43), "192.0.2.1");
  const [d3, i3] = await keys("D".repeat(43), "192.0.2.9");
  expect(d1).toHaveLength(32);
  expect(d2).not.toEqual(d1);
  expect(i2).toEqual(i1);
  expect(d3).toEqual(d1);
  expect(i3).not.toEqual(i1);
});

// T3.10 (E39, data model §3.7): an address reaches the database only as a keyed hash, the same for a send and a bounce
// report however the provider spells it.
test("a mail claim and a suppression carry the same keyed hash of the address, never the address", async () => {
  await claimEmail("test:00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-00000000000a", "test", "owner@example.test");
  const claim = calls.at(-1)!;
  expect(claim.slice(0, 3)).toEqual(["test:00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-00000000000a", "test"]);
  expect(claim.join("|")).not.toContain("owner@example.test");
  await suppressAddress(" Owner@Example.TEST ", "bounce");
  const suppression = calls.at(-1)!;
  expect(suppression.join("|").toLowerCase()).not.toContain("owner@example.test");
  expect(suppression).toContain("bounce");
  const hash = (values: unknown[]) => values.find((v) => Buffer.isBuffer(v)) as Buffer;
  expect(hash(claim)).toHaveLength(32);
  expect(hash(suppression)).toEqual(hash(claim));
  await claimEmail("test:00000000-0000-0000-0000-000000000002", "00000000-0000-0000-0000-00000000000a", "test", "other@example.test");
  expect(hash(calls.at(-1)!)).not.toEqual(hash(claim));
});

// T3.6a (data model §3.8): the Auth cleanup names outbox rows by id and passes only an error code.
test("the Auth cleanup passes the batch size, the row id and the error code", async () => {
  await dueAuthDeletions(20);
  expect(calls.at(-1)).toEqual([20]);
  await authDeletionDone("00000000-0000-0000-0000-0000000000a1", "unexpected_failure");
  expect(calls.at(-1)).toEqual(["00000000-0000-0000-0000-0000000000a1", "unexpected_failure"]);
  await authDeletionDone("00000000-0000-0000-0000-0000000000a1", null);
  expect(calls.at(-1)).toEqual(["00000000-0000-0000-0000-0000000000a1", null]);
});

// T3.6b (token flow §10.3, design 3 §3.8): the code check and registration reach the database with keyed hashes only:
// the code as inviteCodeHash (T3.6a), the address as the recipient hash a mail claim uses, IP and device as HMACs.
test("the code check sends the code's keyed hash and keyed IP and device values, never the raw ones", async () => {
  await joinCode(from("192.0.2.1"), "abcde-fghjk", "D".repeat(43));
  const values = calls.at(-1)! as Buffer[];
  expect(values[0].toString("hex")).toBe(inviteCodeHash("ABCDEFGHJK"));
  expect(values.every((v) => Buffer.isBuffer(v) && v.length === 32)).toBe(true);
  expect(values.join("|")).not.toMatch(/192\.0\.2\.1|DDDD/);
  await joinCode(from("192.0.2.1"), "not a code", "D".repeat(43));
  expect((calls.at(-1)![0] as Buffer).length).toBe(32); // a junk code is still charged as a wrong try
});

test("registration sends the address once (for the mail) and its recipient hash, and keyed code and IP values", async () => {
  const secretHash = Buffer.alloc(32, 7);
  await joinRegister(from("192.0.2.1"), "ABCDE-FGHJK", "member1@example.test", "[GUEST]", "en", secretHash);
  const values = calls.at(-1)!;
  expect((values[0] as Buffer).toString("hex")).toBe(inviteCodeHash("ABCDEFGHJK"));
  expect(values.slice(2, 5)).toEqual(["member1@example.test", "[GUEST]", "en"]);
  expect(values[5]).toBe(secretHash);
  expect(values.join("|")).not.toContain("192.0.2.1");
  await claimEmail("test:00000000-0000-0000-0000-000000000003", "00000000-0000-0000-0000-00000000000a", "test", "member1@example.test");
  expect(values[1]).toEqual(calls.at(-1)!.find((v) => Buffer.isBuffer(v)));
});
