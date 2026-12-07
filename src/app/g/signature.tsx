"use client";
import { useLayoutEffect, useRef } from "react";
import type { Intro } from "./landing";
import { msOf, token } from "./mode";
import s from "./guest.module.css";

// One signature entrance per other section (guest motion §10.2, T4.6 step 5). Each section has one decorative element
// whose resting pose (CSS, per theme) is the still, also in Static; an eligible arrival moves it there in the theme's
// own gesture: A a glass edge resolving, B an orbit aligning, C paper settling, D a hairline extending. Transform and
// opacity only, over the section's `--dur-intro-*`; Always's return is 40 % of it, opacity only (§10.2.1).
// shortcut: one shape pair per theme (CSS), not the drawn objects of every §10.2.2 cell (glass heart, toy blocks, paper
// corner…); draw them if the owner's phone check asks for more than the gesture.
export type Family = "home" | "zodiac" | "memories" | "album" | "guestbook" | "form" | "sent" | "settings";
const TOKEN: Record<Family, string> = {
  home: "home", zodiac: "zodiac", memories: "memories", album: "album", guestbook: "wishes", form: "form-edge", sent: "form-edge", settings: "settings",
};
// Typing settles it too where no key event comes (an IME, dictation, autofill).
const EVENTS = ["pointerdown", "keydown", "input"];
// easing: the token naming the theme's curve (§10.2.1); C's overshoot moves no scale, so nothing passes 1.04.
const GESTURE: Record<string, { from: (i: number) => Keyframe; photo: string; easing: string }> = {
  a_dreamy: { from: () => ({ opacity: 0, transform: "scale(0.94)" }), photo: "scale(0.92)", easing: "--ease-settle" },
  b_cosmic: { from: (i) => ({ opacity: 0, transform: `rotate(${i ? 24 : -24}deg) scale(0.9)` }), photo: "rotate(-4deg) scale(0.96)", easing: "--ease-settle" },
  c_cozy: { from: (i) => ({ opacity: 0, transform: `translateY(-10px) rotate(${i ? 6 : -6}deg)` }), photo: "translateY(-8px)", easing: "--ease-impact-overshoot" },
  d_elegant: { from: (i) => (i ? { opacity: 0, transform: "translateY(-6px)" } : { transform: "scaleX(0)" }), photo: "translateX(-8px)", easing: "--ease-settle" },
};

function sign(box: HTMLElement, family: Family, kind: Intro): Animation[] {
  const theme = GESTURE[document.documentElement.dataset.theme ?? ""] ?? GESTURE.a_dreamy;
  const full = msOf(`--dur-intro-${TOKEN[family]}`);
  const settle = token("--ease-settle") || "ease-out";
  const easing = token(theme.easing) || settle;
  if (kind === "short") return [...box.children].map((el) => el.animate([{ opacity: 0, offset: 0 }], { duration: full * (parseFloat(token("--intro-return-ratio")) || 0.4), easing: settle }));
  // The second piece follows a quarter in, so the whole ends on the token.
  const runs = [...box.children].map((el, i) =>
    el.animate([{ ...theme.from(i), offset: 0 }], { duration: full * 0.75, delay: i * full * 0.25, easing, fill: "backwards" }),
  );
  // Home's leading gesture takes the photo group with it (§10.2.2); names, counter and note stay still.
  const photo = family === "home" && box.closest("main")?.querySelector("#photo-stack");
  if (photo) runs.push(photo.animate([{ opacity: 0, transform: theme.photo, offset: 0 }], { duration: full, easing }));
  return runs;
}

// intro: due on this arrival or open (the caller decides eligibility and policy); onIntro when it starts (the flags).
// Not in Static, nor while nobody can see it (a hidden tab, the menu or another sheet open). A tap, a key, typing, a
// hidden tab or focus the guest moves settles it; the route's own focus (a heading) and a sheet's opening focus do not.
export function Signature({ family, intro, onIntro }: { family: Family; intro?: Intro | null; onIntro?: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const html = document.documentElement;
    const open = document.querySelector("dialog[open]");
    if (!intro || !el || html.dataset.mode !== "page" || document.hidden || document.querySelector("#guest-nav:not([aria-hidden])") || (open && !open.contains(el))) return;
    onIntro?.();
    const runs = sign(el, family, intro);
    const settle = () => runs.forEach((a) => a.finish());
    const focused = (event: FocusEvent) => !(event.target as Element).matches?.("h1, h2[tabindex='-1']") && settle();
    const hidden = () => document.hidden && settle();
    for (const name of EVENTS) addEventListener(name, settle, { capture: true });
    document.addEventListener("visibilitychange", hidden);
    const later = requestAnimationFrame(() => addEventListener("focusin", focused, { capture: true }));
    return () => {
      cancelAnimationFrame(later);
      for (const name of EVENTS) removeEventListener(name, settle, { capture: true });
      removeEventListener("focusin", focused, { capture: true });
      document.removeEventListener("visibilitychange", hidden);
      runs.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per intro: the theme and family at its start
  }, [intro]);
  return (
    <span ref={box} className={s.sig} data-sig={family} aria-hidden="true">
      <i />
      <i />
    </span>
  );
}
