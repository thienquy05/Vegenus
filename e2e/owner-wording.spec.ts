import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { checkSizes } from "./owner-checks";

// O18 Wording against the local Supabase stack and the real copy routes (editable wording §4; T3.8b). Each browser
// project signs in as its own owner (owner-wording-<project>, page ee/ef from e2e/global-setup.ts, recreated with the
// seeded examples each run): Settings opens O18, a field saves on Enter, Publish goes out, and a visitor reads the new
// greeting on the Published page. The owner-area accessibility checks run here (owner-checks.ts), not in a *.a11y.ts
// file, because the a11y CI job has no Supabase. Placeholder data only.
const PAGES = { chromium: "00000000-0000-0000-0000-0000000000ee", webkit: "00000000-0000-0000-0000-0000000000ef" };
const sql = postgres(process.env.SUPABASE_DB_URL ?? "", { max: 1 });
const ip = () => `198.51.104.${Math.floor(Math.random() * 250) + 1}`;

test.afterAll(async () => {
  await sql.end();
});

async function signIn(page: Page, project: string) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto("/login");
  await page.getByLabel("Email").fill(`owner-wording-${project}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("placeholder-password-1");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL("/app");
}
const field = (page: Page, id: string) => page.locator(`[id="${id}"]`);

test("the owner opens Wording from Settings, saves a field, publishes, and a visitor reads the new greeting", async ({ page, browser }, info) => {
  test.slow(); // the long O18 form checked at four sizes twice, then a guest visit: past 30 s on a CI WebKit runner (PR #124)
  const project = info.project.name as keyof typeof PAGES;
  const id = PAGES[project];
  const vanity = `wording-${project}`;
  const blocked: string[] = [];
  page.on("console", (message) => message.type() === "error" && blocked.push(message.text()));
  await signIn(page, project);
  await page.locator("#settings-change").click();
  await page.locator("#settings-wording-open").click();
  await expect(page.locator("#wording-title")).toBeFocused();
  await expect(page.locator("#wording-progress-en")).toContainText("27 of 27 saved");
  await expect(page.locator("#wording-publish")).toHaveAttribute("aria-disabled", "true");
  await checkSizes(page, "O18 fresh after setup");

  const greeting = field(page, "home.greeting-en");
  await greeting.fill("Come in, {partner_a} and {partner_b} are glad you are here.");
  await greeting.press("Enter");
  await expect(field(page, "home.greeting-en-status")).toContainText("Draft saved");
  await expect(page.locator("#wording-draft-status")).toContainText("Saved drafts to publish");
  await field(page, "home.scrollCue-vi-clear").click();
  await expect(field(page, "home.scrollCue-vi-status")).toContainText("Draft saved");
  await expect(page.locator("#wording-progress-vi")).toContainText("26 of 27 saved");
  await checkSizes(page, "O18 with saved drafts");

  // Vietnamese is incomplete, so Publish asks first.
  await page.locator("#wording-publish").click();
  await expect(page.locator("#wording-dialog-cancel")).toBeFocused();
  await page.locator("#wording-dialog-act").click();
  await expect(page.locator("#wording-feedback")).toContainText("Wording published.");
  await expect(page.locator("#wording-progress-vi")).toContainText("Unavailable to guests");
  const [row] = await sql`select published_text from public.page_copy where page_id = ${id} and key = 'home.greeting' and lang = 'en'`;
  expect(row.published_text).toBe("Come in, {partner_a} and {partner_b} are glad you are here.");

  // Settings' link opens O18 on a language: its empty fields, the first focused.
  await page.goto("/app/wording?lang=vi");
  await expect(field(page, "home.scrollCue-vi")).toBeFocused();
  await expect(page.locator("#wording-filter")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#wording-back").click();
  await expect(page.locator("#settings-title")).toBeVisible();
  await expect(page).toHaveURL("/app"); // a reload must not reopen O18
  expect(blocked).toEqual([]);

  await sql`update public.pages set visibility = 'published', vanity_name = ${vanity} where id = ${id}`;
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip() } });
  await ctx.addInitScript(() => localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "a_dreamy", lang: "en" })));
  const guest = await ctx.newPage();
  await guest.goto(`/p/${vanity}`);
  await expect(guest.getByText("Come in, Partner A and Partner B are glad you are here.")).toBeVisible();
  await ctx.close();
});
