// Owner mail text (T3.10; S18, token flow §11), EN and VI, in the page's default language. A mail names no title, no
// memory text, no token and no guest link: only a date or a count, and the link to the login page. It opens with a
// plain greeting: the page's email.greeting is written for guests. The Member mails (T3.6b: join, the verification
// link; reset, the password reset) carry only their own link and when it stops working, in the page's zone. T3.7: the
// subscription confirmation is a Member-style mail; the updates digest says only how many new memories, links to the
// site and carries the recipient's unsubscribe link.
import type { Lang } from "./guest";

export type MailTemplate = "reminder" | "wish_digest" | "test" | "join" | "reset" | "subscribe" | "updates";
export type MailVars = { lang: Lang; date?: string; count?: number; until?: string; timezone?: string; unsubscribe?: string };

type Line = (x: { day: string; count: number }) => string;
const TEXT: Record<Lang, Record<MailTemplate, readonly [string | Line, Line]> & { hello: string; open: string; footer: string }> = {
  en: {
    hello: "Hi,",
    reminder: ["An anniversary is coming up", ({ day }) => `An anniversary is coming up on ${day}.`],
    wish_digest: [({ count }) => (count === 1 ? "A new wish is waiting" : "New wishes are waiting"), ({ count }) => `${count} ${count === 1 ? "wish is" : "wishes are"} waiting for your review.`],
    test: ["Test email from Vegenus", () => "This is a test email. Email from your page works."],
    join: ["Confirm your email", () => "Confirm your email to finish creating your Member account. Open the link and choose a password."],
    reset: ["Reset your password", () => "Someone asked to reset the password of your Member account. Open the link to choose a new one."],
    subscribe: ["Confirm your email updates", () => "Confirm that you want an email when new memories are added to this Vegenus page."],
    updates: [({ count }) => (count === 1 ? "A new memory was added" : "New memories were added"), ({ count }) => (count === 1 ? "A new memory was added" : `${count} new memories were added`) + " to a page you follow on Vegenus."],
    open: "Open your page:",
    footer: "You get this email because you own this page on Vegenus. You can change these emails in Settings.",
  },
  vi: {
    hello: "Chào bạn,",
    reminder: ["Sắp đến ngày kỷ niệm", ({ day }) => `Sắp đến một ngày kỷ niệm vào ${day}.`],
    wish_digest: ["Có lời chúc mới đang chờ", ({ count }) => `Có ${count} lời chúc đang chờ bạn duyệt.`],
    test: ["Email thử từ Vegenus", () => "Đây là email thử. Email từ trang của bạn hoạt động bình thường."],
    join: ["Xác nhận email của bạn", () => "Xác nhận email để hoàn tất tạo tài khoản Thành viên. Mở liên kết và chọn mật khẩu."],
    reset: ["Đặt lại mật khẩu", () => "Có yêu cầu đặt lại mật khẩu tài khoản Thành viên của bạn. Mở liên kết để chọn mật khẩu mới."],
    subscribe: ["Xác nhận nhận email cập nhật", () => "Xác nhận rằng bạn muốn nhận email khi có kỷ niệm mới trên trang Vegenus này."],
    updates: ["Có kỷ niệm mới", ({ count }) => `Có ${count} kỷ niệm mới trên một trang bạn theo dõi trên Vegenus.`],
    open: "Mở trang của bạn:",
    footer: "Bạn nhận email này vì bạn là chủ trang này trên Vegenus. Bạn có thể thay đổi các email này trong Cài đặt.",
  },
};

// The Member mails' own link label, expiry line and footer (the owner footer would be wrong for them).
const MEMBER: Record<Lang, Record<"join" | "reset" | "subscribe" | "updates", { open: string; footer: string }> & { until: string; unsubscribe: string }> = {
  en: {
    join: { open: "Confirm here:", footer: "You get this email because this address was used to sign up on a Vegenus page. If this wasn't you, ignore it." },
    reset: { open: "Choose a new password:", footer: "If you didn't ask for this, ignore this email. Your password stays the same." },
    subscribe: { open: "Confirm here:", footer: "You get this email because this address was entered on a Vegenus page; nothing is sent unless you confirm. If this wasn't you, ignore it." },
    updates: { open: "Open the page:", footer: "You get this email because you asked for email updates from this page." },
    until: "The link works until {time}.",
    unsubscribe: "Unsubscribe:",
  },
  vi: {
    join: { open: "Xác nhận tại đây:", footer: "Bạn nhận email này vì địa chỉ này đã được dùng để đăng ký trên một trang Vegenus. Nếu không phải bạn, hãy bỏ qua email này." },
    reset: { open: "Chọn mật khẩu mới:", footer: "Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không thay đổi." },
    subscribe: { open: "Xác nhận tại đây:", footer: "Bạn nhận email này vì địa chỉ này đã được nhập trên một trang Vegenus; sẽ không có email nào được gửi nếu bạn không xác nhận. Nếu không phải bạn, hãy bỏ qua email này." },
    updates: { open: "Mở trang:", footer: "Bạn nhận email này vì bạn đã đăng ký nhận email cập nhật từ trang này." },
    until: "Liên kết dùng được đến {time}.",
    unsubscribe: "Hủy đăng ký:",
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
  const m = template === "join" || template === "reset" || template === "subscribe" || template === "updates" ? MEMBER[v.lang][template] : null;
  const open = m?.open ?? t.open;
  const footer = m?.footer ?? t.footer;
  const when = m && v.until
    ? MEMBER[v.lang].until.replace("{time}", new Intl.DateTimeFormat(v.lang, { dateStyle: "long", timeStyle: "short", timeZone: v.timezone ?? "UTC" }).format(new Date(v.until)))
    : null;
  const stop = v.unsubscribe ? MEMBER[v.lang].unsubscribe : null;
  return {
    subject,
    text: `${t.hello}\n\n${line}\n\n${open} ${link}\n\n${when ? `${when}\n\n` : ""}${footer}\n${stop ? `\n${stop} ${v.unsubscribe}\n` : ""}`,
    html: `<p>${escape(t.hello)}</p><p>${escape(line)}</p><p>${escape(open)} <a href="${escape(link)}">${escape(link)}</a></p>${when ? `<p>${escape(when)}</p>` : ""}<p style="color:#666;font-size:13px">${escape(footer)}</p>${stop ? `<p style="color:#666;font-size:13px">${escape(stop)} <a href="${escape(v.unsubscribe!)}">${escape(v.unsubscribe!)}</a></p>` : ""}`,
  };
}
