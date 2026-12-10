import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { OWNER_LANGUAGE_COOKIE } from "@/app/app/owner-language";
import { KEEP_COOKIE } from "./auth";
import { DEVICE_COOKIE, GUEST_COOKIE } from "./guest";
import { NOTICE, PREFS_KEY, PRIVACY } from "./privacy";

// T3.2c (privacy design §3.4, §8 test 6): the notice is fixed text in both languages; its version is the one the
// database requires with each wish, and its date belongs to that version.
const pairs = (value: unknown): (readonly [string, string])[] =>
  Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "string")
    ? [value as unknown as readonly [string, string]]
    : Array.isArray(value) ? value.flatMap(pairs)
    : value && typeof value === "object" ? Object.values(value).flatMap(pairs)
    : [];

test("every notice string exists in English and Vietnamese", () => {
  const all = pairs(NOTICE);
  expect(all.length).toBeGreaterThan(80); // a sanity floor: the extraction did not drop the text
  for (const [en, vi] of all) {
    expect(en.trim()).not.toBe("");
    expect(vi.trim()).not.toBe("");
  }
  expect(NOTICE.sections).toHaveLength(9);
});

test("the notice version is the database's, and its date is a real past date", () => {
  const dir = "supabase/migrations";
  const latest = readdirSync(dir).sort().map((f) => readFileSync(`${dir}/${f}`, "utf8"))
    .filter((sql) => sql.includes("function public.privacy_notice_version()")).at(-1)!;
  expect(Number(/privacy_notice_version\(\) returns smallint[\s\S]*?select (\d+)::smallint/.exec(latest)?.[1])).toBe(PRIVACY.version);
  expect(PRIVACY.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(new Date(`${PRIVACY.updated}T00:00:00Z`).toISOString().slice(0, 10)).toBe(PRIVACY.updated);
});

test("How long names the scrambled code kept of a deleted page's public address (§3.4 item 6, Q159)", () => {
  const howLong = NOTICE.sections[5].blocks.flat().join(" ");
  // "only" bounds the address, not the page: the unsubscribe codes stay too; the notice's own word "scrambled code"
  // (Vietnamese "mã đã mã hóa"), since section 4 denies fingerprinting.
  expect(howLong).toMatch(/Of a deleted page's public address, only a scrambled code stays\./);
  expect(howLong).toMatch(/Với địa chỉ công khai của trang đã xóa, chỉ giữ lại một mã đã mã hóa từ địa chỉ đó\./);
  expect(howLong).not.toMatch(/fingerprint|dấu vân tay/);
});

// Phase 4 gate (security run 7): the theme fonts are files served by this site (themes/*/fonts, font-src 'self'), not the
// device's own fonts; the notice says so in both languages and still promises nothing is loaded from other sites.
test("the notice says the fonts come from this site, never from other sites", () => {
  const text = pairs(NOTICE).flat().join(" ");
  expect(text).not.toMatch(/device's own fonts|phông chữ có sẵn trên thiết bị/);
  expect(text).toMatch(/Fonts and scripts are not loaded from other sites: the fonts are served by this site\./);
  expect(text).toMatch(/Phông chữ và mã lệnh không được tải từ trang khác: phông chữ do chính trang này cung cấp\./);
});

test("the storage table names what the code sets (design §2: the final names come from the code)", () => {
  const names = NOTICE.table.rows.map((row) => row[0][0]);
  for (const name of [GUEST_COOKIE, DEVICE_COOKIE, PREFS_KEY]) expect(names.some((n) => n.startsWith(name))).toBe(true);
  expect(readFileSync("src/app/g/guest-app.tsx", "utf8")).toMatch(/localStorage\.setItem\(PREFS_KEY/); // the key the guest app writes
  expect(readFileSync("src/app/g/account.tsx", "utf8")).toMatch(/const SAID = "vegenus_said"/); // T3.6b: the one-shot line
  expect(names.join(" ")).not.toMatch(/vegenus\.prefs|name to confirm/);
  // Owner, 2026-11-28: the table lists only what the site sets today; planned rows return with their features. Q170b: the
  // Member sign-in and "Keep me signed in" (T3.6b) set their cookies now; no PKCE code-verifier cookie is ever set (sign-in
  // is by password, the reset link by token hash).
  expect(names).toEqual([GUEST_COOKIE, DEVICE_COOKIE, "sb-…-auth-token (owner)", "sb-…-auth-token (Member)", "sb-…-auth-token.0, .1 …",
    KEEP_COOKIE, OWNER_LANGUAGE_COOKIE, `${PREFS_KEY} (local storage)`, "vegenus:intro:… (local storage)", "vegenus_updates_dismissed, vegenus_invite_dismissed (local storage)",
    "vegenus_said (session storage)", "Guest link in memory", "Guest link in the address bar"]);
  // T3.7: the two receipt dismissals the guest app writes.
  expect(readFileSync("src/app/g/account.tsx", "utf8")).toMatch(/updates: "vegenus_updates_dismissed", invite: "vegenus_invite_dismissed"/);
  const table = pairs(NOTICE.table).flat().join(" ");
  expect(table).not.toMatch(/code-verifier|Settings|Cài đặt/);
  expect(pairs(NOTICE).flat().join(" ")).not.toMatch(/Phase \d|Giai đoạn|proposed name|tên đề xuất|will be confirmed|sẽ được xác nhận/);
});

// Q170b (owner, 2026-11-28): the rows the Member features add, in both languages, and the version raised with its date.
test("the table names the Member sign-in, Keep me signed in and the invite-code limit", () => {
  const row = (name: string) => NOTICE.table.rows.find((r) => r[0][0] === name)!.flat().join(" ");
  expect(row(KEEP_COOKIE)).toMatch(/Keep me signed in/);
  expect(row(KEEP_COOKIE)).toMatch(/30 days from sign-in/);
  expect(row(KEEP_COOKIE)).toMatch(/30 ngày kể từ khi đăng nhập/);
  expect(row("sb-…-auth-token (Member)")).toMatch(/registered guest/);
  expect(row("sb-…-auth-token (owner)")).toMatch(/30 days from sign-in/);
  expect(row(DEVICE_COOKIE)).toMatch(/invite-code tries/);
  expect(row(DEVICE_COOKIE)).toMatch(/mã mời/);
  expect(PRIVACY).toEqual({ version: 2, updated: "2026-12-09" }); // T4.6 intro row, Phase 4 gate owner-language row and fonts line: no new consent, so no version bump
});

// Re-review: the sign-in rows say the session is necessary and the 30 days need consent.
test("the sign-in rows name the consent for the 30 days", () => {
  for (const name of ["sb-…-auth-token (owner)", "sb-…-auth-token (Member)"]) {
    const needed = NOTICE.table.rows.find((r) => r[0][0] === name)![5];
    expect(needed).toEqual(["Strictly necessary for the session; the 30 days only with your consent (the checkbox).",
      "Rất cần thiết cho phiên đăng nhập; 30 ngày chỉ khi bạn đồng ý (ô “Duy trì đăng nhập”)."]);
  }
});

test("T3.7: the notice says what the subscriber list does and which writes set the device ID", () => {
  const all = pairs(NOTICE);
  const text = all.flat().join(" ");
  // Per-page unsubscribe (owner, 2026-11-29): the page's subscriber list, unsubscribe codes included, goes with the page.
  expect(text).not.toMatch(/never emailed again|không gửi email đến các địa chỉ đó nữa/);
  expect(text).toMatch(/its subscriber list, including the scrambled codes of unsubscribed addresses, is deleted with it\./);
  expect(text).toMatch(/danh sách người đăng ký, kể cả mã đã mã hóa của địa chỉ đã hủy đăng ký, được xóa cùng trang\./);
  // The subscribe route sets vegenus_d and limits sign-ups to 3 per device per 24 hours.
  const device = all.find(([en]) => en.startsWith("Our server, at the token exchange"))!;
  expect(device[0]).toMatch(/email updates/);
  expect(device[1]).toMatch(/tin cập nhật qua email/);
  const limit = all.find(([en]) => en.startsWith("A random ID only for spam limits"))!;
  expect(limit[0]).toMatch(/3 email-updates sign-ups per device per 24 hours/);
  expect(limit[1]).toMatch(/3 lần đăng ký nhận tin qua email mỗi thiết bị trong 24 giờ/);
});

test("T4.6: the storage table lists the intro choice in the settings and the played intros per page, kept on the device", () => {
  const prefs = NOTICE.table.rows.find((r) => r[0][0].startsWith(PREFS_KEY))!;
  // Review: the view mode (and the downgrade that caps it) are kept there too.
  expect(prefs[3]).toEqual(["Language, theme, view mode, reduce motion, intro animations and menu corner.", "Ngôn ngữ, giao diện, chế độ xem, giảm chuyển động, hiệu ứng mở đầu và góc menu."]);
  const row = NOTICE.table.rows.find((r) => r[0][0].startsWith("vegenus:intro:"))!;
  expect(row[0]).toEqual(["vegenus:intro:… (local storage)", "vegenus:intro:… (lưu trữ cục bộ)"]);
  expect(row[1][0]).toMatch(/never sent/);
  // Review: written by the page, not set by the visitor, and still written under Always (it serves First time only).
  expect(row[3]).toEqual([
    'Which intro animations this page already showed on this device, one entry per page address. Used by "First time only".',
    'Những hiệu ứng mở đầu trang này đã phát trên thiết bị này, mỗi địa chỉ trang một mục. Dùng cho "Chỉ lần đầu".',
  ]);
  expect(row[5][0]).toBe("Strictly necessary: carries out the visitor's intro choice.");
  expect(readFileSync("src/app/g/guest-app.tsx", "utf8")).toMatch(/`vegenus:intro:\$\{base\}:v1`/); // the key the guest app writes
});

test("T3.7: the storage table lists the two receipt dismissals, kept on the device and never sent", () => {
  const row = NOTICE.table.rows.find((r) => r[0][0].startsWith("vegenus_updates_dismissed"))!;
  expect(row[0]).toEqual(["vegenus_updates_dismissed, vegenus_invite_dismissed (local storage)", "vegenus_updates_dismissed, vegenus_invite_dismissed (lưu trữ cục bộ)"]);
  expect(row[1][0]).toMatch(/never sent/);
  expect(row[3][0]).toMatch(/Not now/);
});

// Phase 4 gate review: /login is public, so anyone who taps EN or VI there gets the language cookie, not only the couple.
test("the notice says anyone on the sign-in page may set the owner language cookie", () => {
  const text = pairs(NOTICE).flat().join(" ");
  expect(text).toMatch(/when someone picks EN or VI on the sign-in page, or the couple in their area\./);
  expect(text).toMatch(/khi ai đó chọn EN hoặc VI ở trang đăng nhập, hoặc cặp đôi chọn trong khu vực quản lý\./);
});
