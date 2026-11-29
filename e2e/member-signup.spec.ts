import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { axe, checkSizes } from "./owner-checks";

// T3.6b Member screens against the local Supabase stack, real Auth and the real routes. The sign-up and reset links come
// from the second test server (playwright.config.ts, port 3001), whose mail provider call is replaced by
// e2e/mail-sink.mjs: each mail lands in a local file, nothing is sent. The first server (port 3000) has no mail set up
// (Q37). Each browser project uses its own page and owner (signup-<project>, page f4/f5 from e2e/global-setup.ts).
// Placeholder data only; every address is made up here and its Member is removed again.
const PAGES = { chromium: "00000000-0000-0000-0000-0000000000f4", webkit: "00000000-0000-0000-0000-0000000000f5" };
const MAIL = process.env.VEGENUS_MAIL_SERVER!;
const PASSWORD = "placeholder-password-1";
const sql = postgres(process.env.SUPABASE_DB_URL ?? "", { max: 1 });
const ip = () => `198.51.108.${Math.floor(Math.random() * 250) + 1}`;
const made: string[] = [];
const address = (project: string) => {
  const email = `signup-${project}-${randomBytes(4).toString("hex")}@example.test`;
  made.push(email);
  return email;
};

test.afterAll(async () => {
  for (const email of made) {
    for (const { id } of await sql`select id from auth.users where email = ${email}`) {
      const [account] = await sql`select page_id from public.guest_accounts where user_id = ${id}`;
      if (account) await sql`insert into public.auth_deletion_outbox (user_id, page_id, source) values (${id}, ${account.page_id}, 'member') on conflict do nothing`;
      await sql`delete from public.guest_accounts where user_id = ${id}`;
      await sql`delete from public.auth_deletion_outbox where user_id = ${id}`;
      await sql`delete from auth.users where id = ${id}`;
    }
  }
  await sql.end();
});

// The newest mail to this address, waited for (it is sent after the answer).
async function mailTo(email: string, path: string) {
  let link = "";
  await expect
    .poll(() => {
      const lines = (() => {
        try {
          return readFileSync(process.env.VEGENUS_MAIL_SINK!, "utf8").trim().split("\n");
        } catch {
          return [];
        }
      })();
      const mail = lines.map((l) => JSON.parse(l)).filter((m) => m.to?.[0] === email).at(-1);
      link = mail?.text.match(new RegExp(`${MAIL}${path}#[A-Za-z0-9_-]+`))?.[0] ?? "";
      return link;
    }, { timeout: 15_000 })
    .not.toBe("");
  return link;
}

