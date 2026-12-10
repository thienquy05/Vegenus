import type { ReactNode } from "react";
import { LanguageSwitch, OwnerLanguageRoot } from "./language";
import { LogOut } from "./parts";
import s from "./owner.module.css";

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return (
    <OwnerLanguageRoot>
      <header className={s.shellHeader}>
        <div className={s.shellBar}>
          <span className={s.wordmark}>Vegenus</span>
          <LanguageSwitch />
          <LogOut />
        </div>
      </header>
      {children}
    </OwnerLanguageRoot>
  );
}
