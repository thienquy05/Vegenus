import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, isUuid, ownerAuth } from "@/lib/owner-api";

// O15's Remove account (T3.6a; data model §3.8): {user_ids: the 1 to 50 rows the owner saw}. In one page-locked
// transaction the database enqueues each Auth id for the daily cleanup and deletes the Member rows; ids already gone or
// of another page count as nothing. Answers the new list and how many were removed.
const MAX_IDS = 50; // a Member list never holds more than the cap (Q38)

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = await request.json().catch(() => null);
  const ids = body?.user_ids;
  const ok =
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 1 &&
    Array.isArray(ids) &&
    ids.length >= 1 &&
    ids.length <= MAX_IDS &&
    ids.every(isUuid);
  if (!ok) return answer(null, 400);
  const { data, error } = await auth.rpc("owner_remove_members", { user_ids: ids });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ members: { ...data.members, email_ready: mailReady() }, removed: data.removed }, 200);
}
