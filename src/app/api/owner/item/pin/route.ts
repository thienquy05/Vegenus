import type { NextRequest } from "next/server";
import { answer, dbFailure, isUuid, isVersion, ownerAuth } from "@/lib/owner-api";

// O4's Move pin (T4.5; `.design/together/MAP.md`): a published pin to a free slot, naming the version read. The
// database checks the owner, the version, the item and the slot; Taken and a stale or ineligible item are two 409s.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const b = await request.json().catch(() => null);
  if (!isUuid(b?.id) || !isVersion(b.expected_version) || !Number.isInteger(b.slot) || b.slot < 0 || b.slot > 39) {
    return answer(null, 400);
  }
  const { data, error } = await auth.rpc("owner_item_move_pin", { item_id: b.id, expected_version: b.expected_version, slot: b.slot });
  if (error) return dbFailure(error);
  if (data === null) return answer({ error: "changed_elsewhere" }, 409);
  if (data.error === "taken") return answer({ error: "taken" }, 409);
  return answer({ version: data.version }, 200);
}