async function ownerCode(page: Page, project: string) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto(`${MAIL}/login`);
  await page.getByLabel("Email").fill(`owner-signup-${project}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page).toHaveURL(`${MAIL}/app`);
  const res = await page.request.post(`${MAIL}/api/owner/invites`, { headers: { origin: MAIL }, data: { label: null, expires_in_days: 7 } });
  expect(res.status()).toBe(200);
  return (await res.json()).code as string;
}
const openMenuItem = async (page: Page, name: string) => {
  await page.locator("#guest-menu").click();
  await page.locator("#guest-nav").getByRole("button", { name }).click();
  await expect(page.locator("#auth-sheet")).toBeVisible();
};
// A Member made directly, as sign-up would leave it.
async function member(email: string, project: keyof typeof PAGES) {
  const created = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: process.env.SUPABASE_SECRET_KEY!, authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true, app_metadata: { member: true } }),
  }).then((r) => r.json());
  await sql`insert into public.guest_accounts (user_id, page_id, display_name) values (${created.id}, ${PAGES[project]}, '[GUEST_1]')`;
  return created.id as string;
}
const authCookies = async (context: BrowserContext) => (await context.cookies()).filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));

test("sign-up end to end: code, account, the emailed link, consent, signed in with Account, then sign out", async ({ page, browser }, info) => {
  const project = info.project.name as keyof typeof PAGES;
  const email = address(project);
  const code = await ownerCode(page, project);

  // A token guest opens the page and signs up through the in-page sheets (G21, G22, G23).
  const guest = await browser.newContext({ ...info.project.use, extraHTTPHeaders: { "x-forwarded-for": ip() } });
  const g = await guest.newPage();
  // A returning guest who chose B Cosmic on this device (no first-visit theme prompt); G24 must use it.
  await g.addInitScript(() => localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "b_cosmic" })));
  await g.goto(`${MAIL}/g#${process.env[`E2E_SIGNUP_TOKEN_${project.toUpperCase()}`]}`);
  await expect(g).toHaveURL(`${MAIL}/g/home`);
  await openMenuItem(g, "Sign in");
  await axe(g, "G25 sheet");
  await g.getByRole("button", { name: "I have an invite code" }).click();
  await g.locator("#auth-code").fill(code.toLowerCase());
  await g.getByRole("button", { name: "Continue" }).click();
  await expect(g.locator("#auth-title")).toHaveText("Create your account");
  await g.locator("#auth-reg-email").fill(email);
  await g.locator("#auth-reg-name").fill("[GUEST_1]");
  await g.getByRole("button", { name: "Continue" }).click();
  await expect(g.locator("#auth-title")).toHaveText("Check your email");
  await expect(g.locator("#auth-sent")).toContainText(email);
  await expect(g.locator("#auth-hint")).toHaveText("Please wait before sending again.");
  await axe(g, "G23 sheet");

  // G24 from the mail: the fragment leaves the address bar, the form waits for the person, Confirm signs in.
  const link = await mailTo(email, "/join/verify");
  // Review 13: the first open answers a newer notice than this tab's (as after a deploy), so Confirm waits for Reload;
  // a real reload brings the same link back and the current notice asks to tick again with an empty password.
  let opens = 0;
  await g.route("**/api/join/verify/open", async (route) => {
    const response = await route.fetch();
    if (opens++) return route.fulfill({ response });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, consent_version: body.consent_version + 1 } });
  });
  await g.goto(link);
  await expect(g.locator("#join-reload")).toBeVisible();
  await g.locator("#join-password").fill(PASSWORD);
  await expect(g.getByRole("button", { name: "Confirm" })).toHaveAttribute("aria-disabled", "true");
  await g.locator("#join-reload").click();
  await expect(g.locator("#join-consent-error")).toHaveText("We've updated the privacy notice. Please tick again.");
  expect(opens).toBe(2);
  await expect(g.locator("#join-password")).toHaveValue("");
  await expect(g.locator("#join-reload")).toHaveCount(0);
  await g.unroute("**/api/join/verify/open");
  await expect(g.locator("#join-name")).toHaveText("[GUEST_1]");
  expect(g.url()).toBe(`${MAIL}/join/verify`);
  expect(await g.evaluate(() => document.documentElement.dataset.theme)).toBe("b_cosmic"); // the guest's choice on this device
  await checkSizes(g, "G24");
  await g.locator("#join-password").fill(PASSWORD);
  await g.getByRole("button", { name: "Confirm" }).click();
  await expect(g.locator("#join-consent-error")).toHaveText("Tick the box to create your account.");
  await g.locator("#join-consent").check();
  await g.getByRole("button", { name: "Confirm" }).click();
  await expect(g.getByText("You’re in. Welcome.")).toBeVisible();
  const [row] = await sql`select g.display_name, p.updates from public.guest_accounts g join auth.users u on u.id = g.user_id
    left join public.email_prefs p on p.user_id = g.user_id where u.email = ${email}`;
  expect(row.display_name).toBe("[GUEST_1]");
  expect(row.updates ?? false).toBe(false); // account consent alone: updates off
  // The verification sign-in is session-only.
  expect((await authCookies(guest)).every((c) => c.expires === -1)).toBe(true);
  await g.getByRole("link", { name: "Continue to the page" }).click();
  await expect(g).toHaveURL(`${MAIL}/g/home`);
  await g.locator("#guest-menu").click();
  await expect(g.locator("#guest-nav")).toContainText("Account");
  await g.locator("#guest-nav").getByRole("button", { name: "Account" }).click();
  await expect(g.locator("#auth-name")).toHaveText("[GUEST_1]");
  await g.getByRole("button", { name: "Sign out" }).click();
  // The token guest keeps reading, signed out, and is told so (review 2).
  await expect(g.locator("#guest-said")).toHaveText("You’re signed out.");
  await expect(g.locator("#guest-menu")).toBeVisible();
  await g.locator("#guest-menu").click();
  await expect(g.locator("#guest-nav")).toContainText("Sign in");
  expect(await authCookies(guest)).toEqual([]);
  await guest.close();
});

