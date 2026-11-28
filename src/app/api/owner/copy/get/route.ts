import type { NextRequest } from "next/server";
import { answer, dbFailure, ownerAuth } from "@/lib/owner-api";

// O18's read (T3.8b; data model §3.12): every key with its rules and examples, every field's draft, published text
// and version, the page's draft and published revisions, default language and partner names. Before Finish the
// wizard owns the wording (409).
export async function POST(request: NextRequest) {
  const auth = await ownerAuth(request);
  if (auth instanceof Response) return auth;
  const { data, error } = await auth.rpc("owner_copy_get");
  if (error?.code === "55000") return answer({ error: "setup_not_finished" }, 409);
  if (error) return dbFailure(error);
  return answer({ copy: data }, 200);
}
