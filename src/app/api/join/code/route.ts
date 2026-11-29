import type { NextRequest } from "next/server";
import { mailReady } from "@/lib/email";
import { deviceId, guestAnswer as answer, guestBody, setDevice } from "@/lib/guest";
import { joinCode } from "@/lib/server-db";

// G21 invite code check (T3.6b; token flow §10.3; E38). {code} -> {ok, email_ready} | 400 code_invalid (wrong, used,
// revoked and expired are one answer) | 429 rate_limited (per IP and per device, and a daily budget). Text that is no
// code still costs a wrong try; a non-string or an oversized one never reaches the database.
export async function POST(request: NextRequest) {
  const body = await guestBody(request);
  if (body === undefined) return answer(null, 403);
  if (typeof body?.code !== "string" || body.code.length > 64) return answer({ error: "code_invalid" }, 400);
  const device = deviceId(request);
  let result;
  try {
    result = await joinCode(request, body.code, device);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
  const res =
    result === "ok" ? answer({ ok: true, email_ready: mailReady() }, 200)
    : result === "rate_limited" ? answer({ error: "rate_limited" }, 429)
    : answer({ error: "code_invalid" }, 400);
  setDevice(res, device, request); // the try is counted against this device (privacy table: vegenus_d)
  return res;
}
