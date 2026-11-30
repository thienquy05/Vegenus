import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

// Phase 3 security gate: the database treats a Member's Auth email as its proven address (digests, unsubscribe links,
// the join address check, reset mail), so the Auth API must not move that email to an address nobody confirmed. A
// signed-in Member asks Auth itself for the change, with the public key, as any browser could. Observed on the local
// Auth (enable_confirmations = false, double_confirm_changes = true): the change waits for a confirmation link and the
// address stays (the local stack has no mail server, so the send of that link fails). Hosted Auth must keep "Secure
// email change" on (checked at Phase 6). Placeholder data only; the Member is made here and removed again.
const PAGE = "00000000-0000-0000-0000-0000000000e2";
const PASSWORD = "placeholder-password-1";
const sql = postgres(process.env.SUPABASE_DB_URL ?? "", { max: 1 });
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!).auth.admin;

async function remove(email: string) {
  for (const { id } of await sql`select id from auth.users where email = ${email}`) {
    await sql`insert into public.auth_deletion_outbox (user_id, page_id, source) values (${id}, ${PAGE}, 'member') on conflict do nothing`;
    await sql`delete from public.guest_accounts where user_id = ${id}`;
    await sql`delete from public.auth_deletion_outbox where user_id = ${id}`;
    await admin().deleteUser(id);
  }
}

test.afterAll(async () => {
  await sql.end();
});

test("a Member cannot move its Auth email to an unconfirmed address", async ({}, info) => {
  const email = `member-email-${info.project.name}@example.test`;
  const other = `member-email-new-${info.project.name}@example.test`;
  await remove(email);
  await remove(other);
  const { data, error } = await admin().createUser({ email, password: PASSWORD, email_confirm: true, app_metadata: { member: true } });
  expect(error).toBeNull();
  const id = data.user!.id;
  await sql`insert into public.guest_accounts (user_id, page_id, display_name) values (${id}, ${PAGE}, '[GUEST_1]')`;
  try {
    const auth = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } }).auth;
    expect((await auth.signInWithPassword({ email, password: PASSWORD })).error).toBeNull();
    // Auth must take its confirmation path: a pending change, or (no mail server in the local stack) the failed send of
    // the confirmation mail. Any other answer (an expired session, a refusal) would make this test pass by accident.
    const asked = await auth.updateUser({ email: other });
    expect(asked.data.user?.new_email === other || /sending email change email/i.test(asked.error?.message ?? "")).toBe(true);
    const [row] = await sql`select email from auth.users where id = ${id}`;
    expect(row.email).toBe(email);
  } finally {
    await remove(email);
    await remove(other);
  }
});
