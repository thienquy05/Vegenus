import type { NextRequest } from "next/server";
import { answer, dbFailure, isVersion, ownerAuth } from "@/lib/owner-api";

// O18's save (T3.8b; data model §3.12): one or more fields, each {key, lang, text, version}, all or nothing; drafts
// only. owner_copy_save validates with the same rules as the row trigger and answers saved, conflict (the saved text
// of each field whose version moved; nothing written) or invalid (the field and the rule).
// The coarse size guard only bounds the payload; each key's own cap is enforced by the database.
const MAX_TEXT = 6000;
const FIELDS = ["key", "lang", "text", "version"];
const isChange = (c: unknown) =>
  typeof c === "object" &&
  c !== null &&
  !Array.isArray(c) &&
  Object.keys(c).length === FIELDS.length &&
  FIELDS.every((f) => Object.hasOwn(c, f)) &&
  typeof (c as { key: unknown }).key === "string" &&
  ["en", "vi"].includes((c as { lang: unknown }).lang as string) &&
  typeof (c as { text: unknown }).text === "string" &&
  (c as { text: string }).text.length <= MAX_TEXT &&
  isVersion((c as { version: unknown }).version);

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const changes = (await request.json().catch(() => null))?.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length > 54 || !changes.every(isChange)) return answer(null, 400);
  const { data, error } = await auth.rpc("owner_copy_save", { changes });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  const { status, ...rest } = data;
  if (status === "conflict") return answer({ error: "conflict", rows: rest.rows }, 409);
  if (status === "invalid") return answer({ error: "invalid", ...rest }, 400);
  return answer({ saved: rest }, 200);
}
