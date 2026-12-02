import { defineConfig, devices } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

// Browsers live in node_modules, not the user cache (design 6 §7.1).
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

// Settings of the running local Supabase stack (`supabase start`), read once; workers inherit them.
// Without a stack (the a11y job) they stay unset and only the owner-auth spec needs them.
if (!process.env.SUPABASE_URL) {
  try {
    const s = JSON.parse(execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    const password = randomBytes(18).toString("base64url"); // local only, set on the role in e2e/global-setup.ts
    const db = new URL(s.DB_URL);
    db.username = "vegenus_server";
    db.password = password;
    Object.assign(process.env, {
      SUPABASE_URL: s.API_URL,
      SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY,
      SUPABASE_SECRET_KEY: s.SECRET_KEY,
      SUPABASE_DB_URL: s.DB_URL,
      VEGENUS_SERVER_DB_PASSWORD: password,
      VEGENUS_SERVER_DB_URL: db.href,
      VEGENUS_HMAC_SECRET: randomBytes(32).toString("base64url"),
      CRON_SECRET: randomBytes(32).toString("base64url"), // the storage cron route (e2e/storage-worker.spec.ts)
    });
  } catch {}
}

// The mail server (below) and the file its mails go to; workers inherit both (e2e/member-signup.spec.ts).
const MAIL_SERVER = "http://localhost:3001";
process.env.VEGENUS_MAIL_SERVER ??= MAIL_SERVER;
process.env.VEGENUS_MAIL_SINK ??= `${process.cwd()}/.next/mail-sink.jsonl`;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: true,
  retries: process.env.CI ? 1 : 0,
  // A server that stops answering fails every later test on its timeout; stop early instead of running into the job limit.
  maxFailures: process.env.CI ? 5 : 0,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: "http://localhost:3000", trace: "retain-on-failure" },
  // Tests run against the production build (npm run build first). The server's output goes to a file
  // that e2e/guest-token.spec.ts searches for the token (E27).
  // T3.6b: a second server of the same build with mail set up, for the Member sign-up and reset links. Its one send
  // boundary is replaced by e2e/mail-sink.mjs, which writes each mail to a local file instead of the provider; the
  // first server keeps mail not set up (Q37), as the other specs expect.
  webServer: [
    { command: "npm run start > .next/server.log 2>&1", url: "http://localhost:3000", reuseExistingServer: !process.env.CI },
    {
      command: "npm run start -- -p 3001 > .next/server-mail.log 2>&1",
      url: "http://localhost:3001",
      reuseExistingServer: false, // never an unrelated server on 3001 that could send real mail
      env: {
        RESEND_API_KEY: "re_e2e_stub",
        VEGENUS_MAIL_FROM: "Vegenus <noreply@example.test>",
        VEGENUS_SITE_URL: MAIL_SERVER,
        NODE_OPTIONS: "--import ./e2e/mail-sink.mjs",
      },
    },
  ],
  projects: [
    { name: "chromium", use: { ...devices["Pixel 7"] }, testIgnore: /\.a11y\.ts$/ },
    // routes.spec.ts only sends HTTP requests (the `request` fixture never opens a browser), so it runs once, under Chromium.
    { name: "webkit", use: { ...devices["iPhone 15"] }, testIgnore: [/\.a11y\.ts$/, /routes\.spec\.ts$/] },
    { name: "a11y", use: { ...devices["Pixel 7"] }, testMatch: /\.a11y\.ts$/ },
  ],
});
