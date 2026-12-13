"use client";
import { PREFS_KEY } from "@/lib/privacy";
import dynamic from "next/dynamic";
import { Component, type ComponentType, type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Cred, GuestSummary } from "@/lib/guest";
import { Auth, leave, post, ReceiptCards, shortName, takeSaid, UpdatesSheet, type Step } from "./account";
import { chooseLang, pickLang, say, type CopyKey, type Lang } from "./copy";
import type { Intro } from "./landing";
import { Signature } from "./signature";
import { inAppBrowser } from "./browser";
import { chooseMode, hasWebgl2, msOf, token, WORLD, type Mode } from "./mode";
import { Scene } from "./motif";
import { AlbumView, baseOf, Gone, HomeView, ListView, roomItems, useMedia, useOnline, type RoomItem } from "./views";
import { signsOf, ZodiacView } from "./zodiac";
import { routeFrames, routeSnapshot } from "./route-motion";
import { LOGO_ART } from "./theme-art";
import { WorldLoading } from "./world-loading";
import s from "./guest.module.css";
import "../../../themes/a_dreamy/tokens.css";
import "../../../themes/b_cosmic/tokens.css";
import "../../../themes/c_cozy/tokens.css";
import "../../../themes/d_elegant/tokens.css";

// The guest shell (T3.1b): theme, language, the circular menu (theme system §2), the sections built so far and the
// G8 Settings sheet (guest UI §9) and the first-visit theme prompt (Q128). The guest's choices live on this device only
// (`vegenus_prefs`).
// shortcut: the theme changes without the boards' cross-fade (--dur-fast); it comes with the motion work.
export type Section = "home" | "memories" | "together" | "guestbook" | "zodiac";
const BUILT: Section[] = ["home", "memories", "together", "guestbook", "zodiac"]; // menu order
// Under /g (Home at /g/home) or /p/<name> (Home at the name itself, T3.1pc).
const SUFFIX: Record<Section, string> = { home: "/home", memories: "/memories", together: "/together", guestbook: "/wishes", zodiac: "/zodiac" };
const pathOf = (base: string, x: Section) => (x === "home" && base !== "/g" ? base : base + SUFFIX[x]);
export const THEMES = ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"];

// downgraded: 3D failed on this device after the last mode pick (3D approach §3.2 cap); a newer pick removes it.
type Prefs = { lang?: Lang; theme?: string; motion?: "reduce" | "full"; corner?: "left" | "right"; mode?: Mode; downgraded?: Exclude<Mode, "world">; intro?: "always" | "first" | "off" };
const REDUCE = "(prefers-reduced-motion: reduce)";
const noop = () => () => {};
const watchMotion = (onChange: () => void) => {
  const media = matchMedia(REDUCE);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
// T4.7: the boards' corner logo (the theme's picture; D a ribbon with its ampersand) turns into the theme's close mark
// while the menu is open (CSS on aria-expanded). Decor: the button's label names it.
// D's ribbon carries the ampersand as a drawn mark (boards), not as words: aria-hidden decoration.
const RIBBON_MARK = "&";
function Fab({ theme, mark }: { theme: string; mark?: boolean }) {
  const logo = LOGO_ART[theme];
  // Colours come from each theme's --fab-* and --ribbon-* tokens, set on the parts in CSS (T4.7 review: none in code).
  const ring = (
    <svg width="44" height="44" viewBox="0 0 44 44">
      <circle data-p="ring" cx="22" cy="22" r="20" strokeWidth="1.5" />
      <path data-p="mark" d="M15 15l14 14M29 15 15 29" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
  const close = {
    a_dreamy: ring,
    b_cosmic: ring,
    c_cozy: (
      <svg width="46" height="46" viewBox="0 0 46 46">
        <rect data-p="shadow" x="3" y="2" width="40" height="38" rx="12" />
        <rect data-p="face" x="3" y="0" width="40" height="38" rx="12" />
        <path data-p="mark" d="M16 12l14 14M30 12 16 26" strokeWidth="3" strokeLinecap="round" />
      </svg>
    ),
    d_elegant: (
      <svg width="44" height="56" viewBox="0 0 44 56">
        <path data-p="ribbon" d="M0 0 H44 V56 L22 46 L0 56 Z" />
        <path data-p="mark" d="M15 15l14 14M29 15 15 29" strokeWidth="1.6" strokeLinecap="square" />
      </svg>
    ),
  }[theme];
  return (
    <span className={s.fab} aria-hidden="true">
      <span className={s.fabArt} data-fab="art">
        {logo ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static decor picture, already sized for the button */}
            <img src={logo} alt="" width="56" height="56" />
            {/* World's boards: a small menu mark on the logo's corner (D's ribbon has none) */}
            {mark && (
              <span className={s.menuMark} data-menu-mark="">
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M3 4h10M3 8h10M3 12h10" />
                </svg>
              </span>
            )}
          </>
        ) : (
          <svg width="44" height="76" viewBox="0 0 44 76">
            <path data-p="ribbon" d="M0 0 H44 V76 L22 62 L0 76 Z" />
            <path data-p="stitch" d="M5 0 V67 M39 0 V67" strokeOpacity=".35" strokeDasharray="1.5 3" />
            <text data-p="amp" x="22" y="42" textAnchor="middle">
              {RIBBON_MARK}
            </text>
            <circle data-p="dot" cx="22" cy="53" r="2.6" />
          </svg>
        )}
      </span>
      <span className={s.fabClose} data-fab="close">
        {close}
      </span>
    </span>
  );
}

// Only values this build knows: anything else saved on the device is ignored.
export function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") ?? {};
    return {
      lang: ["en", "vi"].includes(raw.lang) ? raw.lang : undefined,
      theme: THEMES.includes(raw.theme) ? raw.theme : undefined,
      motion: ["reduce", "full"].includes(raw.motion) ? raw.motion : undefined,
      corner: ["left", "right"].includes(raw.corner) ? raw.corner : undefined,
      mode: ["world", "page", "static"].includes(raw.mode) ? raw.mode : undefined,
      // the remembered lower mode (§3.3); `true` is the cap as stored before World (T4.3): Static
      downgraded: raw.downgraded === true || raw.downgraded === "static" ? "static" : raw.downgraded === "page" ? "page" : undefined,
      intro: ["always", "first", "off"].includes(raw.intro) ? raw.intro : undefined,
    };
  } catch {
    return {};
  }
}
function canStore() {
  try {
    localStorage.setItem(`${PREFS_KEY}_probe`, "1");
    localStorage.removeItem(`${PREFS_KEY}_probe`);
    return true;
  } catch {
    return false;
  }
}
// The 3D layer (T4.2): its own chunk, requested only once the mode is Page, so a Static device never downloads it
// (3D approach §3.2). A layer that fails (the renderer cannot start, the chunk cannot load) goes away; the content,
// which never depended on it, stays (principle 1, E17).
// A layer that fails is a 3D failure like a slow scene (§3.3): remembered and announced (`onFail`). A chunk that cannot
// load (offline, a slow or blocked network) is not: the loader settles on a layer that draws nothing, the 2D art stays.
export const orNothing =
  <P,>(load: () => Promise<{ default: ComponentType<P> }>) =>
  () =>
    load().catch(() => ({ default: (() => null) as ComponentType<P> }));
