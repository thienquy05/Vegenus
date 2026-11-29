// The only use of the Supabase secret key (design 7 §3): it bypasses every policy, so only the daily cron route (storage,
// and since T3.6a the removed Members' Auth users), the guest media signer in src/lib/guest.ts, and since T3.6b Member
// sign-up (src/app/api/join/verify/route.ts) and the reset mail (src/lib/member-mail.ts) import this module (src/app/api/cron/storage/route.test.ts fails
// otherwise; owner, 2026-11-26). The client is made per call, so a build
// without the key does not fail at import.
import { createClient } from "@supabase/supabase-js";

const admin = () =>
  createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

// Deletes objects through the Storage API (a direct SQL delete would leave the file behind). Whether each object is
// gone is confirmed by the database afterwards (worker_deletion_done), not by this answer.
// ponytail: the cron route passes at most 500 paths per run; chunk here if that limit grows.
export async function removeObjects(bucket: string, paths: string[]): Promise<boolean> {
  const { error } = await admin().storage.from(bucket).remove(paths);
  return !error;
}

// Signs read URLs for paths a database function has already admitted (guest_media); never for a path from a request.
// Null when Storage fails; a path it cannot sign comes back with a null signedUrl.
export async function signObjects(bucket: string, paths: string[], seconds: number) {
  const { data, error } = await admin().storage.from(bucket).createSignedUrls(paths, seconds);
  return error || !data ? null : data.map((d) => ({ path: d.path, signedUrl: d.signedUrl || null }));
}

// Deletes one Auth user by its exact id (never by address; data model §3.8), as a hard delete. Null when Auth no longer
// has it (deleted now, or not found); otherwise the error's code, or its HTTP status, never its message.
export async function deleteAuthUser(id: string): Promise<string | null> {
  const { error } = await admin().auth.admin.deleteUser(id);
  if (!error || error.code === "user_not_found") return null;
  return error.code ?? `http_${error.status ?? 0}`;
}

// T3.6b phase b (token flow §10.3; parameters checked against the local Auth server 2026-11-28): the Member's Auth user
// with the exact id phase a stored, its email confirmed, the chosen password and the Member mark, which only this key
// can set. Null when created; otherwise the Auth error code (email_exists, weak_password, ...), never its message.
export async function createMember(id: string, email: string, password: string): Promise<string | null> {
  const { error } = await admin().auth.admin.createUser({ id, email, email_confirm: true, password, app_metadata: { member: true } });
  return error ? (error.code ?? `http_${error.status ?? 0}`) : null;
}

// Recovery after a crash between phases b and c: whether Auth has the user with that exact id, marked as a Member (an
// unmarked user is never reused; creating it again then fails). An outage throws.
export async function authUserExists(id: string): Promise<boolean> {
  const { data, error } = await admin().auth.admin.getUserById(id);
  if (error && error.code !== "user_not_found") throw new Error("auth unavailable");
  return data.user?.app_metadata?.member === true;
}

// Only ever for the id a registration recorded (never another user's, data model §3.8).
export async function setMemberPassword(id: string, password: string): Promise<string | null> {
  const { error } = await admin().auth.admin.updateUserById(id, { password });
  return error ? (error.code ?? `http_${error.status ?? 0}`) : null;
}

// Q169: Auth makes the reset token (single use; its lifetime is Auth's OTP expiry) and our server mails our own link.
// Null when Auth has no such user or refuses.
export async function recoveryToken(email: string): Promise<string | null> {
  const { data, error } = await admin().auth.admin.generateLink({ type: "recovery", email });
  return error ? null : (data.properties?.hashed_token ?? null);
}
