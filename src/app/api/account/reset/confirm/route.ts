import type { NextRequest } from "next/server";
import { isMember, plainAuth, sessionIds, startSession } from "@/lib/auth";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { longEnough } from "@/lib/join";
import { sessionKeepReset } from "@/lib/server-db";

// The reset link's page (T3.6b; Q169). {token, password} -> 200 signed in (session-only) | 400 weak_password | 410 gone
// (used, expired, unknown, or not a Member's: an owner's session is ended at once). The password is checked before the
// single-use token is spent. Every other session of the Member ends, with its kept row, so an old "Keep me signed in"
// never outlives a reset. If Auth cannot end them, nobody is signed in (503; the link is spent, the new password holds);
// a kept row left behind belongs to a session Auth already revoked, so failing to drop it is only logged.
export async function POST(request: NextRequest) {
  const b = await guestBody(request);
  if (b === undefined) return answer(null, 403);
  const gone = answer({ error: "gone" }, 410);
  if (typeof b?.token !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(b.token)) return gone;
  if (!longEnough(b.password)) return answer({ error: "weak_password" }, 400);
  try {
    const auth = plainAuth();
    const { data, error } = await auth.verifyOtp({ token_hash: b.token, type: "recovery" });
    if (error || !data.session) return gone;
    if (!isMember(data.session.user)) {
      await auth.signOut({ scope: "local" });
      return gone;
    }
    const updated = await auth.updateUser({ password: b.password });
    if (updated.error) return updated.error.code === "weak_password" ? answer({ error: "weak_password" }, 400) : answer({ error: "unavailable" }, 503);
    if ((await auth.signOut({ scope: "others" })).error) return answer({ error: "unavailable" }, 503);
    const { sid, uid } = sessionIds(data.session);
    try {
      await sessionKeepReset(sid, uid);
    } catch (error) {
      console.error("kept-session reset failed", (error as { code?: string })?.code ?? "unexpected_failure");
    }
    return (await startSession(data.session, request.nextUrl.protocol === "https:", false)) ? answer({}, 200) : answer({ error: "unavailable" }, 503);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
