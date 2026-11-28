// Owner mail text (T3.10; S18, token flow §11), EN and VI, in the page's default language. A mail names no title, no
// memory text, no token and no guest link: only a date or a count, and the link to the login page. It opens with a
// plain greeting: the page's email.greeting is written for guests.
import type { Lang } from "./guest";

export type MailTemplate = "reminder" | "wish_digest" | "test";
export type MailVars = { lang: Lang; date?: string; count?: number };

type Line = (x: { day: string; count: number }) => string;
const TEXT: Record<Lang, Record<MailTemplate, readonly [string | Line, Line]> & { hello: string; open: string; footer: string }> = {
  en: {
    hello: "Hi,",
    reminder: ["An anniversary is coming up", ({ day }) => `An anniversary is coming up on ${day}.`],
    wish_digest: [({ count }) => (count === 1 ? "A new wish is waiting" : "New wishes are waiting"), ({ count }) => `${count} ${count === 1 ? "wish is" : "wishes are"} waiting for your review.`],
    test: ["Test email from Vegenus", () => "This is a test email. Email from your page works."],
    open: "Open your page:",
    footer: "You get this email because you own this page on Vegenus. You can change these emails in Settings.",
  },
  vi: {
    hello: "Chào bạn,",
    reminder: ["Sắp đến ngày kỷ niệm", ({ day }) => `Sắp đến một ngày kỷ niệm vào ${day}.`],
    wish_digest: ["Có lời chúc mới đang chờ", ({ count }) => `Có ${count} lời chúc đang chờ bạn duyệt.`],
    test: ["Email thử từ Vegenus", () => "Đây là email thử. Email từ trang của bạn hoạt động bình thường."],
    open: "Mở trang của bạn:",
    footer: "Bạn nhận email này vì bạn là chủ trang này trên Vegenus. Bạn có thể thay đổi các email này trong Cài đặt.",
  },
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function renderMail(template: MailTemplate, v: MailVars, link: string) {
  const t = TEXT[v.lang];
  // A reminder's date is a calendar day: formatted in UTC so no zone moves it.
  const day = v.date ? new Intl.DateTimeFormat(v.lang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${v.date}T00:00:00Z`)) : "";
  const [title, say] = t[template];
  const vars = { day, count: v.count ?? 0 };
  const subject = typeof title === "string" ? title : title(vars);
  const line = say(vars);
  return {
    subject,
    text: `${t.hello}\n\n${line}\n\n${t.open} ${link}\n\n${t.footer}\n`,
    html: `<p>${escape(t.hello)}</p><p>${escape(line)}</p><p>${escape(t.open)} <a href="${escape(link)}">${escape(link)}</a></p><p style="color:#666;font-size:13px">${escape(t.footer)}</p>`,
  };
}
