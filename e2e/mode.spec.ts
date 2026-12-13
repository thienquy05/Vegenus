import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { checkSizes } from "./owner-checks";

// T3.4 mode selector against the local stack (E2; 3D approach §3.2, guest UI §9 Mode). An in-app browser loads the page
// and settles on a mode that works: Static without WebGL 2 (G8 says why), Page with it, and the guest's G8 pick is kept.
// The WebGL 2 probe is stubbed so the result does not depend on the test machine's GPU. Placeholder data only.
const IN_APP = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/1.0",
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 [FBAN/EMA;FBAV/1.0;]",
];
const ip = () => `203.0.113.${Math.floor(Math.random() * 250) + 1}`;

let sql: postgres.Sql;
let pageId: string, vanity: string;

test.beforeAll(async () => {
  sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 });
  pageId = randomUUID();
  vanity = `mode-${pageId.slice(0, 8)}`;
  await sql`insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at, setup_completed_at, label_a, label_b, vanity_name)
    values (${pageId}, 'b_cosmic', 'en', 'published', 'UTC', now(), now(), '[PARTNER_A]', '[PARTNER_B]', ${vanity})`;
  await sql`update public.page_sections set enabled = true where page_id = ${pageId} and section in ('home', 'memories')`;
});

test.afterAll(async () => {
  await sql`delete from public.pages where id = ${pageId}`;
  await sql.end();
});

// A returning guest (a theme saved, so no first-visit prompt) in an in-app browser, with or without WebGL 2; `pick` is a
// stored G8 mode (World is offered in G8 until the go/no-go, so only a pick reaches it).
async function guest(browser: Browser, userAgent: string, webgl: boolean, reducedMotion: "reduce" | "no-preference" = "no-preference", pick?: "world") {
  const ctx = await browser.newContext({ userAgent, locale: "en-US", reducedMotion, extraHTTPHeaders: { "x-forwarded-for": ip() } });
  await ctx.addInitScript(([ok, mode]) => {
    if (!localStorage.getItem("vegenus_prefs")) localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "b_cosmic", mode }));
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      if (kind === "webgl2") return ok ? ({ getExtension: () => null } as unknown as WebGL2RenderingContext) : null;
      return real.call(this, kind as "2d", ...(rest as []));
    } as typeof real;
    // Every mode the page settles on, in order: the stubbed context makes a renderer fail at once, so World can move on
    // to Static before a test reads the attribute. `<html>` does not exist yet when this runs.
    const modes: string[] = ((window as unknown as { modes: string[] }).modes = []);
    new MutationObserver(() => modes.push(document.documentElement.dataset.mode ?? "")).observe(document, { subtree: true, attributeFilter: ["data-mode"] });
  }, [webgl, pick] as const);
  return { ctx, page: await ctx.newPage() };
}
async function settings(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.locator("#guest-nav").getByRole("button", { name: "Settings" }).click();
  return page.getByRole("dialog", { name: "Make yourself at home" });
}

