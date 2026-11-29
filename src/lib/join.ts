// Shared checks of the Member sign-up and sign-in routes (T3.6b).
import { createHash } from "node:crypto";

// A plain address check; the mail itself proves the address. 254: the longest address SMTP carries.
export const normaliseEmail = (value: unknown) => {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

// Auth's own minimum (supabase/config.toml minimum_password_length); Auth may still refuse with weak_password.
export const longEnough = (value: unknown): value is string => typeof value === "string" && [...value].length >= 10;

// A link secret reaches the database only as its SHA-256 (it has 256 bits, so no key is needed).
export const secretHash = (secret: string) => createHash("sha256").update(secret).digest();
