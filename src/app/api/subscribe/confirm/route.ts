import type { NextRequest } from "next/server";
import { guestAnswer as answer, guestBody, isToken } from "@/lib/guest";
import { secretHash } from "@/lib/join";
import { subscribeConfirm } from "@/lib/server-db";

// The confirmation landing's button (T3.7; S19a, E48): {secret} from the mail link's fragment -> 200 {} (also when
// already active) | 409 full (the page's 50) | 410 gone. Only a POST confirms, so a mail scanner's GET does nothing.
export async function POST(request: NextRequest) {
  const body = await guestBody(request);
  if (body === undefined) return answer(null, 403);
  if (!isToken(body?.secret)) return answer({ error: "gone" }, 410);
  try {
    const r = await subscribeConfirm(secretHash(body.secret as string));
    return r === "ok" ? answer({}, 200) : r === "full" ? answer({ error: "full" }, 409) : answer({ error: "gone" }, 410);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
