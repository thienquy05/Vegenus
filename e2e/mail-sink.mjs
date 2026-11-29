// E2E only (T3.6b): preloaded with NODE_OPTIONS=--import into the second test server (playwright.config.ts), never into
// a build. It stands in for the mail provider at the one send boundary (src/lib/email.ts sendEmail): a POST to the
// provider's send API is written as one JSON line to VEGENUS_MAIL_SINK and answered like the provider would, so no mail
// ever leaves the machine. Every other request is untouched.
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const real = globalThis.fetch;
const sink = process.env.VEGENUS_MAIL_SINK;
if (!sink) throw new Error("mail-sink: VEGENUS_MAIL_SINK is not set");

globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url !== "https://api.resend.com/emails") return real(input, init);
  const { to, subject, text } = JSON.parse(String(init?.body ?? "{}"));
  appendFileSync(sink, `${JSON.stringify({ to, subject, text, at: Date.now() })}\n`);
  return new Response(JSON.stringify({ id: randomUUID() }), { status: 200, headers: { "content-type": "application/json" } });
};
