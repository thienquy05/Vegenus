import type { NextRequest } from "next/server";
import { answer, isUuid, isVersion, ownerAuth } from "@/lib/owner-api";
import { zodiacAnswer } from "@/lib/zodiac/owner";

// Z1 Publish (data model §3.10 "Publication boundary"): both partners' snapshots at once, on the draft's versions. The
// database refuses a birthday guests could narrow to under 14 dates unless its slot is in consent or the animal is
// hidden (409 narrowing, naming the partners and counts).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { versions, consent, request_id } = (await request.json().catch(() => null)) ?? {};
  const version = (v: unknown) => v === null || isVersion(v);
  if (typeof versions !== "object" || versions === null || Object.keys(versions).sort().join() !== "1,2" || !version(versions[1])
    || !version(versions[2]) || !Array.isArray(consent) || !consent.every((s) => s === 1 || s === 2)
    || new Set(consent).size !== consent.length || !isUuid(request_id)) {
    return answer(null, 400);
  }
  return zodiacAnswer(await auth.rpc("owner_zodiac_publish", { versions, consent, request_id }));
}
