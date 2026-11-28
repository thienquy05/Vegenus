import type { NextRequest } from "next/server";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O18's publish (T3.8b; data model §3.12): every draft at once, naming the draft revision the screen read. Refused
// when another session saved since (conflict) or the default language would be incomplete; another language may go
// out incomplete and then stops being offered (the answer lists the offered languages).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const rev = (await request.json().catch(() => null))?.expected_draft_rev;
  if (!Number.isInteger(rev) || rev < 0 || rev > 2 ** 31 - 1) return answer(null, 400);
  const { data, error } = await auth.rpc("owner_copy_publish", { expected_draft_rev: rev });
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  const { status, ...published } = data;
  if (status !== "published") return answer({ error: status }, 409);
  return answer({ published }, 200);
}
