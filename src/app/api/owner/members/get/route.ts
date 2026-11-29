import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O15's list (T3.6a; data model §3.6): the cap, the places used, whether mail works (Q37) and the page's Members, newest
// first. Before Finish: 409.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_members_get");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ members: { ...data, email_ready: mailReady() } }, 200);
}
