import type { Metadata } from "next";
import { requireOwner } from "@/lib/auth";
import Owner from "../owner";

// O18 Wording on its own address (T3.8b): Settings' wording refusal opens it in a new tab with ?lang=en|vi, which
// opens the groups with empty fields in that language. requireOwner gates the page; each copy route checks again.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default async function OwnerWording({ searchParams }: { searchParams: Promise<{ lang?: string | string[] }> }) {
  await requireOwner("/app/wording");
  const { lang } = await searchParams;
  return <Owner wording={{ lang: lang === "en" || lang === "vi" ? lang : undefined }} />;
}
