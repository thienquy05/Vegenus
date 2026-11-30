import type { NextRequest } from "next/server";
import { answer, isUuid, ownerAuth } from "@/lib/owner-api";
import { zodiacAnswer } from "@/lib/zodiac/owner";

// Z1: which system guests see first (data model §3.10 "Display").
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { default_system, request_id } = (await request.json().catch(() => null)) ?? {};
  if (!["western", "vietnamese"].includes(default_system) || !isUuid(request_id)) return answer(null, 400);
  return zodiacAnswer(await auth.rpc("owner_zodiac_system", { system: default_system, request_id }));
}
