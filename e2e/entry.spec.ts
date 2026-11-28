import { expect, test } from "@playwright/test";
import { checkSizes } from "./owner-checks";

// T3.5 entry screens against the local stack (E30, G-E2; .design/entry-dropped, Q167). In a recognized in-app browser,
// no access shows G-E2 (the same for no fragment and a refused token); elsewhere G-E1; a network failure shows the
// retry screen. Each is checked at the three sizes and at 320 px with 200 % text. The user agent is a representative
// shape, not a captured one (real phones: Phase 6). Placeholder data only.
const ZALO_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/1.0";
const ip = () => `203.0.113.${Math.floor(Math.random() * 250) + 1}`;

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip() });
});

test("G-E2 in an in-app browser: the steps for an iPhone, the same for a refused token, no cookie", async ({ browser }) => {
  const context = await browser.newContext({ userAgent: ZALO_IPHONE, locale: "en-US", extraHTTPHeaders: { "x-forwarded-for": ip() } });
  const page = await context.newPage();
  await page.goto("/g");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Open the page on your phone");
  await expect(main.getByRole("listitem")).toHaveText([
    "Open Camera on your iPhone, scan the QR code on the card or sign, then tap the link if it appears.",
    "Hold your phone near the tag and open the link if your phone asks.",
  ]);
  await expect(page.getByRole("link", { name: "Privacy & cookies" })).toHaveAttribute("href", "/privacy");
  const none = await main.innerHTML();

  const sent = page.waitForRequest((r) => r.url().endsWith("/api/guest/session") && r.method() === "POST");
  await page.goto(`/g#${"A".repeat(43)}`);
  await sent;
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Open the page on your phone");
  expect(await main.innerHTML()).toBe(none);
  expect((await context.cookies()).filter((c) => c.name === "vegenus_g")).toEqual([]);
  await checkSizes(page, "G-E2");
  await context.close();
});

test("G-E1 outside an in-app browser: heading, notice and the privacy link, at every size", async ({ page }) => {
  await page.goto("/g");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Open the page");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  await page.getByRole("link", { name: "Privacy & cookies" }).click();
  await expect(page).toHaveURL("/privacy");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Open the page");
  await checkSizes(page, "G-E1");
});

test("retry screen after a network failure, at every size", async ({ page }) => {
  await page.route("**/api/guest/session", (route) => route.abort());
  await page.goto(`/g#${"A".repeat(43)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Try opening the page again");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Couldn’t open the page. Check your connection.");
  await expect(page.getByRole("link", { name: "Privacy & cookies" })).toBeVisible();
  await checkSizes(page, "retry");
});
