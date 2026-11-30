import { notFound } from "next/navigation";
import { requireVisitor } from "@/lib/guest";
import { GuestApp } from "../../../g/guest-app";

// A disabled section asked for by URL is not found, with no data (E5), as under /g.
export default async function VisitorZodiacPage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const summary = await requireVisitor(name, "/zodiac");
  if (!summary.sections.includes("zodiac")) notFound();
  return <GuestApp summary={summary} section="zodiac" cred={{ page: name }} />;
}
