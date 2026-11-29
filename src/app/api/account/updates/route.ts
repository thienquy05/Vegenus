import type { NextRequest } from "next/server";
import { authUnavailable, isMember, requestAuth } from "@/lib/auth";
import { guestAnswer as answer, guestBody } from "@/lib/guest";

// The Member's email updates switch, Account sheet (T3.7; Q81; privacy design §4.2): {updates, consent_version?} ->
// 200 {updates} | 400 needs_consent (turning on with another notice version; nothing stored) | 401 not a Member.
export async function POST(request: NextRequest) {
  const body = await guestBody(request);
  if (body === undefined) return answer(null, 403);
  const v = body?.consent_version;
  if (typeof body?.updates !== "boolean" || (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 32767))) return answer(null, 400);
  const client = await requestAuth(request.nextUrl.protocol === "https:");
  const { data, error } = await client.auth.getUser();
  if (authUnavailable(error)) return answer({ error: "unavailable" }, 503);
  if (!isMember(data.user)) return answer(null, 401);
  const r = await client.rpc("account_set_updates", { updates: body.updates, consent_version: v ?? null });
  if (r.error?.code === "42501") return answer(null, 401);
  if (r.error) return answer({ error: "unavailable" }, 503);
  if (r.data?.error === "needs_consent") return answer({ error: "needs_consent" }, 400);
  return answer({ updates: r.data.updates }, 200);
}
