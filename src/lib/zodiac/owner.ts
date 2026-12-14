// What Z1 reads (data model §3.10 "Encryption"): each partner with its birth record opened for the owner, or
// `unavailable` when the key is missing or the record does not open. The ciphertext, key id and page id stay here.
// T6.1 (Q183): the database holds only the sealed record, so every value derived from it (signs, pillars, notes, the
// sky, the disclosure count) is computed here on each read and Publish, and exists in plain text only in this answer
// and in a published snapshot.
import { isDeepStrictEqual } from "node:util";
import { answer, dbFailure } from "@/lib/owner-api";
import { CALC_VERSION, chart, lunarOf, narrowing, type Birth } from "./chart";
import { open } from "./crypto";
import { sky } from "./sky";

type Stored = { slot: number; enc: string | null; key_id?: string; published?: unknown; [field: string]: unknown };
type Snapshot = { page_id: string; partners: Stored[]; [field: string]: unknown };
type Derived = ReturnType<typeof derive>;

const opened = (p: Stored, page: string) =>
  p.enc && p.key_id ? open(Buffer.from(p.enc.slice(2), "hex"), p.key_id, page, p.slot) : null; // enc is "\x…" hex
const derive = (b: Birth) => ({ calc_version: CALC_VERSION, ...chart(b), birth_sky: sky(b) });

// What Publish would copy now: the same rule as the database's zodiac_snapshot (20261215120000_zodiac_working_copy.sql), used only to
// mark "changes not published"; the database builds the snapshot guests get.
function snapshot(p: Stored, d: Derived) {
  const animal = <V,>(v: V) => (p.hide_animal ? null : v);
  return {
    slot: p.slot, label: p.label, calc_version: d.calc_version, western_sign: d.western_sign, vn_year: animal(d.vn_year),
    details: p.show_details
      ? { moon_sign: d.moon_sign, rising_sign: d.rising_sign, vn_month: animal(d.vn_month), vn_day: animal(d.vn_day), vn_hour: animal(d.vn_hour), birth_sky: d.birth_sky }
      : null,
  };
}

export function forOwner({ page_id, partners, ...rest }: Snapshot) {
  return {
    ...rest,
    partners: partners.map((stored) => {
      const { enc, key_id, published, ...partner } = stored;
      const birth = opened({ slot: stored.slot, enc, key_id }, page_id);
      const derived = birth ? derive(birth) : null;
      // JSON round trip: the published snapshot came back from jsonb (no -0, no undefined)
      const changed = !!derived && !isDeepStrictEqual(JSON.parse(JSON.stringify(snapshot(stored, derived))), published ?? null);
      return { ...partner, ...derived, birth, unavailable: !!enc && !birth, lunar: birth ? lunarOf(birth) : null, changed };
    }),
  };
}

// Publish's charts: each stored record opened and derived, with its disclosure count (animal shown); null when one does
// not open, so nothing is published from values the owner cannot see.
export function chartsFor({ page_id, partners }: Snapshot) {
  const charts: Record<number, Derived & { narrowing: number }> = {};
  for (const p of partners) {
    if (!p.enc) continue;
    const birth = opened(p, page_id);
    if (!birth) return null;
    charts[p.slot] = { ...derive(birth), narrowing: narrowing(birth, false) };
  }
  return charts;
}

// Every Z1 call answers alike: 409 before Finish, the database's refusals ({error}) and a stale version as 409, else
// the owner's view.
export function zodiacAnswer({ data, error }: { data: (Snapshot & { error?: string }) | null; error: { code?: string } | null }) {
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  if (data === null) return answer({ error: "conflict" }, 409);
  if (data.error) return answer(data, 409);
  return answer({ zodiac: forOwner(data) }, 200);
}
