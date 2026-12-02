import type { NextRequest } from "next/server";
import { answer, isUuid, isVersion, ownerAuth } from "@/lib/owner-api";
import { open } from "@/lib/zodiac/crypto";
import { zodiacAnswer } from "@/lib/zodiac/owner";
import { sky, type BirthSky } from "@/lib/zodiac/sky";

// T4.4: a stored record without a sky (saved before the sky existed) is opened here and its sky sent with Publish, so
// it reaches guests at this Publish without another save; the record itself never leaves the route. A record that does
// not open (key missing) sends no sky and Publish goes on without one. A partner publishing a sky always needs consent.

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
  if (read.error) return zodiacAnswer(read);
  const skies: Record<number, BirthSky> = {};
  for (const p of (read.data?.partners ?? []) as { slot: number; enc: string | null; key_id?: string; birth_sky?: unknown }[]) {
    if (!p.enc || !p.key_id || p.birth_sky) continue;
    const birth = open(Buffer.from(p.enc.slice(2), "hex"), p.key_id, read.data.page_id, p.slot); // enc is "\x…" hex
    if (birth) skies[p.slot] = sky(birth);
  }
  return zodiacAnswer(await auth.rpc("owner_zodiac_publish", { versions, consent, request_id, skies }));
}
