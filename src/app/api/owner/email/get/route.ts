import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O14's read (T3.10; data model §3.7): whether mail is set up (Q37), the owner's sign-in address, the reminder lead
// and digest switch with their version, today's count against the daily cap and the last 20 sends (template, status,
// attempts and times only). Before Finish: 409.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_email_get");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ email: { ready: mailReady(), ...data } }, 200);
}
