// Invite codes (T3.6a; token flow §10.3; Q79): drawn and hashed on the server, shown to the owner once, never stored or
// logged. Only the keyed hash reaches the database; a plain hash of about 50 bits could be brute-forced from a stolen table.
import { createHmac, randomInt } from "node:crypto";

// Crockford base32 without I, L, O, U: 32 symbols, so randomInt(32) gives each the same chance.
export const INVITE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// 10 symbols, about 50 bits (token flow §10.3).
const CODE = new RegExp(`^[${INVITE_ALPHABET}]{10}$`);

export function newInviteCode() {
  const c = Array.from({ length: 10 }, () => INVITE_ALPHABET[randomInt(32)]).join("");
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

// Any case, with or without the dash or spaces; null for anything that is not a code.
export function normaliseInviteCode(input: string) {
  const c = input.toUpperCase().replace(/[\s-]/g, "");
  return CODE.test(c) ? c : null;
}

// The "invite:" domain keeps it apart from the other keyed hashes made with the same secret (src/lib/server-db.ts).
export function inviteCodeHash(code: string) {
  const c = normaliseInviteCode(code);
  if (!c) throw new Error("not an invite code");
  return createHmac("sha256", process.env.VEGENUS_HMAC_SECRET!).update(`invite:${c}`).digest("hex");
}
