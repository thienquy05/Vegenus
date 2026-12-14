import type { NextRequest } from "next/server";
import { answer, isUuid, isVersion, ownerAuth } from "@/lib/owner-api";
import { chartsFor, zodiacAnswer } from "@/lib/zodiac/owner";

// T6.1 (Q183): the working copy holds only sealed records, so each is opened here and its derived chart, sky and
// disclosure count sent with Publish (never the record); the database checks them and builds the snapshots. A record
// that does not open (key missing or retired) publishes nothing: 503 birth_key_missing, as for a save.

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
  const read = await auth.rpc("owner_zodiac");
  if (read.error || !read.data) return zodiacAnswer(read);
  const charts = chartsFor(read.data);
  if (!charts) return answer({ error: "birth_key_missing" }, 503);
  return zodiacAnswer(await auth.rpc("owner_zodiac_publish", { versions, consent, request_id, charts }));
}
