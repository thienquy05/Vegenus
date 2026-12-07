"use client";
import dynamic from "next/dynamic";
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CopyKey } from "./copy";
import s from "./guest.module.css";
import { IMPACT, land, NARROW, type Intro } from "./landing";
import { NoLive, Scene } from "./motif";
import { ART, type ArtTheme } from "./together-art";

// G4's map box (T4.5, MAP.md, 3D approach §4.2 "G4 Together"): the theme's approved v5.2 face with one marker per loaded
// place that has a pin. This is the Static map and, in Page mode, the still shown until the live map has drawn. It is
// decor: hidden from assistive technology and never a tap target; the place list is the control. Searching narrows the
// list, not the map. The open place draws last, with the dashed route through its neighbours in list order. In Page mode
// a lazily loaded View draws the live map (a tilted slab with standing pins) into the box, and two buttons outside it
// turn the map in 45° steps; a clean tap on a live pin is a shortcut to the same sheet as its card (`onPick`).
export type Pin = { id: string; x: number; y: number; thumb?: string }; // x, y: basis points of the drawing (0-10000), origin top left
type T = (key: CopyKey, vars?: Record<string, string | number>) => string;

export const ART_OF: Record<string, ArtTheme> = { a_dreamy: "A", b_cosmic: "B", c_cozy: "C", d_elegant: "D" };
// Each theme's pin head (fill) and stem and foot (ink), from the approved boards.
export const FRAME: Record<ArtTheme, [string, string]> = { A: ["#ffaccb", "#fff6f0"], B: ["#ffe6a8", "#121536"], C: ["#ef7a6a", "#533221"], D: ["#fffdf7", "#22201e"] };
export const HEART = "M20 36C20 36 2 25 2 12.5C2 6 6.5 2 11.5 2C15.5 2 18.3 4.6 20 7.5C21.7 4.6 24.5 2 28.5 2C33.5 2 38 6 38 12.5C38 25 20 36 20 36Z";
export const STAR = "M22 1C24 13 30 19 42 21C30 23 24 29 22 41C20 29 14 23 2 21C14 19 20 13 22 1Z";
const EMBLEM: Record<ArtTheme, ReactNode> = {
  A: <path transform="translate(-12 -12) scale(.6)" d={HEART} />,
  B: <path transform="translate(-13.2 -12.6) scale(.6)" d={STAR} fill="#141a5c" stroke="#ffe6a8" />,
  C: (
    <>
      <circle r="11" />
      <circle r="7" fill="#f3d3a4" />
    </>
  ),
  D: (
    <>
      <ellipse rx="9.6" ry="10.8" />
      <ellipse rx="7.5" ry="8.7" fill="none" strokeWidth=".6" />
    </>
  ),
};
const LiveMap = dynamic(() => import("./three/map"), { ssr: false });

const round = (v: number) => Math.round(v * 100) / 100;
// MAP.md: a stored anchor in drawing units; turn, theme and size never change it.
export const drawing = (p: Pin): Pin => ({ ...p, x: round((p.x / 10000) * 480), y: round((p.y / 10000) * 560) });
// MAP.md: head scale by the number of visible pins (1-4, 5-12, 13-40).
export const headScale = (n: number) => (n > 12 ? 0.42 : n > 4 ? 0.68 : 1);
// The dashed route through the open place's neighbours in list order, in drawing units (numbers only).
export function routeOf(points: Pin[], selected: string | null) {
  const at = points.findIndex((p) => p.id === selected);
  if (at < 0 || points.length < 2) return "";
  const [before, current, after] = [points[(at + points.length - 1) % points.length], points[at], points[(at + 1) % points.length]];
  const bend = (from: Pin, to: Pin) => `Q${round((from.x + to.x) / 2)} ${round(Math.min(from.y, to.y) - 30)} ${to.x} ${to.y}`;
  return `M${before.x} ${before.y} ${bend(before, current)} ${bend(current, after)}`;
}
// The face with the route filled into its own dashed path, so it lies under the pins in the theme's route colour.
export const faceWith = (k: ArtTheme, route: string) => ART[k].face.replace('<path d="{{ routeD }}"', `<path data-route="" d="${route}"`);

