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
