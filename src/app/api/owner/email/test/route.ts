import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { sendTest } from "@/lib/email-job";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O14's test send (T3.10): to the owner's own sign-in address only. Answers {status}: sent (the provider accepted it,
// at the first attempt or the one retry), failed (both attempts, or the account has no address), suppressed,
// not_ready (mail is not set up, Q37: nothing is sent) or cap_reached; at most 3 per page per rolling 24 hours (429
// with retry_after in seconds).
// Two 5 s provider waits and the 2 s retry pause exceed a 10 s default function limit.
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_email_target");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  if (!mailReady()) return answer({ status: "not_ready" }, 200);
  if (!data) return answer({ status: "failed" }, 200);
  const result = await sendTest(data).catch(() => null);
  if (!result) return answer(null, 503);
  if (result.status === "rate_limited") return answer({ error: "rate_limited", retry_after: result.retry_after }, 429);
  return answer({ status: result.status }, 200);
}
