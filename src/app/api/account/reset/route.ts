import { after, type NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { normaliseEmail } from "@/lib/join";
import { sendReset } from "@/lib/member-mail";
import { loginAllowed } from "@/lib/server-db";

// Member password reset request (T3.6b; Q169). {email, lang} -> {} for every address (the mail, only to a Member's
// address, goes after the answer, so the timing matches) | 400 invalid | 429 rate_limited | 503 email_unavailable.
// Limited like a sign-in, under its own per-address key.
export async function POST(request: NextRequest) {
  const b = await guestBody(request);
  if (b === undefined) return answer(null, 403);
  if (!mailReady()) return answer({ error: "email_unavailable" }, 503);
  const email = normaliseEmail(b?.email);
  if (!email) return answer({ error: "invalid", field: "email" }, 400);
  const lang = b?.lang;
  if (lang !== "en" && lang !== "vi") return answer({ error: "invalid", field: "lang" }, 400);
  try {
    if (!(await loginAllowed(request, `reset:${email}`))) return answer({ error: "rate_limited" }, 429);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
  after(() => sendReset(email, lang));
  return answer({}, 200);
}
