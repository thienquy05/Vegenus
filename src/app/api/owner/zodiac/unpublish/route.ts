import type { NextRequest } from "next/server";
import { answer, isUuid, ownerAuth } from "@/lib/owner-api";
import { zodiacAnswer } from "@/lib/zodiac/owner";

// Z1 Unpublish: both snapshots go; the drafts stay (data model §3.10).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { request_id } = (await request.json().catch(() => null)) ?? {};
  if (!isUuid(request_id)) return answer(null, 400);
  return zodiacAnswer(await auth.rpc("owner_zodiac_unpublish", { request_id }));
}
