import type { NextRequest } from "next/server";
import { endSession } from "@/lib/auth";
import { guestAnswer as answer, guestBody } from "@/lib/guest";

// G25 Member sign-out (T3.6b): this device's session, its "Keep me signed in" row and its cookies (endSession).
export async function POST(request: NextRequest) {
  if ((await guestBody(request)) === undefined) return answer(null, 403);
  await endSession(request.nextUrl.protocol === "https:");
  return answer({}, 200);
}