test("/signin with and without Keep me signed in: cookie lifetimes and the session_keep row; reset through the emailed link", async ({ page, browser }, info) => {
  const project = info.project.name as keyof typeof PAGES;
  const email = address(project);
  const id = await member(email, project);
  const keptRows = async () => (await sql`select count(*)::int as n from public.session_keep where user_id = ${id}`)[0].n;

  const signIn = async (keep: boolean) => {
    const context = await browser.newContext({ ...info.project.use, extraHTTPHeaders: { "x-forwarded-for": ip() } });
    const p = await context.newPage();
    await p.addInitScript(() => localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy" }))); // no theme prompt
    await p.goto(`${MAIL}/signin`);
    await expect(p.locator("h1")).toHaveText("Sign in");
    await p.locator("#auth-email").fill(email);
    await p.locator("#auth-password").fill(PASSWORD);
    if (keep) await p.locator("#auth-keep").check();
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(p).toHaveURL(`${MAIL}/g/home`); // straight to the page, no Continue step
    await expect(p.locator("#guest-said")).toHaveText("You’re signed in."); // review 2
    // No guest token in this browser: the page is read as the Member's own, not G-E1 (re-review 8).
    await expect(p.locator("#guest-menu")).toBeVisible();
    await expect(p.getByRole("heading", { name: "Open the page" })).toHaveCount(0);
    return { context, p };
  };

  // Unticked: session cookies (no expiry), no vegenus_keep, no row.
  const plain = await signIn(false);
  expect((await authCookies(plain.context)).length).toBeGreaterThan(0);
  expect((await authCookies(plain.context)).every((c) => c.expires === -1)).toBe(true);
  expect((await plain.context.cookies()).some((c) => c.name === "vegenus_keep")).toBe(false);
  expect(await keptRows()).toBe(0);
  await plain.context.close();

  // Ticked: 30 days from sign-in, vegenus_keep names the session, and the row with its consent (privacy §8 test 3).
  const kept = await signIn(true);
  const days = (c: { expires: number }) => (c.expires * 1000 - Date.now()) / 86_400_000;
  for (const c of await authCookies(kept.context)) expect(days(c)).toBeGreaterThan(29.9);
  const keepCookie = (await kept.context.cookies()).find((c) => c.name === "vegenus_keep");
  expect(keepCookie && days(keepCookie)).toBeGreaterThan(29.9);
  const [row] = await sql`select consent_version, expires_at from public.session_keep where user_id = ${id}`;
  expect(row.consent_version).toBeGreaterThan(0);
  expect((row.expires_at.getTime() - Date.now()) / 86_400_000).toBeGreaterThan(29.9);
  // Sign out through the Account sheet: the row and both cookies go.
  await openMenuItem(kept.p, "Account");
  await kept.p.getByRole("button", { name: "Sign out" }).click();
  await expect(kept.p).toHaveURL(`${MAIL}/g`); // no token: the entry selector
  await expect(kept.p.locator("#guest-said")).toHaveText("You’re signed out."); // said there too (re-review 8)
  expect(await authCookies(kept.context)).toEqual([]);
  expect((await kept.context.cookies()).some((c) => c.name === "vegenus_keep")).toBe(false);
  expect(await keptRows()).toBe(0);
  await kept.context.close();

  // Forgot, the emailed reset link, a new password, signed in.
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto(`${MAIL}/signin?mode=forgot`);
  await page.locator("#auth-forgot-email").fill(email);
  await page.getByRole("button", { name: "Send a link" }).click();
  await expect(page.locator("#auth-status")).toHaveText("If that address has an account, we sent a link.");
  const link = await mailTo(email, "/signin/reset");
  await page.goto(link);
  await expect(page).toHaveURL(`${MAIL}/signin/reset`); // the fragment is cleared once the page has read it
  await checkSizes(page, "reset");
  await page.locator("#reset-password").fill("placeholder-password-2");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByText("Your password has been changed. You’re signed in.")).toBeVisible();
  await page.getByRole("link", { name: "Continue to the page" }).click();
  await expect(page).toHaveURL(`${MAIL}/g/home`);
  // The link was single use.
  await page.goto(link);
  await page.locator("#reset-password").fill("placeholder-password-3");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByText("This link can’t be used any more.")).toBeVisible();
});

