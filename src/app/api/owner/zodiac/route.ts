import type { NextRequest } from "next/server";
import { answer, dbFailure, isUuid, isVersion, ownerAuth } from "@/lib/owner-api";
import { checkName } from "@/lib/setup";
import { CALC_VERSION, chart, narrowing, validBirth } from "@/lib/zodiac/chart";
import { seal } from "@/lib/zodiac/crypto";
import { sky } from "@/lib/zodiac/sky";
import { zodiacAnswer } from "@/lib/zodiac/owner";

// Z1's save for one partner (data model §3.10 "Encryption"; PRD E40). The birth field picks the mode: absent keeps the
// stored record, null clears it with every computed value (withdrawal), an object sets it. A set is validated, sealed
// for the owner's page and slot and its chart computed here, so the database stores only ciphertext and values. A
// missing key stores nothing (503). show_details and hide_animal are the guest choices (T3.9b); the narrowing count is
// stored for Publish's 14-day check. Nothing here logs the request or the record.
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const body = (await request.json().catch(() => null)) ?? {};
  const { slot, base_version, label, show_details, hide_animal, request_id } = body;
  if ((slot !== 1 && slot !== 2) || !(base_version === null || isVersion(base_version)) || !isUuid(request_id) || typeof label !== "string"
    || typeof show_details !== "boolean" || typeof hide_animal !== "boolean") {
    return answer(null, 400);
  }
  const name = checkName(label);
  if (name.error) return answer({ error: "invalid_name", reason: name.error }, 400);
  const mode = !Object.hasOwn(body, "birth") ? "keep" : body.birth === null ? "clear" : "set";
  const birth = mode === "set" ? validBirth(body.birth) : null;
  if (mode === "set" && !birth) return answer({ error: "invalid_birth" }, 400);

  let page: string | null = null;
  let record = null;
  if (birth) {
    const read = await auth.rpc("owner_zodiac");
    if (read.error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
    if (read.error) return dbFailure(read.error);
    page = read.data.page_id as string;
    const sealed = seal(birth, page, slot);
    if (!sealed) return answer({ error: "birth_key_missing" }, 503);
    record = {
      enc: `\\x${sealed.data.toString("hex")}`,
      key_id: sealed.keyId,
      has_time: birth.time !== undefined,
      has_place: birth.place !== undefined,
      calc_version: CALC_VERSION,
      narrowing: narrowing(birth, false),
      ...chart(birth),
      birth_sky: sky(birth), // T4.4: the sky at birth (Q50), shown to guests only with details, after Publish
    };
  }

  return zodiacAnswer(
    await auth.rpc("owner_save_partner", { page, slot, base_version, label: name.value, mode, birth: record, show_details, hide_animal, request_id }),
  );
}
