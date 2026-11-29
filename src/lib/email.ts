// The one call to the mail provider (T3.10; plan §R, token flow §11), behind sendEmail so the vendor can change. Server
// only: the API key never leaves the server (src/lib/email.test.ts lists the modules that may import this). Resend's
// send API (plan §R): POST /emails with a bearer key and an Idempotency-Key (1-256 characters, kept 24 hours), which
// answers {id}. No SDK.
export type Mail = { to: string; subject: string; text: string; html: string; idempotencyKey: string };

// shortcut: 5 s per send, unmeasured; a slow provider then counts as a failed attempt, retried once in the same run
const SEND_WAIT_MS = 5_000;

// Mail is set up once the key, the sender ("Vegenus <noreply@[DOMAIN]>", a verified domain) and the site address for
// links are configured (Q37: until then nothing is sent).
export const mailReady = () => !!(process.env.RESEND_API_KEY && process.env.VEGENUS_MAIL_FROM && process.env.VEGENUS_SITE_URL);

// The provider's message id, or null for any failure (a refusal, a timeout, a network error): it never throws, so the
// request that caused a mail never fails because of it (E39).
export async function sendEmail(mail: Mail): Promise<string | null> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": mail.idempotencyKey,
      },
      body: JSON.stringify({ from: process.env.VEGENUS_MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      signal: AbortSignal.timeout(SEND_WAIT_MS),
    });
    if (!res.ok) return null;
    const { id } = await res.json();
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
