import type { NextRequest } from "next/server";
import { guestAnswer as answer, guestItem, guestRequest, stillOpen } from "@/lib/guest";
import { isUuid } from "@/lib/owner-api";

// One published Together place for G4's re-read (T4.5, MAP.md "Storage and reads"). {id, token?|page?} -> {item}.
// A place gone from the refreshed list counts as withdrawn only on "not_found" (missing while the reader still opens
// Together); otherwise the not-available answer (token flow §6). G3's item route stays Memories-only.
export async function POST(request: NextRequest) {
  const req = await guestRequest(request);
  if (!req) return answer(null, 403);
  const id: unknown = req.body?.id;
  if (!isUuid(id)) return answer(null, 400);
  if (!req.cred) return answer({ error: "not_available" }, 404);
  try {
    const item = await guestItem(req.cred, id as string, "together");
    if (item) return answer({ item }, 200);
    return answer({ error: (await stillOpen(req.cred, "together")) ? "not_found" : "not_available" }, 404);
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
