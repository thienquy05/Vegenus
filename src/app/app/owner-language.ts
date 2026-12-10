import type { Lang } from "@/lib/content";

export const OWNER_LANGUAGE_COOKIE = "vegenus_owner_language";
const supported = (value: string | undefined): value is Lang => value === "en" || value === "vi";

export function ownerLanguage(saved: string | undefined, accepted: string | null): Lang {
  if (supported(saved)) return saved;
  // Highest q first; a stable sort keeps the list order on ties. A missing q is 1, q=0 means "not this one".
  const ranges = (accepted?.split(",") ?? []).map((range) => {
    const [tag, quality] = range.trim().toLowerCase().split(";").map((part) => part.trim());
    return { lang: tag.split("-")[0], q: quality?.startsWith("q=") ? Number(quality.slice(2)) : 1 };
  });
  for (const { lang, q } of ranges.sort((a, b) => b.q - a.q)) if (supported(lang) && q > 0) return lang;
  return "vi";
}

export function ownerLanguageCookie(lang: Lang, secure: boolean) {
  return `${OWNER_LANGUAGE_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
