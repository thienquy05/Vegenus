import type { NextRequest } from "next/server";
import { answer, dbFailure, isUuid, ownerAuth } from "@/lib/owner-api";

// O15's Remove subscriber (T3.7; data model §3.7): {ids: the 1 to 50 rows the owner saw}. The rows of this page go at
// once under the page row lock; unknown ids and other pages' count as gone. Members and co-editors are refused.
const MAX_IDS = 50; // the subscriber cap (Q81)

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = await request.json().catch(() => null);
  const ids = body?.ids;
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
  const { data, error } = await auth.rpc("owner_remove_subscribers", { ids });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ removed: data.removed, gone: data.gone }, 200);
}
