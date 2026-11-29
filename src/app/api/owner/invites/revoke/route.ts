import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, isUuid, ownerAuth } from "@/lib/owner-api";

// O16's revoke (T3.6a; token flow §10.3): {id}. An open or reserved code becomes revoked; a redeemed, revoked or expired
// one stays as it is and the list is answered all the same. Another page's or an unknown id: 404.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = await request.json().catch(() => null);
  const ok = typeof body === "object" && body !== null && !Array.isArray(body) && Object.keys(body).length === 1 && isUuid(body.id);
  if (!ok) return answer(null, 400);
  const { data, error } = await auth.rpc("owner_revoke_invite_code", { code_id: body.id });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error?.code === "P0002") return answer(null, 404);
  if (error) return dbFailure(error);
  return answer({ invites: { ...data, email_ready: mailReady() } }, 200);
}
