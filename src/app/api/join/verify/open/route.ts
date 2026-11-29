import type { NextRequest } from "next/server";
import { guestAnswer as answer, guestBody, isToken } from "@/lib/guest";
import { secretHash } from "@/lib/join";
import { PRIVACY } from "@/lib/privacy";
import { joinVerifyOpen } from "@/lib/server-db";

// G24 landing (T3.6b). {secret} -> {display_name, expires_at, theme (null when the page has none, Q128), lang,
// consent_recorded, consent_version} | 410 gone. Read-only. consent_version is the notice version this server shows, so
// the tab posts the one it showed; consent_recorded: an earlier confirmation stored the consent, so only the password
// is asked.
export async function POST(request: NextRequest) {
  const body = await guestBody(request);
  if (body === undefined) return answer(null, 403);
  if (!isToken(body?.secret)) return answer({ error: "gone" }, 410);
  try {
    const open = await joinVerifyOpen(secretHash(body.secret));
    return open ? answer({ ...open, consent_version: PRIVACY.version }, 200) : answer({ error: "gone" }, 410);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
