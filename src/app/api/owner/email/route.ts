import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, isVersion, ownerAuth } from "@/lib/owner-api";

// O14's save (T3.10; data model §3.7): {reminder_lead_days 1-30, digest_enabled, version, notify_subscribers? (T3.7;
// left out, it stays as it is)}. Works while mail is not set up. A moved version is a conflict and writes nothing.
const FIELDS = ["reminder_lead_days", "digest_enabled", "version"];

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = await request.json().catch(() => null);
  const ok =
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === FIELDS.length + (Object.hasOwn(body, "notify_subscribers") ? 1 : 0) &&
    (!Object.hasOwn(body, "notify_subscribers") || typeof body.notify_subscribers === "boolean") &&
    FIELDS.every((f) => Object.hasOwn(body, f)) &&
    Number.isInteger(body.reminder_lead_days) &&
    body.reminder_lead_days >= 1 &&
    body.reminder_lead_days <= 30 &&
    typeof body.digest_enabled === "boolean" &&
    isVersion(body.version);
  if (!ok) return answer(null, 400);
  const { data, error } = await auth.rpc("owner_email_save", {
    reminder_lead_days: body.reminder_lead_days,
    digest_enabled: body.digest_enabled,
    expected_version: body.version,
    ...(Object.hasOwn(body, "notify_subscribers") && { notify_subscribers: body.notify_subscribers }),
  });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  if (!data) return answer({ error: "conflict" }, 409);
  return answer({ email: { ready: mailReady(), ...data } }, 200);
}