// Review 5: access after signing in and out, by visibility, and a visit run from memory.
test("access after sign-in and sign-out: Published, Private, and a memory-only visit", async ({ browser }, info) => {
  const project = info.project.name as keyof typeof PAGES;
  const email = address(project);
  await member(email, project);
  const name = `signup-${project}`;
  const fresh = async () => {
    const context = await browser.newContext({ ...info.project.use, extraHTTPHeaders: { "x-forwarded-for": ip() } });
    const p = await context.newPage();
    await p.addInitScript(() => localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy" })));
    return { context, p };
  };
  const signIn = async (p: Page, lands = "/g/home") => {
    await p.goto(`${MAIL}/signin`);
    await p.locator("#auth-email").fill(email);
    await p.locator("#auth-password").fill(PASSWORD);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(p).toHaveURL(`${MAIL}${lands}`);
  };
  const signOut = async (p: Page) => {
    await openMenuItem(p, "Account");
    await p.getByRole("button", { name: "Sign out" }).click();
  };
  try {
    // Published: the page stays open at its address, before and after the Member signs out; the Member's own reading
    // under /g has no token, so it ends at the entry selector.
    await sql`update public.pages set visibility = 'published', vanity_name = ${name} where id = ${PAGES[project]}`;
    const pub = await fresh();
    await signIn(pub.p);
    await pub.p.goto(`${MAIL}/p/${name}`);
    await expect(pub.p.locator("#guest-menu")).toBeVisible();
    await pub.p.goto(`${MAIL}/g/home`);
    await signOut(pub.p);
    await expect(pub.p).toHaveURL(`${MAIL}/g`);
    await pub.p.goto(`${MAIL}/p/${name}`);
    await expect(pub.p.locator("#guest-menu")).toBeVisible();
    await pub.p.locator("#guest-menu").click();
    await expect(pub.p.locator("#guest-nav")).toContainText("Sign in");
    await pub.context.close();

    // Private: the page is open to nobody but the owner, Members included, so the built entry rules apply: the
    // signed-in Member lands on G-E1.
    await sql`update public.pages set visibility = 'private' where id = ${PAGES[project]}`;
    const priv = await fresh();
    await signIn(priv.p, "/g");
    await expect(priv.p.getByRole("main")).toHaveText(/^Open the page\s*Tap the tag or scan the QR code to see this page\.$/);
    await priv.context.close();
  } finally {
    await sql`update public.pages set visibility = 'token_only' where id = ${PAGES[project]}`;
  }

  // A visit run from memory (cookies blocked, E30): the sign-in cookie could not be kept either, so no sign-in is sent
  // (no session, no session_keep row) and the sheet says why.
  const mem = await fresh();
  let logins = 0;
  mem.p.on("request", (r) => r.url().endsWith("/api/account/login") && logins++);
  for (const path of ["**/api/guest/session", "**/api/account/login"]) {
    await mem.p.route(path, async (route) => {
      const response = await route.fetch();
      await mem.context.clearCookies(); // route.fetch() stores cookies in this context itself
      const headers = { ...response.headers() };
      delete headers["set-cookie"];
      await route.fulfill({ response, headers });
    });
  }
  const token = process.env[`E2E_SIGNUP_TOKEN_${project.toUpperCase()}`];
  await mem.p.goto(`${MAIL}/g#${token}`);
  await expect(mem.p.getByText("This visit won’t be remembered. Tap the tag again next time.")).toBeVisible();
  await openMenuItem(mem.p, "Sign in");
  // T3.7: said before the form, and Sign in is held (the fields are read-only).
  await expect(mem.p.locator("#auth-blocked")).toHaveText("Signing in needs cookies, which this browser blocks. You can keep reading without signing in.");
  const signInButton = mem.p.locator("#auth-sheet").getByRole("button", { name: "Sign in", exact: true });
  await expect(signInButton).toHaveAttribute("aria-disabled", "true");
  await signInButton.dispatchEvent("click"); // Playwright refuses to press a held (aria-disabled) button
  expect(logins).toBe(0);
  expect(mem.p.url()).toBe(`${MAIL}/g#${token}`);
  expect(await authCookies(mem.context)).toEqual([]);
  await mem.context.close();
});

test("email not available: forgot and sign-up say so; the standalone pages pass axe and reflow", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto("/signin");
  await checkSizes(page, "/signin");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.locator("#auth-forgot-email").fill("nobody@example.test");
  await page.getByRole("button", { name: "Send a link" }).click();
  await expect(page.locator("#auth-status")).toHaveText("Email isn’t available yet, so we can’t send a reset link.");
  await expect(page.getByRole("button", { name: "Send a link" })).toHaveAttribute("aria-disabled", "true");

  // G22 on a page while mail is off: the register route refuses before anything is reserved.
  const res = await page.request.post("/api/join/register", {
    headers: { origin: "http://localhost:3000", "x-vegenus-guest": "1" },
    data: { code: "ABCDE-FGHJK", email: "nobody@example.test", display_name: null, lang: "en" },
  });
  expect([res.status(), await res.json()]).toEqual([503, { error: "email_unavailable" }]);

  await page.goto("/join/verify");
  await expect(page.getByText("This link can’t be used any more. Start again with your code.")).toBeVisible();
  await checkSizes(page, "/join/verify gone");

  // T3.7 mail landings: neutral, one button, nothing posted on open.
  let writes = 0;
  page.on("request", (r) => /\/api\/(subscribe\/confirm|unsubscribe)$/.test(new URL(r.url()).pathname) && writes++);
  for (const [path, label] of [["/subscribe/confirm", "Confirm"], ["/unsubscribe", "Unsubscribe"]] as const) {
    await page.goto(`${path}#placeholder-secret`);
    await expect(page.locator("#mail-action")).toHaveText(label);
    expect(page.url()).toBe(`http://localhost:3000${path}`);
    await checkSizes(page, path);
  }
  expect(writes).toBe(0);
});
