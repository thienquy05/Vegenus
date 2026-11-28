import { createHmac } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

// T3.10 (E39, token flow §10.5): the provider's event webhook, a machine route. It is signed the Svix way: HMAC-SHA256
// over "<svix-id>.<svix-timestamp>.<raw body>" with the base64 secret after "whsec_", sent as space-separated "v1,<sig>"
// entries; a timestamp more than 5 minutes off is refused. A permanent bounce or a complaint suppresses each recipient
// (only its keyed hash reaches the database); anything else is acknowledged and ignored.
const db = vi.hoisted(() => ({ suppressAddress: vi.fn() }));
vi.mock("@/lib/server-db", () => db);
const { POST } = await import("./route");

const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const SECRET = `whsec_${KEY.toString("base64")}`;
const now = () => Math.floor(Date.now() / 1000);
const sign = (id: string, ts: number, body: string, key = KEY) => createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
const send = (event: unknown, opts: { ts?: number; sig?: string; headers?: Record<string, string> } = {}) => {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  const ts = opts.ts ?? now();
  return POST(
    new Request("http://localhost:3000/api/email/webhook", {
      method: "POST",
      headers: opts.headers ?? { "svix-id": "msg_1", "svix-timestamp": String(ts), "svix-signature": opts.sig ?? `v1,${sign("msg_1", ts, body)}` },
      body,
    }),
  );
};
const bounce = (type: string, to: unknown = [" Owner@Example.TEST "]) => ({ type: "email.bounced", data: { to, bounce: { type } } });

beforeEach(() => {
  process.env.RESEND_WEBHOOK_SECRET = SECRET;
  db.suppressAddress.mockReset().mockResolvedValue(undefined);
});

// The address is trimmed and lowercased where it is hashed (server-db), the same for a send and a bounce.
test("a permanent bounce suppresses each recipient", async () => {
  const res = await send(bounce("Permanent", [" Owner@Example.TEST ", "second@example.test"]));
  expect(res.status).toBe(200);
  expect(db.suppressAddress.mock.calls).toEqual([[" Owner@Example.TEST ", "bounce"], ["second@example.test", "bounce"]]);
});

test("a complaint suppresses the recipient", async () => {
  expect((await send({ type: "email.complained", data: { to: ["owner@example.test"] } })).status).toBe(200);
  expect(db.suppressAddress).toHaveBeenCalledWith("owner@example.test", "complaint");
});

test("a temporary bounce and other events are acknowledged and ignored", async () => {
  for (const event of [bounce("Transient"), { type: "email.delivered", data: { to: ["owner@example.test"] } }, { type: "email.sent", data: {} }]) {
    expect((await send(event)).status).toBe(200);
  }
  expect(db.suppressAddress).not.toHaveBeenCalled();
});

test("any of several signatures may match", async () => {
  const body = JSON.stringify(bounce("Permanent"));
  const ts = now();
  expect((await send(body, { ts, sig: `v1,${Buffer.alloc(32).toString("base64")} v1,${sign("msg_1", ts, body)}` })).status).toBe(200);
});

test("no secret, missing headers, a wrong signature, another key, a changed body or an old timestamp: refused, nothing written", async () => {
  const body = JSON.stringify(bounce("Permanent"));
  const ts = now();
  expect((await send(body, { headers: {} })).status).toBe(403);
  expect((await send(body, { sig: "v1,AAAA" })).status).toBe(403);
  expect((await send(body, { sig: `v2,${sign("msg_1", ts, body)}` })).status).toBe(403);
  expect((await send(body, { ts, sig: `v1,${sign("msg_1", ts, body, Buffer.from("another key of thirty-two bytes!"))}` })).status).toBe(403);
  expect((await send(body.replace("Permanent", "Permanent "), { ts, sig: `v1,${sign("msg_1", ts, body)}` })).status).toBe(403);
  expect((await send(body, { ts: now() - 301 })).status).toBe(403);
  expect((await send(body, { ts: now() + 301 })).status).toBe(403);
  for (const secret of [undefined, "", "not-whsec"]) {
    if (secret === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = secret;
    expect((await send(body)).status, String(secret)).toBe(403);
  }
  expect(db.suppressAddress).not.toHaveBeenCalled();
});

test("a signed but malformed event is a 400; a database failure is a 503 so the provider retries", async () => {
  for (const event of ["not json", bounce("Permanent", "owner@example.test"), bounce("Permanent", [42]), bounce("Permanent", [])]) {
    expect((await send(event)).status, JSON.stringify(event)).toBe(400);
  }
  expect((await send("x".repeat(70_000))).status).toBe(400);
  // Measured in bytes: 30,000 three-byte characters are 90 KB.
  expect((await send({ ...bounce("Permanent"), pad: "\u1ea1".repeat(30_000) })).status).toBe(400);
  expect(db.suppressAddress).not.toHaveBeenCalled();
  db.suppressAddress.mockRejectedValueOnce(new Error("database down"));
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await send(bounce("Permanent"))).status).toBe(503);
  expect(JSON.stringify(error.mock.calls)).not.toContain("owner@example.test");
  error.mockRestore();
});

test("a declared size over the limit is refused before the body is read", async () => {
  const body = JSON.stringify(bounce("Permanent"));
  const ts = now();
  const request = new Request("http://localhost:3000/api/email/webhook", {
    method: "POST",
    headers: { "svix-id": "msg_1", "svix-timestamp": String(ts), "svix-signature": `v1,${sign("msg_1", ts, body)}`, "content-length": "70000" },
    body,
  });
  const read = vi.spyOn(request, "text");
  expect((await POST(request)).status).toBe(400);
  expect(read).not.toHaveBeenCalled();
  expect(db.suppressAddress).not.toHaveBeenCalled();
});
