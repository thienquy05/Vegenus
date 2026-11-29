import type { NextRequest } from "next/server";
import { plainAuth, startSession } from "@/lib/auth";
import { guestAnswer as answer, guestBody, isToken } from "@/lib/guest";
import { longEnough, secretHash } from "@/lib/join";
import { authDeletionDone, joinStaleUser, joinVerifyFinish, joinVerifyRelease, joinVerifyStart } from "@/lib/server-db";
import { authUserExists, createMember, deleteAuthUser, setMemberPassword } from "@/lib/storage-admin";

// G24 confirmation (T3.6b; token flow §10.3 phases a, b, c; privacy design §4.2). {secret, password, account_consent,
// updates, consent_version} -> 200 signed in (session-only) | 400 needs_consent (nothing stored; a retry of a confirming
// registration reuses its first consent, so it needs no consent fields) | 400 weak_password | 409 in_progress (another
// request holds the claim) | 409 try_later | 410 gone | 503 unavailable.
// a: the database claims the registration and records the consent. b: Auth gets the user with the id a stored, confirmed;
// only a removed Member's user waiting for cleanup that holds the address (join_stale_user) is deleted inline first.
// c: the database checks the code again and creates the Member. Any refusal before c releases the claim.
const unavailable = () => answer({ error: "unavailable" }, 503);

export async function POST(request: NextRequest) {
  const b = await guestBody(request);
  if (b === undefined) return answer(null, 403);
  if (!isToken(b?.secret)) return answer({ error: "gone" }, 410);
  if (!longEnough(b.password)) return answer({ error: "weak_password" }, 400);
  const hash = secretHash(b.secret);
  const password = b.password;
  const secure = request.nextUrl.protocol === "https:";
  const signIn = async (email: string) => {
    const { data, error } = await plainAuth().signInWithPassword({ email, password });
    return !error && !!data.session && (await startSession(data.session, secure, false));
  };

  let start;
  try {
    start = await joinVerifyStart(hash, b.account_consent === true, b.updates === true, Number.isInteger(b.consent_version) ? b.consent_version : null);
  } catch {
    return unavailable();
  }
  if (start.status === "needs_consent") return answer({ error: "needs_consent" }, 400);
  if (start.status === "in_progress") return answer({ error: "in_progress" }, 409);
  if (start.status === "gone") return answer({ error: "gone" }, 410);
  try {
    // A lost answer: the account exists; the password proves it is the same person, else the link counts as used.
    if (start.status === "done") return (await signIn(start.email)) ? answer({}, 200) : answer({ error: "gone" }, 410);

    const refused = await phaseB(hash, start.auth_user_id, start.email, password);
    if (refused) {
      await joinVerifyRelease(hash);
      return refused === "weak_password" ? answer({ error: "weak_password" }, 400)
        : refused === "try_later" ? answer({ error: "try_later" }, 409)
        : unavailable();
    }
    // Phase c refused (revoked, expired, cap): the registration is deleted, so the link is gone.
    if ((await joinVerifyFinish(hash, start.auth_user_id)) !== "done") return answer({ error: "gone" }, 410);
    return (await signIn(start.email)) ? answer({}, 200) : unavailable();
  } catch {
    // Logged by nothing: an Auth or database error could carry the address. The lease ends by itself too (30 s).
    await joinVerifyRelease(hash).catch(() => {});
    return unavailable();
  }
}

// Null when Auth has the user with this id and password; else why not.
async function phaseB(hash: Buffer, id: string, email: string, password: string): Promise<string | null> {
  // Recovery after a crash between b and c: the user with this exact id exists, so only its password is set.
  if (await authUserExists(id)) return setMemberPassword(id, password);
  const created = await createMember(id, email, password);
  if (created !== "email_exists") return created;
  const stale = await joinStaleUser(hash);
  if (!stale) return "generic"; // the address belongs to someone else (owner, Member): never reused or deleted
  const failed = await deleteAuthUser(stale.user_id);
  // null: another run already finished that cleanup, which is done too.
  const done = await authDeletionDone(stale.outbox_id, failed); // always recorded, also a failure
  if (failed || done === false) return "try_later";
  return createMember(id, email, password);
}
