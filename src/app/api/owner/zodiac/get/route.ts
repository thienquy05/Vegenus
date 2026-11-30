import type { NextRequest } from "next/server";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";
import { forOwner } from "@/lib/zodiac/owner";

// Z1's read: both partners, each birth record opened for the owner alone, or "unavailable" (data model §3.10).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_zodiac");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ zodiac: forOwner(data) }, 200);
}