const Stage = dynamic(orNothing(() => import("./three/stage")), { ssr: false });
const World = dynamic(orNothing(() => import("./three/world")), { ssr: false, loading: () => <WorldLoading /> });
// Walk-in rooms (Q185): the list stations read theirs when reached (T5.2); Home's (its photos) and Zodiac's (the
// published signs) come with the summary (T5.3 step 5).
// World (design 5 §4.3.1): the list stations, and any route below a station, open their sheet on arrival; Home, Together
// and Zodiac are the 3D object itself and keep the scene.
const listy = (x: Section, below: boolean) => below || x === "memories" || x === "guestbook";
const ROOMS: readonly Section[] = ["memories", "together", "guestbook"];
const ROOM_ITEMS = 12; // what a room holds (three/worlds/rooms.ts MAX_ITEMS): no more photos are signed for it
const INSIDE = "#inside"; // being inside a room is a history entry: the station's address with this fragment
class NoScene extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// PRD Q70: 04 Motif Relay (owner, 2026-12-06, after comparing 01 Chapter Rail and 02 Fan Portal on the T4.6 build): one
// object in the background layer carried from the origin's motif (or heading) to where the destination's will rest, run
// once per route interval and never delaying it. Caps from the comparison boards (canvas page 16), far and neighbouring
// sections, scaled by the theme's pace (--dur-route against A's 480 ms).
const CAP: [number, number] = [560, 440];
type Trip = { stops: number; from: DOMRect | null }; // sections on the way, both ends included; where the origin was drawn
const anchorOf = () => (document.querySelector("main [data-motif]") ?? document.querySelector("main h1"))?.getBoundingClientRect() ?? null;
function runRelay(el: HTMLElement, trip: Trip, to: DOMRect | null) {
  const duration = (CAP[trip.stops > 2 ? 0 : 1] * msOf("--dur-route")) / 480;
  el.getAnimations().forEach((a) => a.cancel());
  // The background is hidden (a narrow screen, the Zodiac night panel): nothing to show, nothing to hold the interval.
  if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return null;
  const size = el.offsetWidth;
  const at = (r: DOMRect | null, scale: number) =>
    `translate(${(r ? r.x + r.width / 2 : innerWidth / 2) - size / 2}px, ${(r ? r.y + r.height / 2 : innerHeight / 2) - size / 2}px) scale(${scale})`;
  const fit = (r: DOMRect | null) => Math.min(2.5, Math.max(0.4, (r?.width ?? size) / size));
  const [s0, s1] = [fit(trip.from), fit(to)];
  const mid = `translate(${innerWidth * 0.45 - size / 2}px, ${innerHeight * 0.08 - size / 2}px) scale(0.85)`;
  return el.animate(
    [
      { transform: at(trip.from, s0), opacity: 1 },
      { transform: at(trip.from, s0), opacity: 1, offset: 0.08 },
      { transform: mid, opacity: 1, offset: 0.45 },
      { transform: at(to, s1), opacity: 1, offset: 0.82 },
      { transform: at(to, s1), opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(.22,1,.36,1)" },
  );
}

type Pose = { transform: string; opacity: string };
const FOLDED: Pose = { transform: "translate(0px, 0px) scale(0.6)", opacity: "0" }; // a fan item back at the menu button
const poseOf = (li: Element): Pose => {
  const now = getComputedStyle(li); // where it is drawn now, mid-way through a move or in place
  return { transform: now.transform, opacity: now.opacity };
};
// The fan items on the menu's interval (§3), each from `from` to its place, or folded back to the button as the card
// returns; a change mid-way starts from where the items are drawn, so it reverses. A fresh open brings them out in the
// middle of the card's step-back.
function moveFan(items: HTMLElement[], from: Pose[], fold: boolean, fresh = false, interval = "--dur-menu") {
  const duration = msOf(interval);
  const easing = token("--ease-route") || "ease-out";
  return items.map((li, i) => {
    li.getAnimations().forEach((a) => a.cancel());
    if (fold) return li.animate([from[i], FOLDED], { duration, easing, fill: "forwards" });
    return li.animate([{ ...from[i], offset: 0 }], fresh ? { duration: duration / 2, delay: duration / 4, easing, fill: "backwards" } : { duration, easing });
  });
}

type Entry = Section | "auth" | "settings";
const ICONS: Record<Entry, ReactNode> = {
  home: <path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />,
  memories: <path d="M4 6h16v13H4zM4 15l5-5 4 4 3-3 4 4" />,
  together: <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  guestbook: <path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z" />,
  zodiac: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18 16l.8 2.2L21 19l-2.2.8L18 22l-.8-2.2L15 19l2.2-.8z" />,
  auth: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />,
  settings: <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" />,
};
// Section silhouettes at 24 px. Shared utility marks stay familiar.
const marks: Record<string, Record<Section, string>> = {
  a_dreamy: {
    home: "M5 19a4 4 0 0 1 0-8 7 7 0 0 1 14 0 4 4 0 0 1 0 8ZM9 13l3-3 3 3v4H9Z",
    memories: "M4 10q2-6 8-6t8 6v10H4ZM4 17l5-5 4 4 3-3 4 4M14 8h2m-1-1v2",
    together: "M12 16C1 7 8 3 12 3s11 4 0 13Zm0-13q-5 5 0 13 5-8 0-13ZM10 18h4v3h-4Z",
    guestbook: "M3 8h18v12H3ZM3 8l9 7 9-7M9 5q0-4 3-1 3-3 3 1",
    zodiac: "M15 3A9 9 0 1 0 21 15Q9 17 15 3ZM19 4v6m-3-3h6",
  },
  b_cosmic: {
    home: "M5 16a7 7 0 1 1 14 0ZM2 16h20M9 20h6M12 6V2M9 12h6",
    memories: "M3 7h5l2-3h4l2 3h5v12H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM18 10h1",
    together: "M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM5 11C-8 27 33 3 18 8",
    guestbook: "M6 12 18 5l-5 13-2-5ZM3 15h3m-1 4 3-2m2 4 1-2",
    zodiac: "M3 16 8 6l7 12 6-12M2 16h2M7 6h2m5 12h2M19 6h4m-2-2v4",
  },
  d_elegant: {
    home: "M3 9l9-6 9 6ZM6 11v7m4-7v7m4-7v7m4-7v7M3 21h18",
    memories: "M3 6h18v12H3ZM7 12l5-4 5 4-5 4Z",
    together: "M12 2l8 10-8 10-8-10ZM12 6v12M7 12h10",
    guestbook: "M4 20 18 6M7 17Q4 6 21 3q-1 7-5 9h-4l2 2q-3 3-7 3ZM11 21h9",
    zodiac: "M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2ZM5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  },
};
const icon = (name: Entry, theme: string) => {
  const path = name !== "auth" && name !== "settings" && marks[theme]?.[name];
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={theme === "d_elegant" ? 1.35 : 1.6} strokeLinecap="round" strokeLinejoin="round">
      {path ? <path d={path} /> : ICONS[name]}
    </svg>
  );
};


// memoryOnly: cookies are blocked, so this visit is not remembered (E30).
export function GuestApp(props: { summary: GuestSummary; section: Section; item?: string; cred?: Cred; memoryOnly?: boolean }) {
  const { summary, section: initial, cred, memoryOnly } = props;
  const remembered = typeof cred === "string"; // a visit run from memory: the address stays /g
  const base = baseOf(cred);
  const PATHS = Object.fromEntries(BUILT.map((x) => [x, pathOf(base, x)])) as Record<Section, string>;
  const [detail, setDetail] = useState<string | null>(props.item ?? null); // the memory open in G3
  const [changed, setChanged] = useState<Prefs | null>(null);
  const [stored, setStored] = useState(canStore);
  const [gone, setGone] = useState(false);
  const [visits, setVisits] = useState(0);
  const [section, setSection] = useState(initial);
  const [zodiacSystem, setZodiacSystem] = useState(summary.zodiac?.default_system ?? "western"); // Z2's, and World's wheel
  // Inside the station's room (World): from the address, so a reload comes back inside.
  const [inside, setInside] = useState(() => typeof location !== "undefined" && !remembered && location.hash === INSIDE);
  const [sheet, setSheet] = useState(() => !inside && listy(initial, !!props.item));
  const [rooms, setRooms] = useState<Partial<Record<Section, RoomItem[] | "failed">>>({});
  const roomFocus = useRef<"in" | "out" | null>(null);
  const pending = useRef<Section | null>(null);
  const sheetFocus = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [listMode, setListMode] = useState(false);
  // T4.6 (guest motion §3): the fan measured (the card steps back only once fan or list is known), the fan folding back
  // after a close, and the route interval running (its number, so a new choice restarts it).
  const [placed, setPlaced] = useState(false);
  const [folding, setFolding] = useState(false);
  const [routing, setRouting] = useState(0);
  const routeNumber = useRef(0);
  const outgoing = useRef<HTMLDivElement>(null);
  const fade = useRef<Animation | null>(null);
  const trip = useRef<Trip>({ stops: 2, from: null });
  const effect = useRef<Animation | null>(null); // the relay (Q70) running
  const quiet = useRef(false); // the route's own focus move, which does not settle its interval
  const [settingsOpen, setSettingsOpen] = useState(false);
  // T3.6b: the account sheet (G21-G25, Account) and the G8 row that opened it (null: the menu).
  const [auth, setAuth] = useState<{ step: Step | "updates"; opener: string | null } | null>(null);
  const [updates, setUpdates] = useState(!!summary.account?.updates); // the Member's saved Email me updates (T3.7)
  const authOpen = useRef(false);
  const settingsFocus = useRef<string | null>(null);
  const menuFocus = useRef(false);
  const [g8Status, setG8Status] = useState<CopyKey | null>(null);
  const signingOut = useRef(false);
  // "You’re signed in/out." from the page before (T3.6b review): its region is mounted empty first, then filled, so it
  // is announced; with nothing to say there is no region.
  const [saying, setSaying] = useState<CopyKey | null>(null);
  const [said, setSaid] = useState<CopyKey | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const shell = useRef<HTMLDivElement>(null); // the 3D layer's event source: taps reach the DOM first
  // How far the station card reaches up from the bottom (`--card-reach`): the room hint sits above it, however it wraps.
  const cardReach = useCallback((card: HTMLElement | null) => {
    if (!card) return;
    const measure = () => shell.current?.style.setProperty("--card-reach", `${innerHeight - card.getBoundingClientRect().top}px`);
    const seen = new ResizeObserver(measure);
    seen.observe(card);
    card.addEventListener("animationend", measure); // the card docks in from 16 px lower: measure where it rests
    return () => {
      seen.disconnect();
      card.removeEventListener("animationend", measure);
    };
  }, []);
  const nav = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const focusHeading = useRef(false);
  // Guest motion §4 G2 → G3 (T4.6 step 3): the card that opened a memory and where the list was, for Back; the next
  // album mount fades its surface in (the detail shows a larger image than the card, so there is no image carry).
  const returnTo = useRef<{ id: string; y: number } | null>(null);
  const [restore, setRestore] = useState<{ id: string; y: number } | null>(null); // what the list back from an album restores
  const [arrival, setArrival] = useState(false); // the section shown was reached from the menu or a shortcut, in Page
  // Guest motion §10.1.4 (T4.6 step 4): the section intro due on this arrival, the intros played in this visit (Always),
  // which also stands in for the page's flags on this device when storage is blocked.
  const [intro, setIntro] = useState<Intro | null>(null);
  const [albumIntro, setAlbumIntro] = useState<Intro | null>(null); // G3's (§10.2.2): one family flag for every memory
  const [settingsIntro, setSettingsIntro] = useState<Intro | null>(null); // G8's, when opened from the menu
  const played = useRef(new Set<string>());
  const surface = useRef(false);
  const wasOpen = useRef(false);
  const promptDialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<string | null>(null); // the prompt's choice before Continue
  const [picked, setPicked] = useState(false); // a choice was made in the prompt: announce if it cannot be kept

  // localStorage exists only in the browser: the server renders an empty shell and nothing themed flashes; until
  // the guest changes something, the saved choices are read as they are.
  const browser = useSyncExternalStore(noop, () => true, () => false);
  const systemReduce = useSyncExternalStore(watchMotion, () => matchMedia(REDUCE).matches, () => false);
  const prefs = changed ?? (browser ? readPrefs() : null);
  const ready = prefs !== null;

  const lang = chooseLang(prefs?.lang, browser ? navigator.languages : [], summary.languages_ready, summary.default_lang);
  const suggested = summary.theme && THEMES.includes(summary.theme) ? summary.theme : "a_dreamy";
  // Q128: no theme saved on this device (or for this visit) yet means the first-visit prompt, over Home.
  const prompting = prefs !== null && !prefs.theme;
  const theme = (prompting && preview) || prefs?.theme || suggested;
  const reduce = prefs?.motion ? prefs.motion === "reduce" : systemReduce;
  const corner = prefs?.corner ?? "left";
  // Decided before any 3D is requested (3D approach §3.2), so a Static device never downloads it. One probe per visit,
  // once the first content is on screen and the browser is idle (principle 1, §6.1), so the 3D chunk that Page then
  // requests never competes with it; Static, which requests nothing, until then. Safari has no requestIdleCallback.
  // Opening G8 first probes at once, so G8 never says "3D isn't available" only because the probe has not run. The probe
  // creates a WebGL context, so it runs outside state updaters, which React may call twice.
  const [webgl, setWebgl] = useState(false);
  const probed = useRef(false);
  const probe = useCallback(() => {
    if (probed.current) return;
    probed.current = true;
    setWebgl(hasWebgl2());
  }, []);
  const showSettings = () => {
    probe();
    setSettingsOpen(true);
  };
  useEffect(() => {
    let idle = 0;
    const frame = requestAnimationFrame(() => {
      idle = typeof requestIdleCallback === "function" ? requestIdleCallback(probe, { timeout: 2000 }) : window.setTimeout(probe, 200);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle);
      else clearTimeout(idle);
    };
  }, [probe]);
  const device = browser ? (navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number }) : undefined;
  const { mode, locked } = chooseMode({
    webgl,
    reduce,
    pick: prefs?.mode,
    capped: prefs?.downgraded,
    saveData: device?.connection?.saveData,
    deviceMemory: device?.deviceMemory,
    inApp: !!device && inAppBrowser(device.userAgent),
    world: WORLD,
  });
  const t = (key: CopyKey, vars?: Record<string, string | number>) => say(key, lang, vars);
  const now = useRef({ mode, section, inside, sheet });
  useEffect(() => {
    now.current = { mode, section, inside, sheet };
  });
  // Deep links wait for the flight before opening the item sheet.
  const reach = useCallback((x: Section, below: boolean) => {
    if (now.current.mode !== "world") return;
    const flying = x !== now.current.section && document.documentElement.dataset.scene === "live";
    pending.current = flying && listy(x, below) ? x : null;
    setSheet(!flying && listy(x, below));
  }, []);
  const arrive = useCallback((x: string) => {
    if (pending.current !== x) return;
    pending.current = null;
    sheetFocus.current = true;
    setSheet(true);
  }, []);
  const opener = useRef<HTMLElement | null>(null); // a scene target that opened the sheet gets focus back (a sign)
  const openSheet = (from?: HTMLElement) => {
    pending.current = null;
    sheetFocus.current = true;
    opener.current = from ?? null;
    setSheet(true);
  };
  // The drag-down handle: a pull of 64 px or more closes the sheet.
  const dragSheet = (event: React.PointerEvent) => {
    const y = event.clientY;
    const up = (e: PointerEvent) => {
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      if (e.type === "pointerup" && e.clientY - y >= 64) closeSheet();
    };
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };
  // World: a sent wish (T5.3) closes the sheet, its envelope drops into the post box (`letters` counts them), and 0.9 s on
  // the status note says it was sent, for 3.6 s (guest motion §8.1).
  const [letters, setLetters] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef(0);
  useEffect(() => () => clearTimeout(noteTimer.current), []);
  const showNote = (text: string, after = 0) => {
    clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => {
      setNote(text);
      noteTimer.current = window.setTimeout(() => setNote(null), 3600);
    }, after);
  };
  const posted = (text: string) => {
    closeSheet();
    setLetters((n) => n + 1);
    showNote(text, 900);
  };
  // World, Together (T5.3): the open place is kept here, so a pin opens it and its lift follows previous and next. A
  // place opened from a pin closes back to the scene (as on the boards); one opened from the list returns to the list.
  const [place, setPlace] = useState<string | null>(null);
  const [placeAt, setPlaceAt] = useState(section);
  if (placeAt !== section) {
    setPlaceAt(section);
    setPlace(null);
  }
  const fromPin = useRef(false);
  const pickPlace = (id: string | null) => {
    setPlace(id);
    if (id || !fromPin.current) return;
    fromPin.current = false;
    closeSheet();
  };
  const openPin = (id: string, from: HTMLElement) => {
    fromPin.current = true;
    setPlace(id);
    openSheet(from);
  };
  // The map turns 45° a press; the angle is announced (and shown) in the status note.
  const [mapTurn, setMapTurn] = useState(0);
  const turnMap = (by: number) => {
    const next = mapTurn + 45 * by;
    setMapTurn(next);
    showNote(t("world.angle", { n: ((next % 360) + 360) % 360 }));
  };
  const closeSheet = () => {
    setSheet(false);
    const from = opener.current;
    opener.current = null;
    requestAnimationFrame(() => (from?.isConnected ? from : document.getElementById("world-open"))?.focus());
  };
  useEffect(() => {
    if (!sheet || !sheetFocus.current) return;
    sheetFocus.current = false;
    shell.current?.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [sheet]);
  const onGone = useCallback(() => {
    setGone(true);
    setMenuOpen(false); // nothing of the page stays: no open menu, its Escape listener or a moved card (§7)
  }, []);
  const online = useOnline();
  // World: a room's items load when its station is reached (all places, otherwise the first page; Page and Static never ask).
  // shortcut: labels keep the language of the first load, until T5.3 moves the rooms onto the views' own data.
  const roomOf = ROOMS.includes(section) ? section : null;
  const signs = signsOf(summary.zodiac?.partners ?? [], zodiacSystem, lang);
  const own: RoomItem[] | null =
    section === "home" ? (summary.home?.picks ?? []).map((p, i, all) => ({ id: p.id, label: t("home.photo", { n: i + 1, total: all.length }), photo: p.id }))
    : section === "zodiac" ? signs.labels.map((label, k) => ({ id: `sign:${k}`, label }))
    : null;
  const read = own ?? (roomOf ? rooms[roomOf] : undefined);
  const loaded = section === "together" && Array.isArray(read) ? read.filter((x) => x.map) : read; // Together's room holds the pinned places
  const room = Array.isArray(loaded) && loaded.length ? loaded : undefined;
  // Back outside and Escape: through history when the room has its entry, else in place (a reload, a visit from memory).
  const leaveRoom = useCallback(() => {
    roomFocus.current = "out";
    if (history.state?.room) return history.back();
    if (location.hash === INSIDE) history.replaceState(null, "", location.pathname);
    setInside(false);
  }, []);
  useEffect(() => {
    if (mode !== "world" || !roomOf || loaded) return;
    let live = true;
    const stop = new AbortController();
    roomItems(roomOf as "memories" | "together" | "guestbook", lang, cred, stop.signal).then(
      (r) => live && setRooms((o) => ({ ...o, [roomOf]: r })),
      (e) => {
        if (!live) return;
        if (e instanceof Gone) return onGone(); // the token no longer opens the page, as for every other read
        setRooms((o) => ({ ...o, [roomOf]: "failed" }));
        // A room that cannot be read returns to the station with the read failure and Try again (focus on the door).
        if (!now.current.inside || now.current.section !== roomOf) return;
        leaveRoom();
        setSaying("state.readFailed");
      },
    );
    return () => {
      live = false;
      stop.abort(); // leaving the station ends the read of the remaining place pages
    };
  }, [mode, roomOf, loaded, lang, cred, leaveRoom, onGone]);
  // The Memories frames in World: the thumbs of the first three memories with a photo, signed once the room is read.
  const framed = mode === "world" && Array.isArray(rooms.memories) ? rooms.memories.flatMap((x) => x.photo ?? []).slice(0, 3) : [];
  const { urls: frameUrls } = useMedia(framed, "thumb", cred, onGone);
  // Inside a room: the thumbs of its items' photos (Home's photos, the memories', a place's on its pin).
  const shots = mode === "world" && inside && room && !(section === "together" && room.length > ROOM_ITEMS) ? room.slice(0, ROOM_ITEMS).flatMap((x) => x.photo ?? []) : [];
  const { urls: shotUrls } = useMedia(shots, "thumb", cred, onGone);
  // Nothing to walk into (a station without a room, a room with nothing in it, e.g. a reload of /g/home#inside): out at once.
  const empty = mode === "world" && inside && ((!roomOf && !own) || (Array.isArray(loaded) && !loaded.length));
  useEffect(() => {
    if (empty) (async () => leaveRoom())(); // still at once: the async wrapper only keeps the set-state-in-effect lint quiet, as below
  }, [empty, leaveRoom]);
  const enter = () => {
    pending.current = null; // entering a room takes precedence over a queued item sheet
    if (loaded === "failed") setRooms((o) => ({ ...o, [section]: undefined })); // read again; the dive holds meanwhile
    if (!remembered) history.pushState({ room: true }, "", PATHS[section] + INSIDE);
    roomFocus.current = "in";
    setSheet(false);
    setInside(true);
  };
  const retryRoom = () => {
    setSaying(null);
    setSaid(null);
    enter();
  };
  useEffect(() => {
    const to = roomFocus.current;
    roomFocus.current = null;
    if (to) document.getElementById(to === "in" ? "world-station" : "world-enter")?.focus({ preventScroll: true });
  }, [inside]);
  // The prompt opens as a native modal on the checked card; Continue, Not now, Close and Escape all end on Home's heading.
  const promptWasOpen = useRef(false);
  useEffect(() => {
    const d = promptDialog.current;
    if (prompting && d && !d.open) {
      d.showModal();
      d.querySelector<HTMLInputElement>("input[type=radio]:checked")?.focus();
    }
    if (!prompting && promptWasOpen.current) document.querySelector<HTMLElement>("main h1")?.focus();
    promptWasOpen.current = prompting;
  }, [prompting]);
  const finishPrompt = (chosen: string) => {
    setPreview(null);
    change({ theme: chosen });
  };

  // The access-gone notice takes focus, so it is spoken and focus does not fall to the page.
  useEffect(() => {
    if (gone) document.querySelector<HTMLElement>("main h1")?.focus();
  }, [gone]);

  useEffect(() => {
    if (!ready) return;
    const html = document.documentElement;
    html.dataset.theme = theme;
    html.lang = lang;
    if (reduce) html.dataset.motion = "reduce";
    else delete html.dataset.motion;
    html.dataset.mode = gone ? "static" : mode; // the access-gone notice is the plain page, never World's sheet
  }, [ready, theme, lang, reduce, mode, gone]);

  const change = (next: Prefs) => {
    const merged = { ...prefs, ...next };
    setChanged(merged);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
      setStored(true);
    } catch {
      setStored(false);
    }
  };

  // 3D failed (3D approach §3.3: too slow, or a lost context): a step down to `to`, remembered as the cap until the guest
  // picks a mode again, and announced once with the way back to G8. Never up again by itself.
  const downgrade = (to: Exclude<Mode, "world"> = "static") => {
    change({ downgraded: to });
    setSaying("settings.lighter");
  };
  // A G8 mode pick clears the cap, and the notice of the last downgrade, so another downgrade is announced again.
  const pickMode = (m: Mode) => {
    change({ mode: m, downgraded: undefined });
    if (saying === "settings.lighter") {
      setSaying(null);
      setSaid(null);
    }
  };

  // Back and forward between sections, when the address follows them (not in a visit run from memory).
  useEffect(() => {
    if (remembered) return;
    const albumOf = new RegExp(`^${base}/memories/([0-9a-f-]{36})$`, "i"); // G3's address
    const back = () => {
      const album = albumOf.exec(location.pathname);
      const found = album ? "memories" : BUILT.find((x) => pathOf(base, x) === location.pathname);
      const into = location.hash === INSIDE;
      const out = now.current.inside && !into && found === now.current.section; // out of the room: the sheet stays closed
      const keepList = !into && found === "memories" && found === now.current.section && now.current.sheet;
      if (found && !out) reach(found, (!!album && !into) || keepList);
      if (into) {
        pending.current = null;
        setSheet(false);
        if (found) setRooms((o) => (o[found] === "failed" ? { ...o, [found]: undefined } : o));
      }
      setInside(into);
      if (found) setSection(found);
      setDetail(album ? album[1] : null);
      setArrival(false); // Back and Forward restore, never replay an entrance (guest motion §4)
      setIntro(null);
      setAlbumIntro(null);
      // The list back from an album restores its card (guest motion §4), as often as Back and Forward come back to it; the
      // point is dropped once history leaves Memories. An album focuses its own heading once read.
      if (found !== "memories") returnTo.current = null;
      const point = !album && found === "memories" ? returnTo.current : null;
      setRestore(point);
      focusHeading.current = !album && !point && !roomFocus.current; // leaving a room by its button focuses the door
      setVisits((n) => n + 1);
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [remembered, base, reach]);

  // An open fan folds back (inert, hidden from assistive technology) and goes when folded; Static and the list go at once.
  const closeMenu = useCallback((refocus: boolean, route = false) => {
    const fan = nav.current;
    if (fan && !fan.inert && fan.className === s.fan && document.documentElement.dataset.mode === "page") {
      const items = [...fan.querySelectorAll("li")];
      const moves = moveFan(items, items.map(poseOf), true, false, route ? "--dur-route" : "--dur-menu");
      setFolding(true);
      Promise.all(moves.map((a) => a.finished)).then(() => setFolding(false), () => {}); // a reopen cancels the fold
    }
    setMenuOpen(false);
    setListMode(false);
    setPlaced(false);
    if (refocus) menuButton.current?.focus();
  }, []);
  const openMenu = () => {
    setFolding(false);
    setMenuOpen(true);
  };

  // Open: focus the first item; a fan with an item off screen or two items touching becomes the labelled list
  // (theme system §2 Fallback), measured before paint so the fan never flashes. Reopened while folding (the screen may
  // have turned meanwhile), the places are measured again and the items come out from where they are drawn.
  useLayoutEffect(() => {
    if (!menuOpen || !nav.current) return;
    const lis = [...nav.current.querySelectorAll("li")];
    const midway = lis.some((li) => li.getAnimations().length) ? lis.map(poseOf) : null;
    lis.forEach((li) => li.getAnimations().forEach((a) => a.cancel())); // measure the places, not the motion
    // Each item's bubble and label; they never touch another item's.
    const items = lis.map((li) => [...li.querySelectorAll("a > span, button > span")].map((x) => x.getBoundingClientRect()));
    const outside = (r: DOMRect) => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight;
    // The bubbles are round: two touch when their centres are closer than a bubble, not when their boxes' corners meet.
    const round = (x: DOMRect, y: DOMRect) => Math.hypot(x.x - y.x, x.y - y.y) < x.width;
    const clash = items.some((a, i) => items.slice(i + 1).some((b) => a.some((x, m) => b.some((y, n) => (m === 0 && n === 0 ? round(x, y) : overlap(x, y))))));
    if (!listMode && (items.flat().some(outside) || clash)) setListMode(true);
    else if (!listMode && document.documentElement.dataset.mode === "page") moveFan(lis, midway ?? lis.map(() => FOLDED), false, !midway);
    setPlaced(true);
    quiet.current = true; // the menu's own focus move does not settle a running interval (or the fan coming out)
    nav.current.querySelector<HTMLElement>("a, button")?.focus();
    quiet.current = false;
    const escape = (event: KeyboardEvent) => event.key === "Escape" && closeMenu(true);
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, [menuOpen, listMode, closeMenu]);

  // Only the flags, under a page-scoped key; nothing about the guest or the content (§10.1.4, privacy design §2).
  const introKey = `vegenus:intro:${base}:v1`;
  const seen = (): string[] => {
    try {
      const flags = JSON.parse(localStorage.getItem(introKey) ?? "{}")?.seen;
      return Array.isArray(flags) ? flags : [];
    } catch {
      return [];
    }
  };
  // First time only: once per page on this device; Always: in full once per visit, then the short settle; Off: none.
  const introFor = (x: string): Intro | null => {
    const choice = prefs?.intro ?? "first";
    if (choice === "off") return null;
    if (choice === "always") return played.current.has(x) ? "short" : "full";
    return seen().includes(x) || played.current.has(x) ? null : "full"; // `played`: a write that failed this visit
  };
  // Seen when it starts (a skip counts too).
  const markPlayed = (x: string) => {
    played.current.add(x);
    const flags = [...new Set([...seen(), x])];
    try {
      localStorage.setItem(introKey, JSON.stringify({ seen: flags }));
    } catch {
      // blocked or full storage: `played` keeps it for the visit
    }
  };

  const go = (next: Section) => {
    const moving = next !== section || detail !== null;
    returnTo.current = null;
    setRestore(null);
    const animate = moving && mode === "page";
    const main = shell.current?.querySelector("main");
    if (animate && main && outgoing.current) {
      const snapshot = routeSnapshot(main);
      snapshot.style.marginTop = `${-scrollY}px`;
      outgoing.current.replaceChildren(snapshot);
    }
    closeMenu(false, animate);
    if (moving) window.scrollTo({ top: 0, behavior: "instant" });
    reach(next, false);
    setInside(false); // a station from the menu leaves the room first; the scene flies once out
    if (moving && saying === "state.readFailed") {
      setSaying(null);
      setSaid(null);
    }
    focusHeading.current = true;
    setSection(next);
    setDetail(null);
    setVisits((n) => n + 1); // choosing the section already shown still moves focus to its heading
    if (!remembered && (location.pathname !== PATHS[next] || location.hash)) history.pushState(null, "", PATHS[next]);
    setArrival(moving && mode === "page");
    setIntro(moving && mode === "page" ? introFor(next) : null);
    if (moving && mode === "page") {
      // Static and Reduce motion: 0 ms, no interval (§6). The way there, measured before the origin goes: the sections
      // passed in menu order and where the origin's motif (or heading) is drawn now, on the stepped-back card or not.
      const order = BUILT.filter((x) => summary.sections.includes(x));
      const [a, b] = [order.indexOf(section), order.indexOf(next)];
      trip.current = { stops: a < 0 || b < 0 ? 2 : Math.max(2, Math.abs(a - b) + 1), from: anchorOf() };
      setRouting(++routeNumber.current);
    }
  };
  // G3 from a memory card: its own address (not in a visit run from memory); the album focuses its heading once read.
  // The album's Back row: through history when the album has its entry; in a visit run from memory (no entry) the same
  // restore as Back; from a directly opened album, the list as from the menu.
  const backFromAlbum = () => {
    const point = returnTo.current;
    if (history.state?.album) history.back();
    else if (!point) {
      go("memories");
      if (mode === "world") openSheet();
    }
    else {
      returnTo.current = null;
      setDetail(null);
      setArrival(false);
      setRestore(point);
    }
  };
  const openAlbum = (id: string) => {
    returnTo.current = { id, y: scrollY };
    surface.current = mode === "page";
    setIntro(null); // the list's own entrance is spent: the way back never replays it
    setAlbumIntro(mode === "page" ? introFor("album") : null);
    setDetail(id);
    if (!remembered) history.pushState({ album: true }, "", `${base}/memories/${id}`);
  };
  useLayoutEffect(() => {
    const main = shell.current?.querySelector("main");
    if (!detail || !surface.current || !main) return;
    surface.current = false;
    main.animate([{ opacity: "0" }, { opacity: "1" }], { duration: msOf("--dur-reveal"), easing: token("--ease-route") || "ease-out" });
  }, [detail]);
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    quiet.current = true;
    // World with the sheet closed: the station's heading (the scene is the content).
    const target = mode === "world" && !sheet ? "#world-station" : "main h1";
    shell.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    quiet.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the mode and sheet of the render that moved
  }, [visits]);

  // The route interval (guest motion §3, §7): the route, history and focus have already changed; the destination's
  // content fades in from 20 % of `--dur-route` while the card expands. The inert outgoing content overlaps it until
  // 35 %. A tap, a key, focus moved by the guest, a hidden tab or Back settles the interval at once.
  useLayoutEffect(() => {
    const main = shell.current?.querySelector("main");
    if (!routing || !main) return;
    const { exit, enter } = routeFrames(token("--motion-enter-distance") || "0px", token("--ease-route") || "ease-out");
    const snapshot = outgoing.current?.firstElementChild;
    const duration = msOf("--dur-route");
    const leaving = snapshot?.animate(exit, { duration, fill: "forwards" });
    fade.current?.cancel();
    // The Q70 transition ends where the destination will rest, measured before the content's entrance offset: the
    // card's own return is seeked to its end and back in this task (a seek, not finish(), which would end the CSS
    // transition for good; the finished check a seek queues runs after the restore, so no event fires).
    const card = main.parentElement!;
    const returning = card.getAnimations();
    const was = returning.map((a) => a.currentTime);
    returning.forEach((a) => (a.currentTime = Number(a.effect?.getComputedTiming().endTime ?? 0)));
    const to = anchorOf();
    returning.forEach((a, i) => (a.currentTime = was[i] ?? 0));
    const run = main.animate(enter, { duration });
    fade.current = run;
    const decor = shell.current?.querySelector<HTMLElement>('[data-fx="relay"]');
    const fx = decor && shell.current?.dataset.surface !== "night" ? runRelay(decor, trip.current, to) : null;
    effect.current = fx;
    // The interval lasts until the content and the transition have both arrived (a far rail outlasts the route), so
    // the settle listeners and the resting stage stay for the whole of it.
    Promise.all([run.finished, fx?.finished]).then(() => {
      if (fade.current !== run) return;
      fade.current = null;
      snapshot?.remove();
      setRouting(0);
    }, () => {});
    // Settling ends the card's own return and the fan's fold too, so the live Views never come back over a moving card.
    const settle = () => {
      run.finish();
      leaving?.finish();
      snapshot?.remove();
      effect.current?.finish();
      main.parentElement?.getAnimations().forEach((a) => a.finish());
      nav.current?.getAnimations({ subtree: true }).forEach((a) => a.finish());
      shell.current?.querySelector("[data-night-ground]")?.getAnimations().forEach((a) => a.finish());
    };
    const focused = () => !quiet.current && settle();
    const hidden = () => document.hidden && settle();
    const events = ["pointerdown", "keydown", "popstate"];
    for (const name of events) addEventListener(name, settle, { capture: true });
    addEventListener("focusin", focused, { capture: true });
    document.addEventListener("visibilitychange", hidden);
    return () => {
      for (const name of events) removeEventListener(name, settle, { capture: true });
      removeEventListener("focusin", focused, { capture: true });
      document.removeEventListener("visibilitychange", hidden);
      snapshot?.remove();
    };
  }, [routing]);

  // World: Escape closes the sheet, unless the menu or a dialog above it takes Escape itself.
  const sheetUp = mode === "world" && sheet && !menuOpen && !settingsOpen && !auth;
  useEffect(() => {
    if (!sheetUp) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      setSheet(false);
      requestAnimationFrame(() => document.getElementById("world-open")?.focus());
    };
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, [sheetUp]);

  // World: Escape leaves a room, unless the sheet, the menu or a dialog above it (G8) takes Escape itself.
  const roomUp = mode === "world" && inside && !sheet && !menuOpen && !settingsOpen && !auth;
  useEffect(() => {
    if (!roomUp) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) leaveRoom();
    };
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, [roomUp, leaveRoom]);

  // Static or Reduce motion arriving mid-way (a live toggle, a downgrade) settles everything at once (§6).
  const wasWorld = useRef(false);
  useEffect(() => {
    // A World-only control that had focus (the station bar, a label, an item) is gone: the page's heading takes focus.
    if (wasWorld.current && mode !== "world" && document.activeElement === document.body) shell.current?.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
    wasWorld.current = mode === "world";
    if (mode === "page") return;
    // fades, Q70, menu, entrances, signatures (G8 too); an endless one (the loading ring) has no end to jump to
    for (const a of shell.current?.getAnimations({ subtree: true }) ?? []) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  }, [mode]);

  // While the card is moved the stage rests and each motif box shows its still (§3; `three/stage.tsx`, CSS).
  const moved = !gone && mode === "page" && ((menuOpen && placed && !listMode) || folding || routing > 0);
  useEffect(() => {
    if (!moved) return;
    const html = document.documentElement;
    html.dataset.card = "moved";
    return () => void delete html.dataset.card;
  }, [moved]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (settingsOpen && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>(settingsFocus.current ?? "input[name=lang]:checked")?.focus();
      settingsFocus.current = null;
    }
    if (!settingsOpen && d.open) d.close();
    // Back to the menu button once it is shown again (it is hidden while the sheet is open, Q68); not when the account
    // sheet took Settings' place.
    if (!settingsOpen && wasOpen.current && !authOpen.current) menuButton.current?.focus();
    wasOpen.current = settingsOpen;
  }, [settingsOpen]);

  // Not while the first-visit theme prompt is open: the modal makes the page, and this region, inert.
  const shown = !!prefs && !prompting;
  useEffect(() => {
    if (!shown) return;
    const word = takeSaid();
    (async () => {
      if (word === "out") setSaying("account.signedOut");
      else if (word === "in" && summary.account) setSaying("account.memberSignedIn");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is first shown
  }, [shown]);
  useEffect(() => {
    if (!saying) return;
    (async () => setSaid(saying))();
  }, [saying]);
  useEffect(() => {
    if (auth || !menuFocus.current) return;
    menuFocus.current = false;
    menuButton.current?.focus();
  }, [auth]);
  // From G8 the sheet replaces Settings; closing it restores Settings with focus on the row that opened it.
  const openAuth = (step: Step | "updates", opener: string | null) => {
    authOpen.current = true;
    if (opener) {
      dialog.current?.close();
      setSettingsOpen(false);
    }
    setAuth({ step, opener });
  };
  const closeAuth = () => {
    authOpen.current = false;
    if (auth?.opener) {
      settingsFocus.current = `#${auth.opener}`;
      showSettings();
    } else menuFocus.current = true;
    setAuth(null);
  };
  // Sign out, then read access again: a token guest keeps reading, a Published page stays, a Member without a token
  // lands on the built entry selector (G-E1, G-E2).
  const g8SignOut = async () => {
    if (!online) return setG8Status("account.offline");
    if (signingOut.current) return; // one request for two presses
    signingOut.current = true;
    setG8Status(null);
    if ((await post("/api/account/logout", {})).status === 200) return leave("out");
    signingOut.current = false;
    setG8Status("account.error");
  };

  if (!prefs) return <div className={s.shell} aria-busy="true" />;
  // The four themes as native radios, each card in its own tokens; the owner's suggestion carries a text badge.
  const themeCards = (name: string, checked: string, pick: (id: string) => void) => (
    <fieldset className={s.group}>
      <legend>{t("theme.legend")}</legend>
      <div className={s.themeCards}>
        {THEMES.map((id) => (
          <label key={id} className={s.themeCard} data-theme={id}>
            <input type="radio" name={name} value={id} checked={checked === id} onChange={() => pick(id)} />
            <span className={s.themeName}>{t(`theme.${id}` as CopyKey)}</span>
            {id === summary.theme && <span className={s.badge}>{t("theme.suggested")}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
  // Access gone mid-visit (token rotated, page Private or the section turned off; token flow §6): what was shown
  // goes, and one neutral line stays, the same for every cause.
  if (gone)
    return (
      <div className={s.shell}>
        <div className={s.page}>
          <main className={s.main}>
            <h1 tabIndex={-1}>{t("state.gone")}</h1>
          </main>
        </div>
      </div>
    );
  const account = summary.account ?? null;
  const items: Entry[] = [...BUILT.filter((x) => summary.sections.includes(x)), "auth", "settings"];
  const step = items.length > 1 ? 90 / (items.length - 1) : 0;
  // The boards fan six items on a 200 px quarter arc. A seventh (Sign in, Q77) gets a taller arc and a wider last step,
  // where the labels hang lowest, so no bubble or label touches another on a 390 px phone (T4.7).
  const seven = items.length === 7;
  const [rx, ry] = seven ? [214, 262] : [200, 200];
  const entry = (name: Entry, i: number) => {
    const angle = ((seven ? [0, 14, 28, 42, 57, 72, 90][i] : i * step) * Math.PI) / 180;
    // --c/--s place the label outward along the radius, as on the approved menu boards.
    const style = {
      "--x": `${Math.round(Math.cos(angle) * rx) * (corner === "right" ? -1 : 1)}px`,
      "--y": `${Math.round(Math.sin(angle) * ry)}px`,
      "--c": Math.cos(angle).toFixed(3),
      "--s": Math.sin(angle).toFixed(3),
    } as CSSProperties;
    const inner = (
      <>
        <span className={s.bubble}>{icon(name, theme)}</span>
        <span className={s.chip}>{t(name === "auth" ? (account ? "account.title" : "account.signIn") : `nav.${name}`)}</span>
      </>
    );
    return (
      <li key={name} style={style}>
        {name === "settings" || name === "auth" ? (
          <button
            type="button"
            className={s.item}
            onClick={() => {
              closeMenu(false);
              if (name === "auth") openAuth(account ? "account" : "signin", null);
              else {
                setSettingsIntro(mode === "page" ? introFor("settings") : null);
                showSettings();
              }
            }}
          >
            {inner}
          </button>
        ) : (
          <a href={PATHS[name]} className={s.item} aria-current={name === section ? "page" : undefined} onClick={(event) => { event.preventDefault(); go(name); }}>
            {inner}
          </a>
        )}
      </li>
    );
  };

  return (
    <div
      ref={shell}
      className={s.shell}
      data-corner={corner}
      data-surface={section === "zodiac" ? "night" : undefined}
      data-sheet={(mode === "world" && sheet) || undefined}
    >
      <div className={s.ground} data-ground="" data-section={section} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <b data-fx="relay" />
      </div>
      <div className={s.nightGround} data-night-ground="" aria-hidden="true" />
      {mode === "page" && (
        <NoScene onFail={() => downgrade()}>
          <Stage eventSource={shell} onFail={() => downgrade()} />
        </NoScene>
      )}
      {mode === "world" && (
        <NoScene onFail={() => downgrade()}>
          <World
            stations={items.flatMap((x) => (x === "auth" || x === "settings" ? [] : [{ id: x, label: t(`nav.${x}`) }]))}
            at={section}
            sheet={sheet}
            theme={theme}
            labels={t("world.labels")}
            signs={signs}
            home={{ names: summary.names.filter(Boolean).join(" & "), note: pickLang(lang, [[summary.home?.lang, summary.home?.body], [summary.home?.lang_alt, summary.home?.body_alt]])?.text ?? null }}
            post={letters}
            places={(Array.isArray(rooms.together) ? rooms.together : []).flatMap((x, i) => (x.map ? [{ id: x.id, label: x.label ?? `${t("nav.together")} ${i + 1}`, lang: x.label ? x.lang : undefined, x: x.map.x, y: x.map.y }] : []))}
            place={place}
            onPlace={openPin}
            mapTurn={(mapTurn * Math.PI) / 180}
            photos={framed.map((id) => frameUrls[id] ?? "")}
            inside={inside}
            loading={t("state.loading")}
            items={room?.map((x, i) => ({
              id: x.id, label: x.label ?? `${t(`nav.${section}`)} ${i + 1}`, lang: x.label ? x.lang : undefined,
              date: x.date, body: x.body, map: x.map ?? undefined, photo: x.photo && (shotUrls[x.photo] ?? ""),
            }))}
            itemsLabel={t(section === "together" ? "world.places" : "world.items")}
            hint={t("world.hint")}
            onGo={(x) => go(x as Section)}
            onOpen={openSheet}
            onEnter={enter}
            onArrive={arrive}
            onFail={(why) => downgrade(why === "slow" ? "page" : "static")}
            onLost={() => !now.current.sheet && openSheet()}
          />
        </NoScene>
      )}
      {mode === "world" && (
        <footer className={s.stationBar} data-chrome="" ref={cardReach}>
          {icon(section, theme)}
          <h2 id="world-station" tabIndex={-1}>
            {t(`nav.${section}`)}
          </h2>
          <div className={s.stationActions}>
            {/* Together's map turns 45° a press (design 5 §4.3.1). */}
            {([["world-turn-left", -1, "world.turnLeft", "M9 7H5V3M5.5 7a8 8 0 1 1-1.3 8"], ["world-turn-right", 1, "world.turnRight", "M15 7h4V3M18.5 7a8 8 0 1 0 1.3 8"]] as const).map(([id, by, label, d]) => (
              <button key={id} id={id} type="button" className={s.secondary} hidden={section !== "together" || inside} aria-label={t(label)} onClick={() => turnMap(by)}>
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d={d} />
                </svg>
              </button>
            ))}
            {/* The door appears with the first drawn frame (CSS: the live scene); a station without a room has none. */}
            <button id="world-enter" type="button" className={`${s.secondary} ${s.stationAction} ${s.door}`} hidden={inside || (!roomOf && !own) || (Array.isArray(loaded) && !loaded.length)} aria-label={t("world.enter", { s: t(`nav.${section}`) })} onClick={enter}>
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M6 21V4.5L14 3v18M14 21h4V6h-4M11 12v1" />
              </svg>
              {t("world.enterAction")}
            </button>
            <button id="world-exit" type="button" className={`${s.secondary} ${s.stationAction}`} hidden={!inside} aria-label={t("world.exit")} onClick={leaveRoom}>
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M10 6 4 12l6 6M4 12h16" />
              </svg>
              {t("world.exit")}
            </button>
            {/* Last, in accent (boards): the sheet; also inside a room. */}
            <button id="world-open" type="button" className={`${s.secondary} ${s.stationAction} ${s.openSheet}`} hidden={sheet} aria-label={t("world.open", { s: t(`nav.${section}`) })} onClick={() => openSheet()}>
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M4 6h16v12H4zM15 6v12" />
              </svg>
              {t("world.openAction")}
            </button>
          </div>
        </footer>
      )}
      {mode === "world" && summary.names.some(Boolean) && (
        // The boards' names pill beside the corner logo; on the phone and tablet it steps aside while the sheet is up.
        <p className={s.worldNames} data-names="" data-chrome="">
          {summary.names.filter(Boolean).flatMap((n, i) => (i ? [" ", <span key={i}>{"&"}</span>, ` ${n}`] : [n]))}
        </p>
      )}
      {/* World: one polite region over the scene, mounted and empty until a message is written into it (offline first;
          the read failure with Try again), so it is heard and seen with the sheet closed (design 5 §4.3.1 States). */}
      {mode === "world" && (
        <div className={s.worldStatus} data-chrome="">
          <p id="guest-said" role="status">
            {!online ? t("state.offline") : note ?? (said && (said !== "state.readFailed" || loaded === "failed") ? t(said) : "")}
          </p>
          {online && said === "state.readFailed" && loaded === "failed" && (
            <button id="guest-retry" type="button" className={s.secondary} onClick={retryRoom}>
              {t("state.retry")}
            </button>
          )}
        </div>
      )}
      {(menuOpen || folding) && (
        <nav id="guest-nav" ref={nav} aria-labelledby="guest-menu" className={listMode ? s.list : s.fan} inert={!menuOpen || undefined} aria-hidden={!menuOpen || undefined}>
          <ul>{items.map(entry)}</ul>
        </nav>
      )}
      <button
        id="guest-menu"
        ref={menuButton}
        type="button"
        data-chrome=""
        className={s.menuButton}
        data-corner={corner}
        hidden={settingsOpen || prompting || !!auth}
        aria-expanded={menuOpen}
        aria-controls="guest-nav"
        aria-label={t(menuOpen ? "menu.close" : "menu.open")}
        onClick={() => (menuOpen ? closeMenu(true) : openMenu())}
      >
        <Fab theme={theme} mark={mode === "world"} />
      </button>
      {menuOpen && !listMode && <div className={s.closeLayer} aria-hidden="true" onClick={() => closeMenu(true)} />}
      <div
        className={s.page}
        data-open={(menuOpen && placed && !listMode) || undefined}
        data-routing={routing > 0 || undefined}
        data-card-folding={folding || undefined}
        inert={menuOpen || undefined}
        hidden={(mode === "world" && !sheet) || undefined}
        data-chrome=""
      >
        {mode === "world" && (
          <div className={s.sheetBar}>
            <span data-handle="" className={s.handle} aria-hidden="true" onPointerDown={dragSheet} />
            <button id="world-close" type="button" className={`${s.secondary} ${s.closeGlyph}`} aria-label={t("world.close", { s: t(`nav.${section}`) })} onClick={closeSheet} />
          </div>
        )}
        <Scene.Provider value={{ theme, mode }}>
        <main className={s.main}>
          {mode !== "world" && saying && (
            <p id="guest-said" role="status" className={s.said}>
              {said ? t(said) : ""}
            </p>
          )}
          {mode !== "world" && said === "settings.lighter" && (
            <button id="guest-lighter" type="button" className={s.secondary} onClick={showSettings}>
              {t("settings.lighterOpen")}
            </button>
          )}
          {memoryOnly && <p role="status">{t("entry.memoryOnly")}</p>}
          {mode !== "world" && !online && <p role="status">{t("state.offline")}</p>}
          {section === "home" ? (
            <HomeView
              summary={summary}
              lang={lang}
              cred={cred}
              t={t}
              onGone={onGone}
              intro={intro}
              onIntro={() => markPlayed("home")}
            />
          ) : section === "memories" && detail ? (
            <AlbumView key={detail} id={detail} summary={summary} lang={lang} cred={cred} t={t} onGone={onGone} onBack={backFromAlbum} intro={albumIntro} onIntro={() => markPlayed("album")} />
          ) : section === "zodiac" ? (
            <ZodiacView zodiac={summary.zodiac} chosen={zodiacSystem} onChoose={setZodiacSystem} lang={lang} t={t} intro={intro} onIntro={() => markPlayed("zodiac")} />
          ) : (
            <ListView
              key={section}
              section={section}
              summary={summary}
              lang={lang}
              cred={cred}
              t={t}
              onGone={onGone}
              onOpen={openAlbum}
              arrive={arrival}
              intro={intro}
              onIntro={() => markPlayed(section)}
              introOf={introFor}
              played={markPlayed}
              onPosted={mode === "world" ? posted : undefined}
              place={mode === "world" ? place : undefined}
              onPlace={mode === "world" ? pickPlace : undefined}
              restore={section === "memories" ? restore : null}
              receipt={(onBusy) => <ReceiptCards lang={lang} t={t} cred={cred} signedIn={!!account} timezone={summary.timezone} onBusy={onBusy} onGone={onGone} />}
            />
          )}
        </main>
        </Scene.Provider>
        <div ref={outgoing} className={s.outgoing} aria-hidden="true" />
      </div>
      <dialog
        ref={dialog}
        className={`${s.sheet} ${s.settings}`}
        aria-labelledby="settings-title"
        onClose={(event) => {
          // A queued native close event can arrive after the account sheet has restored Settings.
          if (event.currentTarget.open) return;
          setSettingsOpen(false);
          setSettingsIntro(null);
        }}
      >
        <div className={s.sheetHead}>
          <div>
            <p className={s.settingsBrand}>{t("brand")}</p>
            <h2 id="settings-title">{t("settings.title")}</h2>
          </div>
          <button type="button" className={`${s.secondary} ${s.closeGlyph}`} aria-label={t("settings.close")} onClick={() => setSettingsOpen(false)} />
        </div>
        <Signature family="settings" intro={settingsIntro} onIntro={() => markPlayed("settings")} />
        {/* A language whose wording is not all published is shown disabled, with the notice (E54). */}
        <fieldset className={`${s.group} ${s.segmented}`} aria-describedby={summary.languages_ready.length < 2 ? "lang-notice" : undefined}>
          <legend>{t("settings.language")}</legend>
          {(["vi", "en"] as const).map((l) => {
            const off = !summary.languages_ready.includes(l);
            return (
              <label key={l} className={s.row}>
                <input id={`lang-${l}`} type="radio" name="lang" disabled={off} checked={lang === l} onChange={() => change({ lang: l })} />
                <span>
                  <span lang={l}>{l === "en" ? "English" : "Tiếng Việt"}</span>
                  {off && ` · ${t("settings.notSetUp")}`}
                </span>
              </label>
            );
          })}
          {summary.languages_ready.length < 2 && (
            <p id="lang-notice" className={s.small}>
              {t(summary.languages_ready.includes("en") ? "settings.langNotSetVi" : "settings.langNotSetEn")}
            </p>
          )}
        </fieldset>
        {themeCards("g8-theme", theme, (id) => change({ theme: id }))}
        {/* Rules 1-2 force Static: World and Page stay visible, disabled, with the reason (3D approach §3.2). */}
        <fieldset className={`${s.group} ${s.segmented}`} aria-describedby={locked ? "mode-notice" : undefined}>
          <legend>{t("settings.view")}</legend>
          {(["world", "page", "static"] as const).map((m) => (
            <label key={m} className={s.row}>
              <input id={`mode-${m}`} type="radio" name="mode" disabled={m !== "static" && !!locked} checked={mode === m} onChange={() => pickMode(m)} />
              <span>{t(`settings.${m}`)}</span>
            </label>
          ))}
          {locked && (
            <p id="mode-notice" className={s.small}>
              {t(locked === "no3d" ? "settings.no3d" : "settings.reduceOn")}
            </p>
          )}
        </fieldset>
        <fieldset className={s.group}>
          <legend>{t("settings.motion")}</legend>
          <label className={s.row}>
            <input aria-label={t("settings.motion")} id="reduce-motion" className={s.switch} type="checkbox" checked={reduce} onChange={(event) => change({ motion: event.target.checked ? "reduce" : "full" })} />
            <span>{t(prefs.motion ? "settings.motion" : "settings.usingDevice")}</span>
          </label>
          {prefs.motion ? (
            <button type="button" className={s.secondary} onClick={() => change({ motion: undefined })}>
              {t("settings.useDevice")}
            </button>
          ) : null}
        </fieldset>
        {/* Guest motion §10.1.4: kept while Static or Reduce motion stops the intros from playing. */}
        <fieldset className={`${s.group} ${s.segmented}`}>
          <legend>{t("settings.intro")}</legend>
          {(["always", "first", "off"] as const).map((v) => (
            <label key={v} className={s.row}>
              <input id={`intro-${v}`} type="radio" name="intro" checked={(prefs.intro ?? "first") === v} onChange={() => change({ intro: v })} />
              <span>{t(v === "always" ? "settings.introAlways" : v === "first" ? "settings.introFirst" : "settings.introOff")}</span>
            </label>
          ))}
          <p className={s.small}>{t("settings.introHelp")}</p>
        </fieldset>
        <fieldset className={`${s.group} ${s.segmented}`}>
          <legend>{t("settings.corner")}</legend>
          {(["left", "right"] as const).map((c) => (
            <label key={c} className={s.row}>
              <input id={`corner-${c}`} type="radio" name="corner" checked={corner === c} onChange={() => change({ corner: c })} />
              <span>{t(c === "left" ? "settings.left" : "settings.right")}</span>
            </label>
          ))}
          <span className={s.cornerPreview} data-corner={corner} aria-hidden="true">
            <span>{icon("home", theme)}</span>
          </span>
        </fieldset>
        {/* G20 (T3.6b): the Account group, with G26's updates row for anyone not signed in (T3.7). */}
        <section className={s.group} id="g8-account-group" aria-labelledby="g8-account-title">
          <h3 id="g8-account-title">{t("account.title")}</h3>
          {account ? (
            <>
              <p id="g8-account-name">{shortName(account.display_name, t)}</p>
              <div className={s.actions}>
                <button type="button" id="g8-account" className={s.secondary} onClick={() => openAuth("account", "g8-account")}>
                  {t("account.title")}
                </button>
                <button type="button" id="g8-signout" className={s.secondary} onClick={g8SignOut}>
                  {t("account.signOut")}
                </button>
              </div>
            </>
          ) : (
            <div className={s.actions}>
              <button type="button" id="g8-signin" className={s.secondary} onClick={() => openAuth("signin", "g8-signin")}>
                {t("account.signIn")}
              </button>
              <button type="button" id="g8-invite" className={s.secondary} onClick={() => openAuth("code", "g8-invite")}>
                {t("account.invite")}
              </button>
              <button type="button" id="g8-updates" className={s.secondary} onClick={() => openAuth("updates", "g8-updates")}>
                {t("updates.open")}
              </button>
            </div>
          )}
          <p className={s.small} role="status">
            {g8Status ? t(g8Status) : ""}
          </p>
        </section>
        <p className={`${s.small} ${s.settingsSaved}`} role="status">
          {t(stored ? "settings.saved" : "settings.visitOnly")}
        </p>
      </dialog>
      {auth?.step === "updates" && <UpdatesSheet lang={lang} t={t} cred={cred} onClose={closeAuth} onGone={onGone} />}
      {auth && auth.step !== "updates" && (
        <Auth mode="sheet" first={auth.step} lang={lang} t={t} name={account?.display_name} timezone={summary.timezone} cred={cred} onClose={closeAuth} updates={updates} onUpdates={setUpdates} />
      )}
      {prompting && (
        <dialog
          ref={promptDialog}
          className={s.sheet}
          aria-labelledby="theme-title"
          onCancel={(event) => {
            event.preventDefault();
            finishPrompt(suggested);
          }}
        >
          <div className={s.sheetHead}>
            <h2 id="theme-title">{t("theme.title")}</h2>
            <button type="button" className={s.secondary} onClick={() => finishPrompt(suggested)}>
              {t("settings.close")}
            </button>
          </div>
          {themeCards("prompt-theme", theme, (id) => {
            setPreview(id);
            setPicked(true);
          })}
          <p className={s.note16}>{t("theme.help")}</p>
          <p className={s.note16} role="status">
            {picked && !stored ? t("settings.visitOnly") : ""}
          </p>
          <div className={s.actions}>
            <button type="button" className={s.secondary} onClick={() => finishPrompt(suggested)}>
              {t("theme.skip")}
            </button>
            <button type="button" className={s.primary} onClick={() => finishPrompt(theme)}>
              {t("theme.continue")}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
