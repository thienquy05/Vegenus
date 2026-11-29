import { NextResponse, type NextRequest } from "next/server";
import { endSession, sameOrigin } from "@/lib/auth";

// Log out (O12, E34): ends this device's session, its "Keep me signed in" row and its cookies (endSession).
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403 });
  await endSession(request.nextUrl.protocol === "https:");
  const res = NextResponse.redirect(new URL("/login", request.url), 303);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
