// What Z1 reads (data model §3.10 "Encryption"): each partner with its birth record opened for the owner, or
// `unavailable` when the key is missing or the record does not open. The ciphertext, key id and page id stay here.
import { answer, dbFailure } from "@/lib/owner-api";
import { lunarOf } from "./chart";
import { open } from "./crypto";

type Stored = { slot: number; enc: string | null; key_id?: string; [field: string]: unknown };
type Snapshot = { page_id: string; partners: Stored[]; [field: string]: unknown };

export function forOwner({ page_id, partners, ...rest }: Snapshot) {
  return {
    ...rest,
    partners: partners.map(({ enc, key_id, ...partner }) => {
      const birth = enc && key_id ? open(Buffer.from(enc.slice(2), "hex"), key_id, page_id, partner.slot) : null; // enc is "\x…" hex
      return { ...partner, birth, unavailable: !!enc && !birth, lunar: birth ? lunarOf(birth) : null };
    }),
  };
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
