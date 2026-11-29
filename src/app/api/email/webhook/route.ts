import { createHmac, timingSafeEqual } from "node:crypto";
import { suppressAddress } from "@/lib/server-db";

// The mail provider's event webhook (T3.10; E39, token flow §10.5), a machine route: a permanent bounce or a complaint
// suppresses each recipient (only its keyed hash is stored); other events are acknowledged and ignored. Resend signs
// with Svix. These steps follow Svix's documented manual verification (no SDK) and are unverified against a live
// Resend request: HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw body>" keyed with the base64 secret after "whsec_",
// sent base64 as space-separated "v1,<signature>" entries, any of which may match; a timestamp more than 5 minutes
// off is refused (replay). Unsigned or wrongly signed calls get 403, as the cron's do without its secret (the route
// crawler, e2e/routes.spec.ts, expects that of every handler without credentials).
const TOLERANCE_S = 5 * 60;
// The data model's request cap (design 3 §1 rule 7); provider events are far smaller.
const MAX_BODY = 64 * 1024;

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

function signed(secret: string, id: string, timestamp: string, body: string, header: string) {
  const expected = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64")).update(`${id}.${timestamp}.${body}`).digest();
  return header.split(" ").some((entry) => {
    const [version, signature] = entry.split(",");
    const given = Buffer.from(signature ?? "", "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const header = request.headers.get("svix-signature");
  if (!secret?.startsWith("whsec_") || !id || !timestamp || !header || !/^\d{1,12}$/.test(timestamp)) return reply(403);
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_S) return reply(403);
  // shortcut: a chunked body without content-length is read whole before the byte check, bounded by the platform's 4.5 MB request limit; stream with a cap if that limit ever goes.
  if (Number(request.headers.get("content-length")) > MAX_BODY) return reply(400);
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY) return reply(400);
  if (!signed(secret, id, timestamp, body, header)) return reply(403);

  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return reply(400);
  }
  const reason =
    event?.type === "email.bounced" && event.data?.bounce?.type === "Permanent" ? "bounce" : event?.type === "email.complained" ? "complaint" : null;
  if (!reason) return reply(200);
  const to = event.data?.to;
  if (!Array.isArray(to) || !to.length || !to.every((a) => typeof a === "string" && a.length <= 320)) return reply(400);
  try {
    for (const address of to) await suppressAddress(address, reason);
  } catch (error) {
    // Never the address: only what kind of failure it was. A 503 makes the provider send the event again.
    console.error("email suppression failed", (error as { code?: string })?.code ?? (error as Error)?.name);
    return reply(503);
  }
  return reply(200);
}
