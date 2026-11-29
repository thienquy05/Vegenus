import { expect, test } from "@playwright/test";
import { combineChunks, createChunks, stringFromBase64URL, stringToBase64URL } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

// T3.6b review fix 1: a Member signed in with no guest token reads the guest pages through its session. Once the access
// token has expired, the proxy refreshes the session on a guest page load (a server component cannot write cookies), so
// the Member stays on the page instead of being sent to the tap notice. Expiry is forced by back-dating expires_at in the
// session cookie, which is what the client checks before it refreshes. Placeholder data only; the Member is made here
// and removed again.
const PAGE = "00000000-0000-0000-0000-0000000000e2";
const PASSWORD = "placeholder-password-1";
const SESSION = /^(sb-.+-auth-token)(\.\d+)?$/;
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

test("a signed-in Member keeps reading the guest pages after the access token expires", async ({ page, context }, info) => {
  const email = `member-session-${info.project.name}@example.test`;
  await remove(email);
  const { data, error } = await admin().createUser({ email, password: PASSWORD, email_confirm: true, app_metadata: { member: true } });
  expect(error).toBeNull();
  await sql`insert into public.guest_accounts (user_id, page_id, display_name) values (${data.user!.id}, ${PAGE}, '[GUEST_1]')`;
  try {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.107.${Math.floor(Math.random() * 250) + 1}` });
    const login = await page.request.post("/api/account/login", {
      headers: { origin: "http://localhost:3000", "x-vegenus-guest": "1" },
      data: { email, password: PASSWORD, keep: false },
    });
    expect(login.status()).toBe(200);
    await page.goto("/g/home");
    await expect(page).toHaveURL(/\/g\/home$/);

    // Back-date the stored session, as if its hour had passed.
    const jar = (await context.cookies()).filter((c) => SESSION.test(c.name));
    const key = SESSION.exec(jar[0].name)![1];
    const raw = (await combineChunks(key, (name) => jar.find((c) => c.name === name)?.value))!;
    const session = JSON.parse(stringFromBase64URL(raw.slice("base64-".length)));
    const oldAccess = session.access_token;
    session.expires_at = Math.floor(Date.now() / 1000) - 60;
    for (const c of jar) await context.clearCookies({ name: c.name });
    await context.addCookies(createChunks(key, `base64-${stringToBase64URL(JSON.stringify(session))}`).map(({ name, value }) =>
      ({ name, value, domain: jar[0].domain, path: "/", httpOnly: true, sameSite: "Lax" as const })));

    await page.goto("/g/home");
    await expect(page).toHaveURL(/\/g\/home$/);
    const fresh = (await context.cookies()).filter((c) => SESSION.test(c.name));
    const after = (await combineChunks(key, (name) => fresh.find((c) => c.name === name)?.value))!;
    expect(JSON.parse(stringFromBase64URL(after.slice("base64-".length))).access_token).not.toBe(oldAccess);
  } finally {
    await remove(email);
  }
});
