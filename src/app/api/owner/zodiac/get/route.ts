import type { NextRequest } from "next/server";
import { ownerAuth } from "@/lib/owner-api";
import { zodiacAnswer } from "@/lib/zodiac/owner";

// Z1's read: both partners, each birth record opened for the owner alone, or "unavailable" (data model §3.10).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  return zodiacAnswer(await auth.rpc("owner_zodiac"));
}
