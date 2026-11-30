// Birth data sealed in our server with AES-256-GCM (design 3 §3.10 "Encryption"; token flow §11; PRD E40). The keys
// come from VEGENUS_BIRTH_KEYS, "id:base64key" entries separated by commas: the first seals, every listed key opens
// what it sealed (rotation). A missing or malformed list (or a repeated id) never fails open: nothing is sealed and
// nothing opens.
// Associated data binds a sealed value to its key id, page and slot, so it cannot be moved to another row.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Birth } from "./chart";

type Key = { id: string; key: Buffer };
const NONCE = 12;
const TAG = 16;

function keys(): Key[] | null {
  const raw = process.env.VEGENUS_BIRTH_KEYS ?? "";
  const list = raw.split(",").map((entry) => {
    const i = entry.indexOf(":");
    const key = Buffer.from(entry.slice(i + 1), "base64");
    return i > 0 && /^[A-Za-z0-9_-]{1,32}$/.test(entry.slice(0, i)) && key.length === 32 ? { id: entry.slice(0, i), key } : null;
  });
  const ids = new Set(list.map((k) => k?.id));
  return raw && list.every(Boolean) && ids.size === list.length ? (list as Key[]) : null; // a repeated id is a config error
}

const aad = (keyId: string, page: string, slot: number) => Buffer.from(`vegenus-birth:1:${keyId}:${page}:${slot}`);

// The stored value: a fresh random nonce, the ciphertext, the tag.
export function seal(birth: Birth, page: string, slot: number) {
  const k = keys()?.[0];
  if (!k) return null;
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", k.key, nonce, { authTagLength: TAG }).setAAD(aad(k.id, page, slot));
  const body = Buffer.concat([cipher.update(JSON.stringify(birth), "utf8"), cipher.final()]);
  return { keyId: k.id, data: Buffer.concat([nonce, body, cipher.getAuthTag()]) };
}

export function open(data: Buffer, keyId: string, page: string, slot: number): Birth | null {
  const k = keys()?.find((key) => key.id === keyId);
  if (!k || data.length <= NONCE + TAG) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", k.key, data.subarray(0, NONCE), { authTagLength: TAG }).setAAD(aad(keyId, page, slot));
    decipher.setAuthTag(data.subarray(-TAG));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(NONCE, -TAG)), decipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
}
