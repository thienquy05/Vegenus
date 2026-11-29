import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { inviteCodeHash, newInviteCode } from "@/lib/invites";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";
import { checkName } from "@/lib/setup";

// O16's create (T3.6a; token flow §10.3): {label: null or 1-40 characters, expires_in_days: null, 7 or 30}. The code is
// drawn here and only its keyed hash goes to the database; this answer is the only time it exists outside the request,
// so it is never logged. Works while mail is not set up (nobody can redeem until it is). At the cap: 409 cap_reached.
const FIELDS = ["label", "expires_in_days"];

export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = await request.json().catch(() => null);
  const ok =
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === FIELDS.length &&
    FIELDS.every((f) => Object.hasOwn(body, f)) &&
    (body.label === null || (typeof body.label === "string" && checkName(body.label).error === null)) &&
    [null, 7, 30].includes(body.expires_in_days);
  if (!ok) return answer(null, 400);
  const code = newInviteCode();
  const { data, error } = await auth.rpc("owner_create_invite_code", {
    label: body.label === null ? null : checkName(body.label).value,
    expires_in_days: body.expires_in_days,
    code_hash: inviteCodeHash(code),
  });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  if (data.error) return answer({ error: "cap_reached" }, 409);
  return answer({ code, invites: { ...data.invites, email_ready: mailReady() } }, 200);
}
