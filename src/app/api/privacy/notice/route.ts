import type { NextRequest } from "next/server";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { NOTICE, PRIVACY } from "@/lib/privacy";

// The versioned notice read (T3.7; .design/subscribers CHECKS "Carried to build"): after needs_consent an open tab reads
// the current notice version, date and P1 text without a reload, so a typed draft stays in memory. Fixed text, no
// credential; same origin and the guest header like every guest call, never cached.
export async function POST(request: NextRequest) {
  if ((await guestBody(request)) === undefined) return answer(null, 403);
  return answer({ version: PRIVACY.version, updated: PRIVACY.updated, notice: NOTICE }, 200);
}
