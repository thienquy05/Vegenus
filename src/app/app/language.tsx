"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/content";
import { ownerLanguageCookie } from "./owner-language";
import s from "./owner.module.css";

const Language = createContext<{ lang: Lang; choose?: (lang: Lang) => void }>({ lang: "en" });

export function LanguageProvider({ initial, children }: { initial: Lang; children?: ReactNode }) {
  const [lang, setLang] = useState(initial);
  function choose(next: Lang) {
    document.cookie = ownerLanguageCookie(next, location.protocol === "https:");
    setLang(next);
  }
  return <Language.Provider value={{ lang, choose }}>{children}</Language.Provider>;
}

export const useOwnerLanguage = () => useContext(Language).lang;

export function OwnerLanguageRoot({ children }: { children: ReactNode }) {
  const lang = useOwnerLanguage();
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => { document.documentElement.lang = "vi"; };
  }, [lang]);
  return <div data-owner-ui="" lang={lang}>{children}</div>;
}

export function LanguageSwitch() {
  const { lang, choose } = useContext(Language);
  return (
    <div className={s.language} role="group" aria-label={lang === "en" ? "Language" : "Ngôn ngữ"}>
      {(["en", "vi"] as const).map((option) => (
        <button key={option} type="button" lang={option} aria-label={option === "en" ? "EN, English" : "VI, Tiếng Việt"}
          aria-pressed={lang === option} onClick={() => choose?.(option)}>
          {option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
