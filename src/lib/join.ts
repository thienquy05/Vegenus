// Shared checks of the Member sign-up and sign-in routes (T3.6b).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// A plain address check; the mail itself proves the address. 254: the longest address SMTP carries.
export const normaliseEmail = (value: unknown) => {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

// Auth's own minimum (supabase/config.toml minimum_password_length); Auth may still refuse with weak_password.
export const longEnough = (value: unknown): value is string => typeof value === "string" && [...value].length >= 10;

// A link secret reaches the database only as its SHA-256 (it has 256 bits, so no key is needed).
export const secretHash = (secret: string) => createHash("sha256").update(secret).digest();

// T3.7 unsubscribe link (S19a): <kind>.<id>.<stamp>.<MAC>, kind s a subscription, m a Member. The stamp (epoch seconds)
// is the subscription's confirmation time or the Member's consent time, so an old link stops working once the address
// opts in again. The MAC is derived with the server's secret: no unsubscribe secret is stored and every digest carries one.
const unsubscribeMac = (body: string) =>
  createHmac("sha256", process.env.VEGENUS_HMAC_SECRET!).update(`unsubscribe:${body.replaceAll(".", ":")}`).digest("base64url");
export function unsubscribeSecret(kind: "s" | "m", id: string, stamp: number) {
  const body = `${kind}.${id}.${stamp}`;
  return `${body}.${unsubscribeMac(body)}`;
}

export function readUnsubscribe(secret: unknown): { kind: "s" | "m"; id: string; confirmed: number } | null {
  const m = typeof secret === "string"
    ? /^(([sm])\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(secret)
    : null;
  // Compared as text, so a second spelling of the same bytes (the last character's spare bits) is refused too.
  if (!m || !timingSafeEqual(Buffer.from(m[5]), Buffer.from(unsubscribeMac(m[1])))) return null;
  return { kind: m[2] as "s" | "m", id: m[3], confirmed: Number(m[4]) };
}
