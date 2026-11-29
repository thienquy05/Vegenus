import type { NextRequest } from "next/server";
import { guestAnswer as answer, guestBody } from "@/lib/guest";
import { readUnsubscribe } from "@/lib/join";
import { unsubscribe } from "@/lib/server-db";

// The unsubscribe landing's button (T3.7; S19a): {secret} from the digest's link -> always 200 {}, so a link says nothing
// about whether it was known or used; 503 only on an outage, so the landing can offer a retry. No sign-in: the link is
// checked in constant time against the server's secret before anything reaches the database.
export async function POST(request: NextRequest) {
  const body = await guestBody(request);
  if (body === undefined) return answer(null, 403);
  const target = readUnsubscribe(body?.secret);
  if (target) {
    try {
      await unsubscribe(target.kind, target.id, target.confirmed);
    } catch {
      return answer({ error: "unavailable" }, 503);
    }
  }
  return answer({}, 200);
}
