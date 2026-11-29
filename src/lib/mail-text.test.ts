import { expect, test } from "vitest";
import { renderMail } from "./mail-text";

// T3.10 (token flow §11, S18): owner mail in the page's default language, all fixed text. It opens with a plain
// greeting (the page's email.greeting is for guests), and never carries a title, memory text, a token or a guest
// link: only a date or a count and the link to the login page.
const LINK = "https://vegenus.example.test/login?next=/app";
const PAGE = { lang: "en" as const };

test("a reminder names only the date, with the plain greeting and the login link", () => {
  const mail = renderMail("reminder", { ...PAGE, date: "2027-02-28" }, LINK);
  expect(mail.subject).toBe("An anniversary is coming up");
  expect(mail.text.startsWith("Hi,\n\n")).toBe(true);
  expect(mail.html.startsWith("<p>Hi,</p>")).toBe(true);
  expect(mail.text).toContain("An anniversary is coming up on February 28, 2027.");
  expect(mail.text).toContain(LINK);
  expect(mail.html).toContain(`<a href="${LINK}">`);
});

test("the digest states only the count of every pending wish", () => {
  const one = renderMail("wish_digest", { ...PAGE, count: 1 }, LINK);
  expect(one.text).toContain("1 wish is waiting for your review.");
  expect(one.subject).toBe("A new wish is waiting");
  const many = renderMail("wish_digest", { ...PAGE, count: 3 }, LINK);
  expect(many.subject).toBe("New wishes are waiting");
  expect(many.text).toContain("3 wishes are waiting for your review.");
});

test("the test mail says it is a test", () => {
  const mail = renderMail("test", PAGE, LINK);
  expect(mail.subject).toBe("Test email from Vegenus");
  expect(mail.text).toContain("This is a test email");
});

test("Vietnamese pages get Vietnamese mail, NFC", () => {
  const mail = renderMail("reminder", { lang: "vi", date: "2027-02-28" }, LINK);
  expect(mail.subject).toBe("S\u1eafp \u0111\u1ebfn ng\u00e0y k\u1ef7 ni\u1ec7m");
  expect(mail.text.startsWith("Ch\u00e0o b\u1ea1n,\n\n")).toBe(true);
  expect(mail.text).toContain("28 th\u00e1ng 2, 2027");
  for (const part of [mail.subject, mail.text, mail.html]) expect(part).toBe(part.normalize("NFC"));
  expect(renderMail("wish_digest", { lang: "vi", count: 2 }, LINK).text).toContain("C\u00f3 2 l\u1eddi ch\u00fac \u0111ang ch\u1edd b\u1ea1n duy\u1ec7t.");
});

test("the link is escaped in the HTML part", () => {
  const mail = renderMail("test", PAGE, `${LINK}&x="<b>"`);
  expect(mail.html).toContain("&amp;x=&quot;&lt;b&gt;&quot;");
  expect(mail.html).not.toContain("<b>");
});

// T3.6b (token flow §11, Q169): the verification and reset mails carry only their own link (the secret in its fragment)
// and when it stops working, in the page's zone; no page name, memory text or other token; plain greeting.
const JOIN = "https://vegenus.example.test/join/verify#" + "S".repeat(43);
test("the verification mail: its link, the expiry in the page's zone, both languages", () => {
  const en = renderMail("join", { lang: "en", until: "2026-11-28T10:30:00.000Z", timezone: "Asia/Ho_Chi_Minh" }, JOIN);
  expect(en.subject).toBe("Confirm your email");
  expect(en.text.startsWith("Hi,\n\n")).toBe(true);
  expect(en.text).toContain(JOIN);
  expect(en.text).toMatch(/November 28, 2026.*5:30/);
  expect(en.text).not.toContain("own this page");
  const vi = renderMail("join", { lang: "vi", until: "2026-11-28T10:30:00.000Z", timezone: "UTC" }, JOIN);
  expect(vi.subject).toBe("X\u00e1c nh\u1eadn email c\u1ee7a b\u1ea1n");
  expect(vi.text).toMatch(/10:30/);
  for (const part of [vi.subject, vi.text, vi.html]) expect(part).toBe(part.normalize("NFC"));
});

test("the reset mail: its link and expiry, both languages", () => {
  const link = "https://vegenus.example.test/signin/reset#" + "a".repeat(56);
  const en = renderMail("reset", { lang: "en", until: "2026-11-28T10:30:00.000Z", timezone: "UTC" }, link);
  expect(en.subject).toBe("Reset your password");
  expect(en.text).toContain(link);
  expect(en.html).toContain(`<a href="${link}">`);
  expect(en.text).toMatch(/10:30/);
  expect(renderMail("reset", { lang: "vi", until: "2026-11-28T10:30:00.000Z", timezone: "UTC" }, link).subject).toBe("\u0110\u1eb7t l\u1ea1i m\u1eadt kh\u1ea9u");
});

// T3.7 (token flow §10.5, §11; S18, S19a, E50): the confirmation carries only its own link and when it stops working; the
// digest says only how many new memories there are, links to the site and carries the unsubscribe link and why it came.
// Neither names a page, a title, memory text or a token.
const CONFIRM = "https://vegenus.example.test/subscribe/confirm#" + "S".repeat(43);
const UNSUB = "https://vegenus.example.test/unsubscribe#s.00000000-0000-0000-0000-0000000005a1." + "m".repeat(43);
test("the subscription confirmation: its link, its expiry and why it came, both languages", () => {
  const en = renderMail("subscribe", { lang: "en", until: "2026-11-30T10:30:00.000Z", timezone: "UTC" }, CONFIRM);
  expect(en.subject).toBe("Confirm your email updates");
  expect(en.text.startsWith("Hi,\n\n")).toBe(true);
  expect(en.text).toContain(CONFIRM);
  expect(en.text).toMatch(/November 30, 2026.*10:30/);
  expect(en.text).toContain("nothing is sent unless you confirm");
  expect(en.text).not.toContain("own this page");
  const vi = renderMail("subscribe", { lang: "vi", until: "2026-11-30T10:30:00.000Z", timezone: "UTC" }, CONFIRM);
  expect(vi.subject).toBe("Xác nhận nhận email cập nhật");
  for (const part of [vi.subject, vi.text, vi.html]) expect(part).toBe(part.normalize("NFC"));
});

test("the updates digest: the count, the site link, the unsubscribe link and the reason, both languages", () => {
  const site = "https://vegenus.example.test/p/our-page";
  const one = renderMail("updates", { lang: "en", count: 1, unsubscribe: UNSUB }, site);
  expect(one.subject).toBe("A new memory was added");
  expect(one.text).toContain("A new memory was added to a page you follow on Vegenus.");
  const many = renderMail("updates", { lang: "en", count: 3, unsubscribe: UNSUB }, site);
  expect(many.subject).toBe("New memories were added");
  expect(many.text).toContain("3 new memories were added to a page you follow on Vegenus.");
  expect(many.text).toContain(site);
  expect(many.text).toContain(`Unsubscribe: ${UNSUB}`);
  expect(many.html).toContain(`<a href="${UNSUB}">`);
  expect(many.text).toContain("you asked for email updates from this page");
  expect(many.text).not.toContain("own this page");
  const vi = renderMail("updates", { lang: "vi", count: 2, unsubscribe: UNSUB }, site);
  expect(vi.text).toContain("Có 2 kỷ niệm mới");
  expect(vi.text).toContain(`Hủy đăng ký: ${UNSUB}`);
  for (const part of [vi.subject, vi.text, vi.html]) expect(part).toBe(part.normalize("NFC"));
});
