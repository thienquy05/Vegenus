import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { checkSizes } from "./owner-checks";

// O14 Email against the local Supabase stack and the real email routes (T3.10). Each browser project signs in as its
// own owner (owner-email-<project>, page f0/f1 from e2e/global-setup.ts, recreated each run). The test server has no
// mail provider configured (Q37), so O14 says email is not set up yet, still saves both settings, and Send test waits
// with its reason. The owner-area accessibility checks run here (owner-checks.ts) because the a11y CI job has no
// Supabase. Placeholder data only.
const PAGES = { chromium: "00000000-0000-0000-0000-0000000000f0", webkit: "00000000-0000-0000-0000-0000000000f1" };
const sql = postgres(process.env.SUPABASE_DB_URL ?? "", { max: 1 });
const ip = () => `198.51.105.${Math.floor(Math.random() * 250) + 1}`;

test.afterAll(async () => {
  await sql.end();
});

async function signIn(page: Page, project: string) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
  await page.goto("/login");
  await page.getByLabel("Email").fill(`owner-email-${project}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("placeholder-password-1");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL("/app");
}
async function openEmail(page: Page) {
  await page.locator("#settings-change").click();
  await page.locator("#settings-email-open").click();
  await expect(page.locator("#email-title")).toBeFocused();
  await expect(page.locator("#email-lead")).toBeVisible();
}

test("the owner opens Email from Settings, sees not set up yet, saves both settings, and Send test waits", async ({ page }, info) => {
  test.slow(); // layout checks at four sizes per state: past 30 s on a CI WebKit runner (PR #125), the default limit
  const project = info.project.name as keyof typeof PAGES;
  const blocked: string[] = [];
  page.on("console", (message) => message.type() === "error" && blocked.push(message.text()));
  await signIn(page, project);
  await openEmail(page);
  await expect(page.locator("#email-readiness")).toContainText("Email isn’t set up yet.");
  await expect(page.locator("#email-lead")).toHaveValue("7");
  await expect(page.locator("#email-digest")).toBeChecked();
  await expect(page.locator("#email-address")).toHaveText(`owner-email-${project}@example.test`);
  await expect(page.locator("#email-history")).toContainText("No sends yet.");
  await expect(page.locator("#email-quota")).toContainText(/Used today: \d+ of 90/);
  await expect(page.locator("#email-test")).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#email-test-reason")).toContainText("Send test is unavailable until email is set up.");
  await checkSizes(page, "O14 not set up yet");

  await page.locator("#email-lead").fill("12");
  await page.locator("#email-digest").uncheck();
  await expect(page.locator("#email-save-status")).toContainText("Changes not saved");
  await checkSizes(page, "O14 with unsaved changes");
  await page.locator("#email-save").click();
  await expect(page.locator("#email-save-status")).toHaveText("Saved"); // exactly: "Changes not saved" also shows "Saved values: …"
  const [row] = await sql`select reminder_lead_days, digest_enabled from public.page_email_settings where page_id = ${PAGES[project]}`;
  expect(row).toEqual({ reminder_lead_days: 12, digest_enabled: false });

  // Kept after a reload.
  await page.reload();
  await openEmail(page);
  await expect(page.locator("#email-lead")).toHaveValue("12");
  await expect(page.locator("#email-digest")).not.toBeChecked();

  // The test route itself answers not set up (nothing is sent, nothing is logged).
  const answer = await page.evaluate(async () => {
    const res = await fetch("/api/owner/email/test", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return { status: res.status, body: await res.json() };
  });
  expect(answer).toEqual({ status: 200, body: { status: "not_ready" } });
  const [log] = await sql`select count(*)::int as n from public.email_log where page_id = ${PAGES[project]}`;
  expect(log.n).toBe(0);

  // Back with an unsaved edit asks first; Discard returns to Settings and its Open.
  await page.locator("#email-lead").fill("13");
  await page.locator("#email-back").click();
  await expect(page.locator("#email-dialog-cancel")).toBeFocused();
  await page.locator("#email-dialog-act").click();
  await expect(page.locator("#settings-email-open")).toBeFocused();
  expect(blocked).toEqual([]);
});
