import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O16's list (T3.6a; token flow §10.3): the cap, the places used, whether mail works (Q37) and each code's label, state
// and times, newest first. The code itself is never returned again. Before Finish: 409.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_invites_get");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ invites: { ...data, email_ready: mailReady() } }, 200);
}