for (const ua of IN_APP) {
  const app = ua.includes("Zalo") ? "Zalo" : "Facebook";
  test(`E2 ${app}: without WebGL 2 the page loads in Static; G8 shows Page disabled with the reason`, async ({ browser }) => {
    const { ctx, page } = await guest(browser, ua, false);
    await page.goto(`/p/${vanity}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("[PARTNER_A] & [PARTNER_B]");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "static");
    const g8 = await settings(page);
    const view = g8.getByRole("group", { name: "View" });
    await expect(view.getByRole("radio", { name: "Page" })).toBeDisabled();
    await expect(view.getByRole("radio", { name: "Static" })).toBeChecked();
    await expect(view).toHaveAccessibleDescription("3D isn't available on this device.");
    await checkSizes(page, `${app} G8 no WebGL`);
    await ctx.close();
  });
}

test("E2: an in-app browser with WebGL 2 loads in Page; a G8 pick of Static applies at once and is kept", async ({ browser }) => {
  const { ctx, page } = await guest(browser, IN_APP[0], true);
  await page.goto(`/p/${vanity}`);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "page");
  const g8 = await settings(page);
  await g8.getByRole("radio", { name: "Static" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "static");
  await page.goto(`/p/${vanity}/memories`);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "static");
  await ctx.close();
});

// T4.2 (3D approach §3.2, §6.1; design 5 tests 2, 3 and 12): the mode is decided before the 3D chunk is requested.
// The chunk is found by content (three.js's renderer messages), since its file name is a build hash.
const THREE = "THREE.WebGLRenderer";
type Script = { url: string; three: boolean; bytes: number };
function scripts(page: Page) {
  const seen: Promise<Script>[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() !== "script") return;
    seen.push((async () => ({ url: r.url(), three: (await r.text()).includes(THREE), bytes: (await r.request().sizes()).responseBodySize }))());
  });
  return () => Promise.all(seen);
}
// Home is on screen and the mode has settled (the probe runs once the browser is idle after first content).
async function settled(page: Page, mode: "world" | "page" | "static") {
  await page.goto(`/p/${vanity}`);
  // World takes the page's h1 away once it settles (its station bar holds the heading), possibly before this looks.
  if (mode !== "world") await expect(page.getByRole("heading", { level: 1 })).toHaveText("[PARTNER_A] & [PARTNER_B]");
  await expect.poll(() => page.evaluate(() => (window as unknown as { modes: string[] }).modes)).toContain(mode);
  await page.waitForLoadState("networkidle");
}

for (const [why, webgl, motion] of [["without WebGL 2", false, "no-preference"], ["with reduced motion", true, "reduce"]] as const) {
  test(`design 5 test 2: a Static device ${why} never requests the 3D chunk`, async ({ browser }) => {
    const { ctx, page } = await guest(browser, IN_APP[0], webgl, motion);
    const loaded = scripts(page);
    await settled(page, "static");
    await page.waitForTimeout(1000);
    const list = await loaded();
    expect(list.length).toBeGreaterThan(0);
    expect(list.filter((x) => x.three).map((x) => x.url)).toEqual([]);
    expect(await page.locator("canvas").count()).toBe(0);
    await ctx.close();
  });
}

test("design 5 test 2 and §6.1: Page mode requests the 3D chunk after the content, within 300 KB; pinch-zoom stays allowed", async ({ browser }) => {
  const still = await guest(browser, IN_APP[0], false);
  const staticList = scripts(still.page);
  await settled(still.page, "static");
  const base = new Set((await staticList()).map((x) => x.url));
  await still.ctx.close();

  const { ctx, page } = await guest(browser, IN_APP[0], true);
  // Whether the 3D layer's canvas was ever added, so its later absence means it was taken away, not never mounted.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector("canvas")) return;
      (window as unknown as { canvasSeen: boolean }).canvasSeen = true;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  const loaded = scripts(page);
  await settled(page, "page");
  await expect.poll(async () => (await loaded()).some((x) => x.three)).toBe(true);
  const only3d = (await loaded()).filter((x) => !base.has(x.url));
  for (const x of only3d.filter((y) => y.three)) expect(x.bytes, "a measured size, not an unknown one").toBeGreaterThan(0);
  expect(only3d.reduce((sum, x) => sum + x.bytes, 0)).toBeLessThanOrEqual(300 * 1024); // transferred (compressed) bytes
  // Test 12, page side: the viewport never disables pinch-zoom (no user-scalable=no, no maximum scale under 5).
  const viewport = (await page.locator('meta[name="viewport"]').getAttribute("content")) ?? "";
  const meta = Object.fromEntries(viewport.split(",").map((part) => part.split("=").map((x) => x.trim().toLowerCase())));
  expect(["no", "0"]).not.toContain(meta["user-scalable"]);
  if (meta["maximum-scale"] !== undefined) expect(Number(meta["maximum-scale"])).toBeGreaterThanOrEqual(5);
  // A renderer that cannot start (the stubbed context here) takes the 3D layer away, never the content (E17).
  await expect.poll(() => page.evaluate(() => (window as unknown as { canvasSeen?: boolean }).canvasSeen === true)).toBe(true);
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await ctx.close();
});

// T5.4 (§6.1 World column): the World chunk (three, R3F, the engine and the four theme worlds) after the content.
test("§6.1: World mode's 3D chunk stays within 450 KB (test 3 checks that it starts after the content)", async ({ browser }) => {
  const still = await guest(browser, IN_APP[0], false);
  const staticList = scripts(still.page);
  await settled(still.page, "static");
  const base = new Set((await staticList()).map((x) => x.url));
  await still.ctx.close();

  const { ctx, page } = await guest(browser, IN_APP[0], true, "no-preference", "world");
  const loaded = scripts(page);
  await settled(page, "world");
  await expect.poll(async () => (await loaded()).some((x) => x.three)).toBe(true);
  await page.waitForLoadState("networkidle"); // the theme world's own chunk follows the engine's
  const only3d = (await loaded()).filter((x) => !base.has(x.url));
  for (const x of only3d) expect(x.bytes, "a measured size, not an unknown one").toBeGreaterThan(0);
  const total = only3d.reduce((sum, x) => sum + x.bytes, 0);
  test.info().annotations.push({ type: "World chunk (transferred bytes)", description: String(total) });
  expect(total).toBeLessThanOrEqual(450 * 1024); // transferred (compressed) bytes
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await ctx.close();
});

for (const mode of ["page", "world"] as const)
test(`design 5 test 3 (${mode}): first content within 3 s on a 4G profile, the same with the 3D chunk blocked; the chunk starts after it`, async ({ browser, browserName }) => {
  test.setTimeout(150_000); // seven visits, six of them throttled
  // The 4G profile and 4× CPU slowdown go through the Chromium DevTools protocol; WebKit runs the same checks unthrottled.
  // The 3D chunks of this build, from one unthrottled visit in the mode.
  const pick = mode === "world" ? mode : undefined;
  const probe = await guest(browser, IN_APP[0], true, "no-preference", pick);
  const probeList = scripts(probe.page);
  await settled(probe.page, mode);
  await expect.poll(async () => (await probeList()).some((x) => x.three)).toBe(true);
  const chunks = (await probeList()).filter((x) => x.three).map((x) => x.url);
  await probe.ctx.close();

  const visit = async (block: boolean) => {
    const { ctx, page } = await guest(browser, IN_APP[0], true, "no-preference", pick);
    let loads = 0;
    page.on("load", () => loads++);
    if (browserName === "chromium") {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1_638_400 / 8, uploadThroughput: 768_000 / 8 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    if (block) for (const url of chunks) await page.route(url, (route) => route.abort());
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector("main h1")) return;
        (window as unknown as { contentAt: number }).contentAt = performance.now();
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await settled(page, mode);
    if (block) {
      // A chunk that cannot load leaves the page where it is (no reload), with its content and without the layer.
      await page.waitForTimeout(500); // a late reload would start within this
      expect(loads).toBe(1);
      await expect(page).toHaveURL(new RegExp(`/p/${vanity}$`));
      // World shows the station's heading in its bar in place of the page's h1; its Open button reaches the sheet.
      if (mode === "world") await expect(page.getByRole("heading", { level: 2, name: "Home" })).toBeVisible();
      else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("canvas")).toHaveCount(0);
    } else {
      // The chunk is asked for at idle (up to 2 s after content), which a throttled run can reach after networkidle.
      await expect.poll(() => page.evaluate((urls) => performance.getEntriesByType("resource").some((e) => urls.includes(e.name)), chunks), { timeout: 10_000 }).toBe(true);
    }
    const at = await page.evaluate((urls) => {
      const chunk = performance.getEntriesByType("resource").find((e) => urls.includes(e.name));
      return { content: (window as unknown as { contentAt: number }).contentAt, chunk: chunk?.startTime ?? null };
    }, chunks);
    await ctx.close();
    return at;
  };
  // Three visits each, alternating, compared by their medians, so one slow sample on a shared runner does not decide.
  const blocked: Awaited<ReturnType<typeof visit>>[] = [];
  const allowed: typeof blocked = [];
  for (let i = 0; i < 3; i++) {
    blocked.push(await visit(true));
    allowed.push(await visit(false));
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[1];
  const b = median(blocked.map((x) => x.content));
  const a = median(allowed.map((x) => x.content));
  expect(b).toBeLessThanOrEqual(3000);
  expect(a).toBeLessThanOrEqual(3000);
  expect(a).toBeLessThanOrEqual(b + 500); // timing noise, not a 3D cost
  for (const x of allowed) {
    expect(x.chunk).not.toBeNull();
    expect(x.chunk!).toBeGreaterThanOrEqual(x.content);
  }
});
