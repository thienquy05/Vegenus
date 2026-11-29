import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import postgres from "postgres";

const E2E_PAGE = "00000000-0000-0000-0000-0000000000e2";
const E2E_PAGE_B = "00000000-0000-0000-0000-0000000000e3";
const ROTATION_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000e4";
const ROTATION_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000e5";
const VISIBILITY_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000e6";
const VISIBILITY_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000e7";
const HOME_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000e8";
const HOME_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000e9";
const USAGE_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000ea";
const USAGE_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000eb";
const SHARE_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000ec";
const SHARE_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000ed";
const WORDING_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000ee";
const WORDING_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000ef";
const EMAIL_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000f0";
const EMAIL_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000f1";
const MEMBERS_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000f2";
const MEMBERS_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000f3";
const SIGNUP_PAGE_CHROMIUM = "00000000-0000-0000-0000-0000000000f4";
const SIGNUP_PAGE_WEBKIT = "00000000-0000-0000-0000-0000000000f5";

// Local Supabase only (playwright.config.ts): synthetic owner accounts, a clean login limiter, and a
// per-run password for vegenus_server, which the migration creates without login (design 3 §3.9).
export default async function globalSetup() {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_DB_URL, VEGENUS_SERVER_DB_PASSWORD } = process.env;
  if (!SUPABASE_DB_URL) return; // no local stack (a11y job): the owner-auth spec is not run there

  const sql = postgres(SUPABASE_DB_URL, { max: 1 });
  // ALTER ROLE takes no bind parameters, so Postgres quotes the value itself (%L).
  const [{ stmt }] = await sql`select format('alter role vegenus_server login password %L', ${VEGENUS_SERVER_DB_PASSWORD!}::text) as stmt`;
  await sql.unsafe(stmt);
  await sql`truncate public.rate_limit_hits`;

  // T1.5a: two live Token-only pages, each with a random guest token for this run (only hashes are stored).
  // The second page enables a different section, so a test can tell which token opened the guest home.
  for (const [id, env, section] of [
    [E2E_PAGE, "E2E_GUEST_TOKEN", "memories"],
    [E2E_PAGE_B, "E2E_GUEST_TOKEN_B", "zodiac"],
  ]) {
    const token = randomBytes(32).toString("base64url");
    process.env[env] = token;
    await sql`delete from public.pages where id = ${id}`;
    // Finished setups (T2.1b): names and setup_completed_at, so their owners see the done dashboard.
    await sql`insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at, setup_completed_at, label_a, label_b)
      values (${id}, 'a_dreamy', 'en', 'token_only', 'UTC', now(), now(), 'Partner A', 'Partner B')`;
    await sql`update public.page_sections set enabled = true where page_id = ${id} and section in ('home', ${section})`;
    // T3.1c: the first page also shows Together (G4).
    if (id === E2E_PAGE) await sql`update public.page_sections set enabled = true where page_id = ${id} and section = 'together'`;
    await sql`insert into public.guest_tokens (page_id, version, token_hash, request_id)
      values (${id}, 1, sha256(convert_to(${token}, 'UTF8')), gen_random_uuid())`;
  }

  // Closed registration: accounts exist only because the owner (here: this setup) creates them.
  const admin = createClient(SUPABASE_URL!, SUPABASE_SECRET_KEY!).auth.admin;
  for (const name of ["chromium", "webkit", "chromium-limited", "webkit-limited", "visibility-chromium", "visibility-webkit", "setup-chromium", "setup-webkit", "home-chromium", "home-webkit", "usage-chromium", "usage-webkit", "share-chromium", "share-webkit", "wording-chromium", "wording-webkit", "email-chromium", "email-webkit", "members-chromium", "members-webkit", "signup-chromium", "signup-webkit"]) {
    const { error } = await admin.createUser({
      email: `owner-${name}@example.test`,
      password: "placeholder-password-1",
      email_confirm: true,
    });
    if (error && error.code !== "email_exists") throw error;
  }
  // T3.6a: one guest account per members project, made a Member of its page by e2e/owner-members.spec.ts. A Member row
  // goes only through the Auth cleanup outbox (data model §3.8): a leftover one is enqueued before its page is deleted,
  // and the guest's cleanup rows are cleared so the id can be a Member again (the daily job never ran for it here).
  for (const name of ["chromium", "webkit"]) {
    const { error } = await admin.createUser({ email: `member-${name}@example.test`, password: "placeholder-password-1", email_confirm: true });
    if (error && error.code !== "email_exists") throw error;
  }
  await sql`insert into public.auth_deletion_outbox (user_id, page_id, source)
    select user_id, page_id, 'member' from public.guest_accounts where page_id in (${MEMBERS_PAGE_CHROMIUM}, ${MEMBERS_PAGE_WEBKIT}, ${SIGNUP_PAGE_CHROMIUM}, ${SIGNUP_PAGE_WEBKIT})
    on conflict do nothing`;
  await sql`delete from public.guest_accounts where page_id in (${MEMBERS_PAGE_CHROMIUM}, ${MEMBERS_PAGE_WEBKIT}, ${SIGNUP_PAGE_CHROMIUM}, ${SIGNUP_PAGE_WEBKIT})`;
  // T3.6b: Members made by e2e/member-signup.spec.ts in an earlier run that stopped before its own cleanup.
  for (const { id } of await sql`select id from auth.users where email like 'signup-%@example.test'`) {
    await sql`delete from public.auth_deletion_outbox where user_id = ${id}`;
    await admin.deleteUser(id);
  }
  await sql`delete from public.auth_deletion_outbox where user_id in (select id from auth.users where email like 'member-%@example.test')`;
  // Page creation needs the admin-set mark (security gate, Phase 2), also on accounts left from an earlier run.
  await sql`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"page_creator": true}'::jsonb
    where email like 'owner-%@example.test'`;

  // T1.5b: one live Token-only page per browser project, owned by that project's owner, with no token
  // yet; e2e/token-rotation.spec.ts creates and rotates its tokens. T1.5c: a second set for
  // e2e/page-visibility.spec.ts, with its own owners, so making a page Private never breaks a rotation test.
  // T2.4: a third set for e2e/owner-home.spec.ts, since a page has one Home. T2.5b: a fourth for
  // e2e/owner-usage.spec.ts, whose storage budget it changes. T2.6b: a fifth for e2e/owner-share.spec.ts, whose links,
  // visibility and sections the O8 and O9 screens change. T3.8b: a sixth for e2e/owner-wording.spec.ts, whose wording
  // it publishes (each run recreates the page, which seeds the examples again). T3.10: a seventh for
  // e2e/owner-email.spec.ts, whose email settings it saves (recreating the page drops them). T3.6a: an eighth for
  // e2e/owner-members.spec.ts, whose invite codes and Member it changes.
  for (const [id, name] of [
    [ROTATION_PAGE_CHROMIUM, "chromium"],
    [ROTATION_PAGE_WEBKIT, "webkit"],
    [VISIBILITY_PAGE_CHROMIUM, "visibility-chromium"],
    [VISIBILITY_PAGE_WEBKIT, "visibility-webkit"],
    [HOME_PAGE_CHROMIUM, "home-chromium"],
    [HOME_PAGE_WEBKIT, "home-webkit"],
    [USAGE_PAGE_CHROMIUM, "usage-chromium"],
    [USAGE_PAGE_WEBKIT, "usage-webkit"],
    [SHARE_PAGE_CHROMIUM, "share-chromium"],
    [SHARE_PAGE_WEBKIT, "share-webkit"],
    [WORDING_PAGE_CHROMIUM, "wording-chromium"],
    [WORDING_PAGE_WEBKIT, "wording-webkit"],
    [EMAIL_PAGE_CHROMIUM, "email-chromium"],
    [EMAIL_PAGE_WEBKIT, "email-webkit"],
    [MEMBERS_PAGE_CHROMIUM, "members-chromium"],
    [MEMBERS_PAGE_WEBKIT, "members-webkit"],
    [SIGNUP_PAGE_CHROMIUM, "signup-chromium"],
    [SIGNUP_PAGE_WEBKIT, "signup-webkit"],
  ]) {
    await sql`delete from public.pages where id = ${id}`;
    await sql`insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at, setup_completed_at, label_a, label_b)
      values (${id}, 'a_dreamy', 'en', 'token_only', 'UTC', now(), now(), 'Partner A', 'Partner B')`;
    await sql`update public.page_sections set enabled = true where page_id = ${id} and section = 'home'`;
    await sql`insert into public.memberships (page_id, user_id, role)
      select ${id}, u.id, 'owner' from auth.users u where u.email = ${`owner-${name}@example.test`}`;
  }
  // T3.6b: e2e/member-signup.spec.ts signs a guest up on its page by the in-page sheets, so that page also has Wishes
  // and a guest token for this run (only its hash is stored).
  for (const [id, env] of [[SIGNUP_PAGE_CHROMIUM, "E2E_SIGNUP_TOKEN_CHROMIUM"], [SIGNUP_PAGE_WEBKIT, "E2E_SIGNUP_TOKEN_WEBKIT"]]) {
    const token = randomBytes(32).toString("base64url");
    process.env[env] = token;
    await sql`update public.page_sections set enabled = true where page_id = ${id} and section = 'guestbook'`;
    await sql`insert into public.guest_tokens (page_id, version, token_hash, request_id)
      values (${id}, 1, sha256(convert_to(${token}, 'UTF8')), gen_random_uuid())`;
  }
  // Each run deletes and recreates its pages, which retires their addresses forever (retired_vanity_names); on this
  // local test database only, start each run with none, so the specs can publish their fixed addresses again.
  await sql`truncate public.retired_vanity_names`;
  await sql.end();

  // Teardown: back to the migration's state (roles outlive `supabase db reset`; the schema lint checks it).
  return async () => {
    const sql = postgres(SUPABASE_DB_URL, { max: 1 });
    await sql`alter role vegenus_server nologin password null`;
    await sql.end();
  };
}
