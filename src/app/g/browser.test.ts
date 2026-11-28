import { expect, test } from "vitest";
import { inAppBrowser, phoneOf } from "./browser";

// T3.5 (G-E2; .design/entry-dropped CHECKS.md, Q167): an in-app browser names its app in the user agent. The strings
// on real phones are unverified (Phase 6); these are representative shapes, not captured user agents.
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const ZALO = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/1.0";
const FACEBOOK = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/1.0;]";
const MESSENGER = `${CHROME} [FB_IAB/Orca-Android;FBAV/1.0;]`;
const INSTAGRAM = `${CHROME} Instagram 1.0 Android`;

test.each([
  ["Zalo", ZALO, true],
  ["Facebook", FACEBOOK, true],
  ["Messenger", MESSENGER, true],
  ["Instagram", INSTAGRAM, true],
  ["Safari", SAFARI, false],
  ["Chrome on Android", CHROME, false],
  ["a laptop", DESKTOP, false],
  ["an empty user agent", "", false],
])("in-app browser: %s → %s", (_, ua, expected) => {
  expect(inAppBrowser(ua)).toBe(expected);
});

test.each([
  ["an iPhone", ZALO, "iphone"],
  ["an Android phone", MESSENGER, "android"],
  ["an iPad (no iPhone Camera wording)", "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Zalo iOS/1.0", "unknown"],
  ["a laptop", DESKTOP, "unknown"],
])("phone: %s → %s", (_, ua, expected) => {
  expect(phoneOf(ua)).toBe(expected);
});
