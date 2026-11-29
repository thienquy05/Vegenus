import type { NextRequest } from "next/server";
import { isMember, plainAuth, sessionIds, startSession } from "@/lib/auth";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { loginAllowed, sessionKeepAdd } from "@/lib/server-db";

// G25 Member sign-in (T3.6b; token flow §10.3 step 4; privacy design §4.3). {email, password, keep} -> 200 signed in |
// 400 wrong (an unknown address, a wrong password, an owner account, which is signed straight out, or an outage, E22) |
// 429 rate_limited. keep: "Keep me signed in"; its row is added before the cookies are written.
export async function POST(request: NextRequest) {
  const b = await guestBody(request);
  if (b === undefined) return answer(null, 403);
  const wrong = answer({ error: "wrong" }, 400);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!email || typeof b?.password !== "string" || !b.password) return wrong;
  const keep = b.keep === true;
  try {
    if (!(await loginAllowed(request, email))) return answer({ error: "rate_limited" }, 429);
    const auth = plainAuth();
    const { data, error } = await auth.signInWithPassword({ email, password: b.password });
    if (error || !data.session) return wrong;
    if (!isMember(data.session.user)) {
      await auth.signOut({ scope: "local" });
      return wrong;
    }
    if (keep) await sessionKeepAdd(sessionIds(data.session).sid, data.session.user.id);
    return (await startSession(data.session, request.nextUrl.protocol === "https:", keep)) ? answer({}, 200) : wrong;
  } catch {
    return wrong;
  }
}
