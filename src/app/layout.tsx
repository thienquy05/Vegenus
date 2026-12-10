import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies, headers } from "next/headers";
import { LanguageProvider } from "./app/language";
import { OWNER_LANGUAGE_COOKIE, ownerLanguage } from "./app/owner-language";
// The neutral set (Q113): owner area, login and the screens shown before a theme is known.
import "../../themes/neutral/tokens.css";

export const metadata: Metadata = { title: "Vegenus" };

// The page CSP carries a per-request nonce (src/proxy.ts), which a page built ahead of time cannot have.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [request, jar] = await Promise.all([headers(), cookies()]);
  const lang = ownerLanguage(jar.get(OWNER_LANGUAGE_COOKIE)?.value, request.get("accept-language"));
  return (
    <html lang={request.get("x-vegenus-owner-ui") === "1" ? lang : "vi"}>
      <body><LanguageProvider initial={lang}>{children}</LanguageProvider></body>
    </html>
  );
}