// intro: Together's signature entrance due on this visit (guest motion §10.1), decided by the first read that answers
// (`read`): it starts only if that read worked, never later; `onIntro` when it starts (the replay flags, §10.1.4).
type Props = { pins: Pin[]; selected: string | null; t: T; onPick: (id: string) => void; intro?: Intro | null; read?: "loading" | "ready" | "error"; onIntro?: () => void };
export function TogetherMap({ pins, selected, t, onPick, intro, read, onIntro }: Props) {
  const { theme, mode } = useContext(Scene);
  const box = useRef<HTMLDivElement>(null);
  const [landing, setLanding] = useState<{ kind: Intro; effects: boolean } | null>(null);
  const due = useRef(true);
  const skip = useRef<HTMLButtonElement>(null);
  const skipped = useRef(false); // Skip pressed (pointer, keyboard or a screen reader's click): focus goes to the heading
  // Not while nobody can see it (a hidden tab, the menu or a sheet open), nor on an empty map: the welcome is kept.
  const unseen = () => document.hidden || !!document.querySelector("dialog[open], #guest-nav:not([aria-hidden])");
  const start = useEffectEvent(() => {
    if (!intro || mode !== "page" || !pins.length || unseen()) return;
    onIntro?.();
    setLanding({ kind: intro, effects: intro === "full" && !matchMedia(NARROW).matches });
  });
  useLayoutEffect(() => {
    if (!due.current || read === "loading") return;
    due.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, when the first read answers: the entrance's start
    if (read !== "error") start();
  }, [read]);

  const [steps, setSteps] = useState(0); // 45° turns to the right; the live map turns the short way between them
  const [said, setSaid] = useState("");
  const k = ART_OF[theme] ?? "A";
  const [fill, ink] = FRAME[k];
  const points = pins.map(drawing);
  // Back to front by depth; the open place last, so it stands in front.
  const ordered = points.toSorted((a, b) => Number(a.id === selected) - Number(b.id === selected) || a.y - b.y);
  const scale = headScale(points.length);
  // §10.1.5: the entrance runs once, settled at once by a tap, a key, focus moved (not onto Skip) or a hidden tab; a
  // drop to Static settles it from the shell. At rest everything is released, and Skip with focus hands it to the heading.
  useLayoutEffect(() => {
    const el = box.current;
    if (!landing || !el) return;
    const html = document.documentElement;
    html.dataset.landing = "together";
    const button = skip.current; // always rendered in Page mode
    const runs = land(el, k, landing.kind, pins.slice(0, 4).map((p) => p.id));
    let live = true;
    skipped.current = false;
    // A press on Skip keeps focus where it is (no mousedown focus on a button about to hide) and hands it to the heading.
    const settle = (event?: Event) => {
      if (event?.type === "pointerdown" && skip.current?.contains(event.target as Node)) {
        skipped.current = true;
        event.preventDefault();
      }
      runs.forEach((a) => a.finish());
    };
    const focused = (event: FocusEvent) => event.target !== skip.current && settle();
    const hidden = () => document.hidden && settle();
    for (const name of ["pointerdown", "keydown"]) addEventListener(name, settle, { capture: true });
    addEventListener("focusin", focused, { capture: true });
    document.addEventListener("visibilitychange", hidden);
    Promise.all(runs.map((a) => a.finished)).then(() => {
      if (!live) return;
      if (skipped.current || document.activeElement === skip.current) el.parentElement?.querySelector<HTMLElement>("h1")?.focus();
      setLanding(null);
    }, () => {});
    return () => {
      live = false;
      for (const name of ["pointerdown", "keydown"]) removeEventListener(name, settle, { capture: true });
      removeEventListener("focusin", focused, { capture: true });
      document.removeEventListener("visibilitychange", hidden);
      runs.forEach((a) => a.cancel());
      delete html.dataset.landing;
      // An engine that still focuses Skip on a press it was told to skip: Skip is about to hide, so the heading takes it.
      if (button && document.activeElement === button) el.parentElement?.querySelector<HTMLElement>("h1")?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the theme and pins at its start; G8 or a tap settles it first
  }, [landing]);
  const turn = (by: number) => {
    setSteps(steps + by);
    setSaid(t("together.angle", { n: ((((steps + by) * 45) % 360) + 360) % 360 }));
  };
  return (
    <>
      <div ref={box} className={s.map} data-map="" data-theme={theme} data-landing={landing ? "" : undefined} aria-hidden="true">
        {/* The whole 480 × 560 drawing with a margin: C and D draw from y 14 and A to y 512, so no art is cut off. */}
        <svg className={s.still} viewBox="-10 -10 500 580" focusable="false">
          {/* Constant approved markup from together-art.ts; the only inserted value is the route, built from numbers. */}
          <g data-art={k} dangerouslySetInnerHTML={{ __html: faceWith(k, routeOf(points, selected)) }} />
          {ordered.map((p) => {
            const open = p.id === selected;
            const height = open ? 40 : 28;
            return (
              <g key={p.id} data-pin={p.id} data-selected={open ? "" : undefined} transform={`translate(${p.x} ${p.y})`}>
                <ellipse rx={open ? 10 : 7} ry="4" fill={ink} opacity=".5" />
                <g data-ornament="">
                  <g data-head="" transform={`scale(${scale})`}>
                    <path d={`M0 0V-${height}`} stroke={ink} strokeWidth={open ? 4 : 2.5} />
                    <g transform={`translate(0 -${height})`} stroke={ink} strokeWidth="2" fill={fill}>
                      {EMBLEM[k]}
                    </g>
                  </g>
                </g>
              </g>
            );
          })}
        </svg>
        {landing && <i className={s.mapShadow} data-shadow="" />}
        {landing?.effects && (
          <div className={s.impact} data-impact="">
            {IMPACT[k].map((part, i) => (
              <i key={i} style={part.style} />
            ))}
          </div>
        )}
        {mode === "page" && (
          <NoLive key={theme}>
            <LiveMap k={k} pins={pins} selected={selected} steps={steps} box={box} onPick={onPick} />
          </NoLive>
        )}
      </div>
      {mode === "page" && (
        <MapTools>
          <button type="button" className={s.secondary} aria-label={t("together.left")} onClick={() => turn(-1)}>
            <svg viewBox="-12 -12 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M-7 1A7 7 0 1 0-4.9-5M-8-8V-3H-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className={s.secondary} aria-label={t("together.right")} onClick={() => turn(1)}>
            <svg viewBox="-12 -12 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M-7 1A7 7 0 1 0-4.9-5M-8-8V-3H-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" transform="scale(-1 1)" /></svg>
          </button>
          {/* Its box stays, hidden, outside the full entrance, so Skip coming and going never moves the places below. */}
          <button
            ref={skip}
            type="button"
            className={s.secondary}
            style={landing?.kind === "full" ? undefined : { visibility: "hidden" }}
            onClick={() => {
              skipped.current = true;
              box.current?.getAnimations({ subtree: true }).forEach((a) => a.finish());
            }}
          >
            {t("together.skip")}
          </button>
          <span id="map-angle" className={s.visuallyHidden} role="status">
            {said}
          </span>
        </MapTools>
      )}
    </>
  );
}

// The turn buttons' row. A drop to Static removes it: focus on a button goes to the section heading, not the page (its
// cleanup runs before React removes the row from the DOM).
function MapTools({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current;
    return () => {
      if (el?.contains(document.activeElement)) el.parentElement?.querySelector<HTMLElement>("h1")?.focus();
    };
  }, []);
  return (
    <div className={s.mapTools} ref={row}>
      {children}
    </div>
  );
}
