import { randomBytes } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { deviceId, guestAnswer as answer, guestRequest, setDevice } from "@/lib/guest";
import { normaliseEmail, secretHash } from "@/lib/join";
import { sendSubscribeMail } from "@/lib/member-mail";
import { subscribeRequest } from "@/lib/server-db";

// Email updates, G26 after a wish and G8 Settings (T3.7; token flow §10.5; privacy design §4.2; S19a, Q81): {email,
// consent: true, consent_version, lang, source: "wish"|"settings", token? | page?} -> 200 {} for a new, pending, active
// or unsubscribed address alike (no enumeration); 400 invalid or needs_consent; 429 rate_limited; 503 email_unavailable
// before anything is stored. The wish's credential: a token guest, a visitor on a Published page or a signed-in Member.
// The confirmation mail goes after the answer, so its timing says nothing either; its secret only in the mail.
export async function POST(request: NextRequest) {
  const req = await guestRequest(request);
  if (!req) return answer(null, 403);
  if (!mailReady()) return answer({ error: "email_unavailable" }, 503);
  const b = req.body;
  const email = normaliseEmail(b?.email);
  if (!email) return answer({ error: "invalid", field: "email" }, 400);
  if (!["en", "vi"].includes(b!.lang)) return answer({ error: "invalid", field: "lang" }, 400);
  if (!["wish", "settings"].includes(b!.source)) return answer({ error: "invalid", field: "source" }, 400);
  const v = b!.consent_version;
  if (b!.consent !== true || !Number.isInteger(v) || v < 1 || v > 32767) return answer({ error: "needs_consent" }, 400);
  const cred = req.cred;
  if (!cred) return answer({ error: "not_available" }, 404);
  const secret = randomBytes(32).toString("base64url");
  const device = deviceId(request);
  const byAccount = typeof cred === "object" && "account" in cred;
  let result: Awaited<ReturnType<typeof subscribeRequest>>;
  try {
    // A Member is named by its validated session's id; its limits are kept per account, not per device.
    let from: Parameters<typeof subscribeRequest>[0] = cred as Exclude<typeof cred, { account: unknown }>;
    let key = device;
    if (typeof cred === "object" && "account" in cred) {
      const { data } = await cred.account.auth.getUser();
      if (!data.user) return answer({ error: "not_available" }, 404);
      from = { member: data.user.id };
      key = `member:${data.user.id}`;
    }
    result = await subscribeRequest(from, { email, lang: b!.lang, source: b!.source, consent: v }, secretHash(secret), key, request);
  } catch (error) {
    return (error as { code?: string }).code === "22023" ? answer({ error: "invalid" }, 400) : answer({ error: "unavailable" }, 503);
  }
  if (result === null) return answer({ error: "not_available" }, 404);
  if (result.status === "needs_consent") return answer({ error: "needs_consent" }, 400); // nothing stored or charged
  if (result.status === "rate_limited") return answer({ error: "rate_limited" }, 429);
  if (result.status === "send") {
    const send = result;
    after(() => sendSubscribeMail(send, secret));
  }
  const res = answer({}, 200);
  if (!byAccount) setDevice(res, device, request); // the wish's device cookie (privacy design §2)
  return res;
}
