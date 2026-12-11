"use client";
import { say } from "./copy";
import s from "./guest.module.css";

// World's pill while its chunk loads (the language from <html lang>, which the guest app keeps); the scene shows the same
// pill until its first drawn frame. A chunk that cannot load settles on nothing, as Page's does.
export function WorldLoading({ text }: { text?: string }) {
  return (
    <p role="status" data-world-loading="" className={s.worldLoading}>
      <span className={s.ring} aria-hidden="true" />
      {text ?? say("state.loading", document.documentElement.lang === "vi" ? "vi" : "en")}
    </p>
  );
}
