import { randomBytes } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { normaliseInviteCode } from "@/lib/invites";
import { normaliseEmail, secretHash } from "@/lib/join";
import { sendJoinMail } from "@/lib/member-mail";
import { joinRegister } from "@/lib/server-db";

// G22 registration (T3.6b; token flow §10.3; E44, E45, Q37). {code, email, display_name | null, lang} -> {expires_at},
// the same answer for a new address, an address that already has an account, a suppressed one, a retry and the
// per-address limit (only a new address gets mail, sent after the answer so the timing matches) | 400 code_invalid
// (also a code reserved for another address) | 400 {error: "invalid", field} | 429 rate_limited (per IP) | 503
// email_unavailable (mail not set up; nothing is reserved). The link secret goes only into the mail, its hash only to
// the database.
export async function POST(request: NextRequest) {
  const b = await guestBody(request);
  if (b === undefined) return answer(null, 403);
  if (!mailReady()) return answer({ error: "email_unavailable" }, 503);
  const email = normaliseEmail(b?.email);
  if (!email) return answer({ error: "invalid", field: "email" }, 400);
  const name = b?.display_name ?? null;
  if (name !== null && (typeof name !== "string" || name.includes("\0") || [...name].length > 400)) return answer({ error: "invalid", field: "display_name" }, 400);
  if (b?.lang !== "en" && b?.lang !== "vi") return answer({ error: "invalid", field: "lang" }, 400);
  if (typeof b?.code !== "string" || !normaliseInviteCode(b.code)) return answer({ error: "code_invalid" }, 400);
  const secret = randomBytes(32).toString("base64url");
  let result;
  try {
    result = await joinRegister(request, b.code, email, name, b.lang, secretHash(secret));
  } catch (error) {
    // The database refuses the name (1 to 40 characters, Q37) with 22023.
    return (error as { code?: string }).code === "22023" ? answer({ error: "invalid", field: "display_name" }, 400) : answer({ error: "unavailable" }, 503);
  }
  if (result.status === "invalid") return answer({ error: "code_invalid" }, 400);
  if (result.status === "rate_limited") return answer({ error: "rate_limited" }, 429);
  if (result.status === "send") {
    const reg = result;
    after(() => sendJoinMail(reg, secret));
  }
  return answer({ expires_at: result.expires_at }, 200);
}
