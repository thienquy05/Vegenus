import { NextResponse, type NextRequest } from "next/server";
import { isMember, plainAuth, sameOrigin, sessionIds, startSession } from "@/lib/auth";
import { safeNext } from "@/lib/routes";
import { loginAllowed, sessionKeepAdd } from "@/lib/server-db";

// O1 form post (T1.4). Wrong password, unknown address and the rate limit give one answer (E22). A Member's password
// is a failed login too, and that session is ended at once (T3.6b, E33). keep: "Keep me signed in" (privacy design §4.3).
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403 });
  const form = await request.formData().catch(() => null);
  const email = String(form?.get("email") ?? "").trim().toLowerCase();
  const password = String(form?.get("password") ?? "");
  const next = safeNext(String(form?.get("next") ?? ""));
  const keep = ["on", "true", "1"].includes(String(form?.get("keep") ?? ""));

  const go = (path: string) => {
    const res = NextResponse.redirect(new URL(path, request.url), 303);
    res.headers.set("Cache-Control", "no-store");
    return res;
  };
  const failed = go(`/login?error=1&next=${encodeURIComponent(next)}`);

  if (!email || !password) return failed;
  try {
    if (!(await loginAllowed(request, email))) return failed;
    const auth = plainAuth();
    const { data, error } = await auth.signInWithPassword({ email, password });
    if (error || !data.session) return failed;
    if (isMember(data.session.user)) {
      await auth.signOut({ scope: "local" });
      return failed;
    }
    if (keep) await sessionKeepAdd(sessionIds(data.session).sid, data.session.user.id);
    return (await startSession(data.session, request.nextUrl.protocol === "https:", keep)) ? go(next) : failed;
  } catch {
    // A limiter or Auth failure looks like any failed login (E22), not a framework 500.
    return failed;
  }
}
