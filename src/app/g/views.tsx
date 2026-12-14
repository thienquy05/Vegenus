"use client";
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { counter } from "@/lib/home";
import { zoneFormat } from "@/lib/zone";
import type { Cred, GuestMediaRef, GuestSummary, GuestVariant } from "@/lib/guest";
import { adoptNotice, noticeNow, PrivacyNotice } from "../privacy/notice";
import p from "../privacy/privacy.module.css";
import { pickLang, type CopyKey, type Lang } from "./copy";
import { msOf, token } from "./mode";
import s from "./guest.module.css";
import { MotifBox, Scene } from "./motif";
import type { Intro } from "./landing";
import { Signature, type Family } from "./signature";
import { TogetherMap } from "./together-map";
import { requestSignal } from "@/lib/ui";

type T = (key: CopyKey, vars?: Record<string, string | number>) => string;
type Props = { summary: GuestSummary; lang: Lang; cred?: Cred; t: T; onGone: () => void };
// Where the views live: /g for a guest, /p/<name> for a visitor of a Published page (T3.1pc).
export const baseOf = (cred?: Cred) => (typeof cred === "object" ? `/p/${cred.page}` : "/g");

// Every guest read: the token cookie goes by itself; a visit run from memory (cookies blocked, E30) sends the token.
// A 404 is the not-available answer: the token no longer opens the page (token flow §6).
export class Gone extends Error {}
export class NotFound extends Error {} // the item is gone while the page and section still open
const send = (path: string, body: object, cred?: Cred) =>
  fetch(path, {
    method: "POST",
    signal: requestSignal(),
    headers: { "content-type": "application/json", "x-vegenus-guest": "1" },
    body: JSON.stringify(cred === undefined ? body : typeof cred === "string" ? { ...body, token: cred } : { ...body, page: cred.page }),
  });
async function guestPost<R>(path: string, body: object, cred?: Cred): Promise<R> {
  const res = await send(path, body, cred);
  if (res.status === 404) throw (await res.json().catch(() => null))?.error === "not_found" ? new NotFound() : new Gone();
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

const watchOnline = (onChange: () => void) => {
  addEventListener("online", onChange);
  addEventListener("offline", onChange);
  return () => {
    removeEventListener("online", onChange);
    removeEventListener("offline", onChange);
  };
};
export const useOnline = () => useSyncExternalStore(watchOnline, () => navigator.onLine, () => true);

const MEDIA_IDS = 100; // the media route's limit per request
const RESIGN_MS = 240_000; // signed URLs last 5 minutes (Q29); one older than 4 is signed again when it fails

// Signed URLs for media ids (T3.1a). Each id is signed once, in requests of at most 100; refresh() signs again the ids
// whose URLs are about to expire, so a guest who stays past 5 minutes still gets photos. A failure leaves photos out.
export function useMedia(ids: string[], variant: GuestVariant, cred: Cred | undefined, onGone: () => void) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Map<string, number>());
  const [online, setOnline] = useState(0); // counts reconnections: ids whose signing failed are asked again
  const ask = useCallback(
    (want: string[]) => {
      for (let i = 0; i < want.length; i += MEDIA_IDS) {
        const chunk = want.slice(i, i + MEDIA_IDS);
        const at = Date.now();
        for (const id of chunk) asked.current.set(id, at);
        guestPost<{ urls: Record<string, string> }>("/api/guest/media", { ids: chunk, variant }, cred)
          .then((r) => setUrls((old) => ({ ...old, ...r.urls })))
          .catch((error) => {
            for (const id of chunk) asked.current.delete(id);
            if (error instanceof Gone) onGone();
          });
      }
    },
    [variant, cred, onGone],
  );
  const key = ids.join(",");
  useEffect(() => {
    const want = key ? key.split(",").filter((id) => !asked.current.has(id)) : [];
    if (want.length) ask(want);
  }, [key, ask, online]);
  useEffect(() => {
    const back = () => setOnline((n) => n + 1);
    addEventListener("online", back);
    return () => removeEventListener("online", back);
  }, []);
  const refresh = () => {
    const old = [...asked.current].filter(([, at]) => Date.now() - at >= RESIGN_MS).map(([id]) => id);
    if (old.length) ask(old);
  };
  const retry = () => setOnline((n) => n + 1); // asks again for ids whose signing failed, like a reconnection
  return { urls, refresh, retry };
}

// Every Member call (BRIEF "Server contract"): same origin, the guest header, never cached. No answer is status 0.
export type Answer = { status: number; body: Record<string, unknown> | null };
export async function post(path: string, body: object): Promise<Answer> {
  try {
    const res = await fetch(path, {
      method: "POST",
      signal: requestSignal(),
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-vegenus-guest": "1" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

// The versioned notice read: after needs_consent the server holds a newer notice than this tab shows. Consent waits
// until it is read (POST /api/privacy/notice) and shown; the draft stays in memory, and a fresh tick is needed.
type Gate = "" | "waiting" | "loading" | "ready";
export function useNoticeGate() {
  const [gate, setGate] = useState<Gate>("");
  const loading = useRef(false);
  const reload = async () => {
    if (loading.current || !navigator.onLine) return false;
    loading.current = true;
    setGate("loading");
    const r = await post("/api/privacy/notice", {});
    loading.current = false;
    const fresh = r.status === 200 && adoptNotice(r.body);
    setGate(fresh ? "ready" : "waiting");
    return fresh;
  };
  return { gate, shut: gate === "waiting" || gate === "loading", wait: () => setGate("waiting"), reload };
}
export function NoticeGate({ id, gate, t, onReload, waiting = "updates.noticeWaiting" }: { id: string; gate: Gate; t: T; onReload: () => void; waiting?: CopyKey }) {
  const online = useOnline();
  if (!gate) return null;
  return (
    <>
      <p id={`${id}-gate-status`} role="status" className={s.small}>
        {t(gate === "ready" ? "updates.noticeReady" : waiting)}
      </p>
      {gate !== "ready" && (
        <button type="button" id={`${id}-gate-reload`} className={s.secondary} aria-describedby={`${id}-gate-status`} aria-disabled={gate === "loading" || !online || undefined} onClick={onReload}>
          {t("updates.noticeReload")}
        </button>
      )}
    </>
  );
}

// The couple's published wording in the shown language, else the other one, with its tokens filled.
function wordText({ summary, lang }: Pick<Props, "summary" | "lang">, key: string, vars: Record<string, string | number> = {}) {
  const entry = summary.copy[key] ?? {};
  const found = pickLang(lang, [["en", entry.en], ["vi", entry.vi]]);
  if (!found) return null;
  const all = { partner_a: summary.names[0] ?? "", partner_b: summary.names[1] ?? "", ...vars };
  return { lang: found.lang, text: Object.entries(all).reduce((x, [name, value]) => x.replaceAll(`{${name}}`, String(value)), found.text) };
}
function wording(props: Props, key: string, vars: Record<string, string | number> = {}) {
  const found = wordText(props, key, vars);
  return found && <p lang={found.lang}>{found.text}</p>;
}

const altOf = (m: GuestMediaRef, lang: Lang) => pickLang(lang, [[m.lang, m.alt], [m.lang_alt, m.alt_alt]]);

// G1 (screens G1; owner UI "Guest Home states"): the couple title and greeting always; photos, note and counter only
// from a published Home, which shows the fixed notices (Q83) where it has no photo or no note. A future start date
// shows no counter. The menu opens the sections (the boards draw no shortcuts on Home, T4.7).
const PILE = 5; // cards drawn in the pile or fan (boards)
export function HomeView(
  props: Props & { intro?: Intro | null; onIntro?: () => void },
) {
  const { summary, lang, cred, t, onGone } = props;
  const { theme } = useContext(Scene);
  const home = summary.home;
  const picks = home?.picks ?? [];
  const { urls, refresh } = useMedia(
    picks.map((p) => p.id),
    "display",
    cred,
    onGone,
  );
  const [shown, setShown] = useState(0);
  const note =
    home &&
    pickLang(lang, [
      [home.lang, home.body],
      [home.lang_alt, home.body_alt],
    ]);
  const count = home ? counter(home.start_date, summary.timezone) : null;
  const names = summary.names.filter(Boolean).join(" & ");
  const at = shown % Math.max(picks.length, 1);
  const pick = picks[at];
  const alt = pick && altOf(pick, lang);
  const step = (by: number) =>
    setShown((n) => (n + by + picks.length) % picks.length);
  const greeting = wordText(props, "home.greeting");
  const days =
    count?.kind === "day"
      ? wordText(props, "home.days", { days: "\u0000" })
      : null;
  const cue = wordText(props, "home.scrollCue");
  const hint = wordText(props, "home.photoHint");
  // The front card first (the pile's DOM order, so its picture is the button's); `order` keeps the fan's slots.
  // A window of up to five picks from the front one, so a sixth or seventh pick comes to the front too (T4.7 review).
  // `f`, the card's place left to right in the tablet fan, is its rank among the drawn picks (re-review: by pick number,
  // picks 6 and 7 had no fan slot).
  const window_ = Array.from({ length: Math.min(picks.length, PILE) }, (_, pos) => {
    const i = (at + pos) % picks.length;
    return { p: picks[i], i, pos };
  });
  const cards = window_.map((c) => ({ ...c, f: window_.filter((d) => d.i < c.i).length }));
  const number = (i: number) =>
    theme === "d_elegant" ? `№ ${String(i + 1).padStart(2, "0")} · ` : "";
  return (
    <div className={s.home}>
      <MotifBox />
      <header className={s.homeHead}>
        {theme === "d_elegant" && (
          <p className={s.volume} aria-hidden="true">
            <span>{t("home.volume")}</span>
            {home?.start_date && (
              <span>
                {t("home.since", { year: home.start_date.slice(0, 4) })}
              </span>
            )}
          </p>
        )}
        {greeting && (
          <p className={s.eyebrow} lang={greeting.lang}>
            {greeting.text}
          </p>
        )}
        <h1 tabIndex={-1}>
          {summary.names[0]}
          {summary.names[0] && summary.names[1] && " "}
          {summary.names[1] && (
            <span className={s.amp}>
              {summary.names[0] ? "& " : ""}
              {summary.names[1]}
            </span>
          )}
        </h1>
        {days && (
          <p className={s.counter} lang={days.lang}>
            {days.text
              .split("\u0000")
              .map((part, n) =>
                n
                  ? [
                      <b key="n">{count?.kind === "day" ? count.days : ""}</b>,
                      part,
                    ]
                  : part,
              )}
          </p>
        )}
        <Signature family="home" intro={props.intro} onIntro={props.onIntro} />
      </header>
      {pick && (
        <section className={s.photos} aria-labelledby="photos-label">
          <p id="photos-label" className={s.eyebrow}>
            {t(`home.photos.${theme}` as CopyKey)}
          </p>
          <button
            id="photo-stack"
            type="button"
            className={s.pile}
            aria-label={
              urls[pick.id] && alt?.text
                ? undefined
                : t("home.photo", { n: at + 1, total: picks.length })
            }
            onClick={() => step(1)}
            onKeyDown={(e) => {
              const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
              if (by) {
                e.preventDefault();
                step(by);
              }
            }}
          >
            {cards.map(({ p, i, pos, f }) => {
              const a = altOf(p, lang);
              return (
                <figure
                  key={p.id}
                  className={s.photoCard}
                  data-pos={pos}
                  data-i={i}
                  data-f={f}
                  style={{ order: f }}
                  aria-hidden={pos ? true : undefined}
                >
                  {urls[p.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it
                    <img
                      src={urls[p.id]}
                      alt={pos ? "" : (a?.text ?? "")}
                      lang={a?.lang}
                      width={p.width ?? undefined}
                      height={p.height ?? undefined}
                      onError={refresh}
                    />
                  ) : (
                    <span className={s.pileSlot} data-slot={i % PILE}>
                      <PictureIcon />
                    </span>
                  )}
                  <figcaption aria-hidden="true" lang={a?.lang}>
                    {number(i)}
                    {a?.text ??
                      t("home.photo", { n: i + 1, total: picks.length })}
                  </figcaption>
                </figure>
              );
            })}
          </button>
          <p className={s.photoCount} aria-hidden="true">
            <b>
              {at + 1} / {picks.length}
            </b>
          </p>
          <p id="photo-count" className={s.visuallyHidden} role="status">
            {t("home.photo", { n: at + 1, total: picks.length })}
          </p>
          {hint && (
            <p className={s.photoHint} lang={hint.lang}>
              {hint.text}
            </p>
          )}
        </section>
      )}
      {home && !pick && <p className={s.noPhotos}>{t("home.noPhotos")}</p>}
      {home && note && cue && (
        <p className={s.scrollCue} aria-hidden="true" lang={cue.lang}>
          {cue.text}
          <svg viewBox="0 0 16 16" width="16" height="16">
            <path
              d="M3 6l5 5 5-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </p>
      )}
      {home && (
        <section className={s.note} aria-labelledby="note-title">
          {theme === "d_elegant" && (
            <p className={s.noteHead} aria-hidden="true">
              <span>{t("home.preface")}</span>
              <span>{t("home.page2")}</span>
            </p>
          )}
          <h2 id="note-title">{t(`home.hello.${theme}` as CopyKey)}</h2>
          {note ? (
            <p lang={note.lang}>{note.text}</p>
          ) : (
            <p className={s.small}>{t("home.noNote")}</p>
          )}
          <p className={s.noteSign}>{names}</p>
        </section>
      )}
    </div>
  );
}

// The boards' empty picture mark on a photo slot.
function PlayIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
    </svg>
  );
}
// The boards' line icons (decor beside a text label): arrows, the back chevron, the pager's drop mark.
const LINE = { right: "M2 8 H13 M9 4 L13 8 L9 12", left: "M14 8 H3 M7 4 L3 8 L7 12", back: "M10 3 L5 8 L10 13", down: "M4 6 L8 10 L12 6" };
function LineIcon({ d }: { d: keyof typeof LINE }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={LINE[d]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function PictureIcon() {
  return (
    <svg
      viewBox="0 0 56 44"
      width="56"
      height="44"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinejoin="round"
    >
      <rect x="2" y="2" width="52" height="40" rx="4" />
      <circle cx="40" cy="13" r="4" />
      <path d="M4 38l14-14 10 10 6-6 18 14" />
    </svg>
  );
}
type Item = {
  id: string; lang: Lang; title: string | null; lang_alt: Lang | null; title_alt: string | null;
  body: string | null; body_alt: string | null;
  event_date: string | null; date_precision: "day" | "month" | "year" | null; sort_order: number;
  media: (GuestMediaRef & { kind: string })[] | null;
  map?: { x: number; y: number } | null; // T4.5: a Together place's pin in drawing basis points, null when list-only
};
type Entry = { id: string; display_name: string; body: string; lang: Lang; created_at: string };
type Row = Item | Entry;
const PAGE = 50; // the database's page size (list_items, list_entries)
const WORLD_PAGES = 20; // the most pages World's Together room reads (Phase 5 security review)

// T5.2: a World room's items, all places or the first page of the station's list (title or wish name; null when untitled). The five
// rooms of the round-4 boards on real data are T5.3.
// map: a place's pin; photo: the media id of a memory's first photo (T5.3)
// A room's item (T5.2, T5.3 step 5): what its card in the room shows, as in Page mode (a memory's title and date, a
// wish's text and name, a place's pin).
export type RoomItem = { id: string; label: string | null; lang?: Lang; map?: { x: number; y: number } | null; photo?: string; date?: string | null; body?: string };
// stop: aborted when the station is left, so the remaining pages of places are not read.
export const roomItems = (section: "memories" | "together" | "guestbook", lang: Lang, cred?: Cred, stop?: AbortSignal): Promise<RoomItem[]> =>
  section === "guestbook"
    ? guestPost<{ entries: Entry[] }>("/api/guest/wishes", {}, cred).then((r) => r.entries.map((e) => ({ id: e.id, label: e.display_name, lang: e.lang, body: e.body })))
    : (section === "together"
        ? refreshPlaces([], null, false, cred, true, stop).then((r) => r.rows)
        : guestPost<{ items: Item[] }>("/api/guest/list", { section }, cred).then((r) => r.items)
      ).then((rows) =>
        rows.map((i) => {
          const title = pickLang(lang, [[i.lang, i.title], [i.lang_alt, i.title_alt]]);
          const date = i.event_date && i.date_precision ? guestDate(i.event_date, i.date_precision, lang) : null;
          return { id: i.id, label: title?.text ?? null, lang: title?.lang, map: i.map, photo: i.media?.find((m) => m.kind === "photo")?.id, date };
        }),
      );

// G4's re-read (T4.5, MAP.md "Storage and reads"). Rows keep the server's cursor order, (sort_order, id).
type Key = { sort: number; id: string };
const keyOf = (r: Item): Key => ({ sort: r.sort_order, id: r.id });
const cmp = (a: Key, b: Key) => a.sort - b.sort || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
type Refreshed = { rows: Item[]; end: Key | null; more: boolean; gone: Set<string> };

// Reads the places again from the start until the window covers the loaded one (up to end), then, with next, the page
// after it. A loaded place missing from the window is looked up on its own: still published, it stays in cursor order;
// not_found withdraws it; a failed lookup keeps the old row (a partial read proves nothing). Gone throws (access lost).
async function refreshPlaces(loaded: Item[], end: Key | null, next: boolean, cred?: Cred, all = false, stop?: AbortSignal): Promise<Refreshed> {
  const list = (after?: Key) => guestPost<{ items: Item[] }>("/api/guest/list", after ? { section: "together", after } : { section: "together" }, cred).then((r) => r.items);
  let page = await list();
  const window = [...page];
  const last = () => keyOf(window.at(-1)!);
  // World needs every coordinate and the full order for Previous and Next across page boundaries.
  // shortcut: World reads at most WORLD_PAGES pages (1000 places, far above a couple's page); page the room if one gets near.
  while (page.length === PAGE && (all ? window.length < WORLD_PAGES * PAGE : end && cmp(last(), end) < 0)) {
    stop?.throwIfAborted();
    const after = last();
    page = await list(after);
    if (page.length && cmp(keyOf(page[0]), after) <= 0) throw new Error("Invalid place cursor");
    window.push(...page);
  }
  if (next && page.length === PAGE) window.push(...(page = await list(last())));
  const seen = new Set(window.map((r) => r.id));
  const gone = new Set<string>();
  // shortcut: one parallel lookup per missing place; pool them if owners withdraw many loaded places at once.
  const kept = await Promise.all(
    loaded
      .filter((r) => !seen.has(r.id))
      .map((r) =>
        guestPost<{ item: Item }>("/api/guest/place", { id: r.id }, cred).then(
          (x) => x.item,
          (error) => {
            if (error instanceof Gone) throw error;
            if (!(error instanceof NotFound)) return r;
            gone.add(r.id);
            return null;
          },
        ),
      ),
  );
  const rows = [...window, ...kept.filter((r) => r !== null)].sort((a, b) => cmp(keyOf(a), keyOf(b)));
  // The window's own end, not a looked-up row's, is where the next Load more continues.
  return { rows, end: window.length ? last() : null, more: page.length === PAGE, gone };
}

function guestDate(date: string, precision: "day" | "month" | "year", lang: Lang) {
  const parts = precision === "day" ? { day: "numeric", month: "long", year: "numeric" } : precision === "month" ? { month: "long", year: "numeric" } : { year: "numeric" };
  return new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { ...(parts as Intl.DateTimeFormatOptions), timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

// G2 Memories and G5 Wishes (with Leave a wish, G6, since T3.2b): newest page first, Load more after a
// full page, a failure keeps what is loaded and offers Try again (guest UI §6 common states, §7). The footer button
// stays in place while it reads, so focus stays on it; when it goes, focus moves to the first new card, else the heading.
// shortcut: {count} in the intro is the number loaded so far (exact up to 50); a server total when a page needs more.
// Accents and case aside, so "ca phe" finds "Cà phê" (G4 search).
const fold = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

// receipt: G7's optional cards (T3.7), given a way to hold the receipt's Back and Esc while they send.
type Receipt = (onBusy: (busy: boolean) => void) => ReactNode;
export function ListView(
  props: Props & {
    section: "memories" | "together" | "guestbook"; onOpen?: (id: string) => void; receipt?: Receipt; arrive?: boolean; restore?: { id: string; y: number } | null;
    intro?: Intro | null; onIntro?: () => void; // the section's signature entrance due on this visit (guest motion §10.1, §10.2)
    introOf?: (family: Family) => Intro | null; played?: (family: Family) => void; // G6's, decided when it opens (§10.2.2)
    onPosted?: (note: string) => void; // World (T5.3): a sent wish closes the form and the scene shows it posted, then this note
    place?: string | null; onPlace?: (id: string | null) => void; // World (T5.3): the open place is the guest app's (a pin opens it)
  },
) {
  const { section, lang, cred, t, onGone, onOpen } = props;
  const word = (key: string, vars?: Record<string, string | number>) => wording(props, key, vars);
  const online = useOnline();
  const wishes = section === "guestbook";
  const together = section === "together";
  const memories = section === "memories";
  const [year, setYear] = useState<string | null>(null); // G2's year chip, null for All
  const copyKey = wishes ? "wishes" : section; // the editable wording's prefix (editable copy §3)
  const [query, setQuery] = useState("");
  const [own, setOwn] = useState<string | null>(null); // the place shown in the sheet
  const open = props.onPlace ? (props.place ?? null) : own;
  const setOpen = props.onPlace ?? setOwn;
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [more, setMore] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false); // a click is being answered: its button stays in place
  const clicked = useRef(false);
  const firstNew = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [writing, setWriting] = useState(false); // G6 open
  const [formIntro, setFormIntro] = useState<Intro | null>(null);
  const [draft, setDraft] = useState(() => freshDraft(props.summary)); // kept in memory while the sheet is closed by View the wishes
  const wishButton = useRef<HTMLButtonElement>(null);
  const wasWriting = useRef(false);
  // The sheet gives focus back to Leave a wish once it is gone (it is inert while the sheet is open).
  useEffect(() => {
    if (wasWriting.current && !writing) wishButton.current?.focus();
    wasWriting.current = writing;
  }, [writing]);
  const leave = wordText(props, "wishes.button");

  // Guest motion §2.1 and §4 (T4.6 step 3), once per mount, when the first read has answered. Back from a memory puts
  // the list where it was and focuses the card that opened it (the heading when the card is gone). A menu or shortcut
  // arrival brings the first three cards in view in after the heading, one stagger apart; everything else is simply
  // there, and a tap, a key, focus or scrolling settles them. Together's own entrance is T4.6 step 4.
  const arrive = useRef(props.arrive && !together);
  const restore = useRef(props.restore);
  useLayoutEffect(() => {
    const list = root.current;
    if (state === "loading" || !list) return;
    const back = restore.current;
    restore.current = null;
    if (back) {
      const card = document.getElementById(`card-${back.id}`)?.closest("a");
      if (card) scrollTo(0, back.y);
      (card ?? list.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: !!card });
    }
    if (!arrive.current) return;
    arrive.current = false;
    const near = [...list.querySelectorAll<HTMLElement>(`.${s.cards} > li, .${s.memoryGrid} > li`)].filter((li) => li.getBoundingClientRect().top < innerHeight).slice(0, 3);
    const [step, from] = [msOf("--delay-stagger"), `translateY(${token("--motion-enter-distance") || "0px"})`];
    const easing = token("--ease-route") || "ease-out";
    const runs = near.map((li, i) => li.animate([{ opacity: "0", transform: from }, { opacity: "1", transform: "none" }], { duration: msOf("--dur-reveal"), delay: (i + 1) * step, easing, fill: "backwards" }));
    if (!runs.length) return;
    const events = ["pointerdown", "keydown", "focusin", "scroll"];
    const settle = () => runs.forEach((a) => a.finish());
    for (const name of events) addEventListener(name, settle, { capture: true });
    const done = () => events.forEach((name) => removeEventListener(name, settle, { capture: true }));
    Promise.all(runs.map((a) => a.finished)).then(done, done);
    return done;
  }, [state]); // once per mount: the refs say whether it is still due

  // G4 (T4.5): the end of the last read window, where Load more continues; reads counts G4 reads so a background
  // re-read answered after a newer read is ignored (MAP.md: superseded responses).
  const end = useRef<Key | null>(null);
  const reads = useRef(0);
  const told = useRef(false); // §10.1.6: "Map ready. N places." once, when the places are first there
  // A withdrawn place's open sheet closes onto the heading (MAP.md); the page itself stays. The heading takes focus
  // once the sheet is gone: a modal dialog removed later would hand focus back to its opener, the withdrawn card.
  const toHeading = useRef(false);
  const withdraw = useEffectEvent((gone: Set<string>) => {
    if (!open || !gone.has(open)) return;
    toHeading.current = true;
    setOpen(null);
  });
  useEffect(() => {
    if (open || !toHeading.current) return;
    toHeading.current = false;
    root.current?.querySelector("h1")?.focus();
  }, [open]);

  // World keeps this list mounted behind the room. A pin can arrive after the initial read.
  const missingPin = together && props.place && !rows.some((row) => row.id === props.place) ? props.place : null;
  // World steps through every place: a list first read in Page mode (World turns on after its probe) reads the rest.
  const wantAll = together && !!props.onPlace && more;
  useEffect(() => {
    let live = true;
    if (!missingPin && !asking && !wantAll && rows.length) return;
    const last = rows.at(-1);
    const after = !last || attempt === 0 ? undefined : wishes ? { created_at: (last as Entry).created_at, id: last.id } : { sort: (last as Item).sort_order, id: last.id };
    reads.current++;
    // Together re-reads the loaded range on every Load more and Try again (MAP.md); the others append the next page.
    const read: Promise<{ rows: Row[]; more: boolean; added: number; refreshed?: Refreshed }> = together
      ? refreshPlaces(rows as Item[], end.current, rows.length > 0 && !missingPin, cred, !!props.onPlace).then((r) => ({ rows: r.rows, more: r.more, added: 0, refreshed: r }))
      : (wishes
          ? guestPost<{ entries: Entry[] }>("/api/guest/wishes", after ? { after } : {}, cred).then((r) => r.entries)
          : guestPost<{ items: Item[] }>("/api/guest/list", after ? { section, after } : { section }, cred).then((r) => r.items)
        ).then((page) => ({ rows: after ? [...rows, ...page] : page, more: page.length === PAGE, added: page.length }));
    read
      .then((r) => {
        if (!live) return;
        const had = new Set(rows.map((x) => x.id));
        const first = r.rows.findIndex((x) => !had.has(x.id));
        firstNew.current = first < 0 ? null : first;
        setRows(r.rows);
        setMore(r.more);
        setState("ready");
        setAsking(false);
        if (r.refreshed) {
          end.current = r.refreshed.end;
          withdraw(r.refreshed.gone);
          if (!told.current && r.rows.length) {
            told.current = true;
            setAnnounce(r.rows.length === 1 ? t("together.readyOne") : t("together.ready", { n: r.rows.length }));
          }
        }
        if (wishes && after) {
          // Cleared first, so two loads of the same size are both announced.
          setAnnounce("");
          setTimeout(() => live && setAnnounce(t("wishes.loaded", { n: r.added })), 50);
        }
      })
      .catch((error) => {
        if (!live) return;
        setAsking(false);
        if (error instanceof Gone) onGone();
        else setState("error");
      });
    return () => {
      live = false;
    };
    // Read on mount, Load more, Try again or an external pin outside the loaded window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, missingPin, wantAll]);

  // G4 (T4.5): reconnecting and coming back to the tab re-read the loaded range, also with a sheet open. Not while a
  // Load more or Try again reads (it re-reads anyway); a failure keeps what is loaded, and only Gone ends the visit.
  // Also after a failed or empty read: a re-read that works replaces the failure notice (Load more stays if there is more).
  // Accepted: a back-forward restore fires pageshow and visibilitychange, so two re-reads start; the first is ignored.
  const recheck = useEffectEvent(() => {
    if (state === "loading") return;
    const mine = ++reads.current;
    refreshPlaces(rows as Item[], end.current, false, cred, !!props.onPlace).then(
      (r) => {
        if (mine !== reads.current) return;
        // The footer button may go: if it has focus, focus moves on as after a click (the effect below).
        const footerButton = root.current?.querySelector(":scope > button");
        if (footerButton && footerButton === document.activeElement) {
          const had = new Set(rows.map((x) => x.id));
          const first = r.rows.findIndex((x) => !had.has(x.id));
          firstNew.current = first < 0 ? null : first;
          clicked.current = true;
        }
        setRows(r.rows);
        setMore(r.more);
        setState("ready");
        end.current = r.end;
        withdraw(r.gone);
      },
      (error) => mine === reads.current && error instanceof Gone && onGone(),
    );
  });
  useEffect(() => {
    if (!together) return;
    const counter = reads; // a counter, not a node: the cleanup bumps it so an answer after unmount changes nothing
    const online = () => recheck();
    const back = () => document.visibilityState === "visible" && recheck();
    const restored = (event: PageTransitionEvent) => event.persisted && recheck();
    addEventListener("online", online);
    addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", back);
    return () => {
      counter.current++;
      removeEventListener("online", online);
      removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", back);
    };
  }, [together]);

  // After a click whose button is gone (last page, or a retry that worked), focus goes on, not to the page.
  useEffect(() => {
    if (!clicked.current || state === "loading") return;
    if (more || state === "error") return void (clicked.current = false);
    clicked.current = false;
    // Memories are grouped and filtered by year, so the first new card the filter shows is found by id; with none shown,
    // focus goes to the pressed chip (T4.7 review).
    const from = firstNew.current;
    const target =
      from === null
        ? root.current?.querySelector("h1")
        : memories
          ? (rows.slice(from).map((r) => root.current?.querySelector(`a[aria-labelledby="card-${r.id}"]`)).find(Boolean) ?? root.current?.querySelector('[aria-pressed="true"]'))
          : root.current?.querySelectorAll("li > :first-child")[from];
    (target as HTMLElement | null | undefined)?.focus();
  }, [state, more, rows, memories]);

  const { urls: thumbs, refresh: rethumb } = useMedia(wishes ? [] : (rows as Item[]).flatMap((r) => r.media?.find((m) => m.kind === "photo")?.id ?? []), "thumb", cred, onGone);
  const next = () => {
    if (state === "loading") return;
    clicked.current = true;
    setAsking(true);
    setState("loading");
    setAttempt((n) => n + 1); // with rows loaded this reads the page after the last one, else the first page again
  };
  const q = fold(query.trim());
  const filtered = together && q ? (rows as Item[]).filter((r) => [r.title, r.title_alt].some((x) => x && fold(x).includes(q))) : rows;
  const shown = props.place && !filtered.some((r) => r.id === props.place) ? rows : filtered;
  const at = together && open ? (shown as Item[]).findIndex((r) => r.id === open) : -1;
  // The sheet closes on its place's card, so focus goes back where the guest was (guest UI §5 test 3).
  const closeSheet = () => {
    const id = open;
    setOpen(null);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-place="${id}"]`)?.focus());
  };
  const cardOf = (row: Row) => (
    together ? (
              <PlaceCard item={row as Item} url={thumbs} onExpired={rethumb} lang={lang} onOpen={() => setOpen(row.id)} />
            ) : "display_name" in row ? (
              <article className={`${s.card} ${s.wishCard}`} tabIndex={-1}>
                <h3 className={s.cardTitle}>{row.display_name}</h3>
                <p lang={row.lang}>{row.body}</p>
                <time dateTime={row.created_at}>{zoneFormat(row.created_at, props.summary.timezone, lang, { dateStyle: "medium" })}</time>
                {/* G5: the wish's own language as a badge; the lang attribute already tells assistive technology. */}
                <span data-lang="" aria-hidden="true">
                  {row.lang.toUpperCase()}
                </span>
              </article>
            ) : (
              <a
                className={s.cardLink}
                href={`${baseOf(cred)}/memories/${row.id}`}
                aria-labelledby={`card-${row.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  onOpen?.(row.id);
                }}
              >
                <MemoryCard item={row} url={thumbs} onExpired={rethumb} lang={lang} t={t} />
              </a>
            )
  );
  // G2 (T4.7 boards): the memories grouped by year, in the list's order; a memory without a date in its own group.
  const groups = memories
    ? (shown as Item[]).reduce<{ y: string; rows: Item[] }[]>((acc, r) => {
        const y = r.event_date?.slice(0, 4) ?? "";
        const g = acc.find((x) => x.y === y);
        if (g) g.rows.push(r);
        else acc.push({ y, rows: [r] });
        return acc;
      }, [])
    : [];
  const picked = groups.some((g) => g.y === year) ? year : null;
  const countOf = (n: number) => (n === 1 ? t("memories.one") : t("memories.count", { n }));
  const footer = state === "error" || more || asking;
  const label = more ? t("list.more") : t("state.retry");

  return (
    <div className={s.section} data-memories={memories || undefined} ref={root}>
      <header>
        <div className={s.sectionTitle}>
          <p className={s.kicker} data-kicker="" aria-hidden="true">
            {t("brand")}
          </p>
          <h1 tabIndex={-1}>{t(`nav.${section}`)}</h1>
        </div>
        {!together && !wishes && <Signature family={section as Family} intro={props.intro} onIntro={props.onIntro} />}
        {!wishes && (rows.length > 0 || state === "ready") && word(`${copyKey}.intro`, { count: rows.length })}
        {/* G5 (T4.7 boards): the intro card. The boards' sample counts and Sort are left out: the list is always newest first. */}
        {wishes && (
          <div className={s.wishIntro} data-wish-intro="">
            <Signature family="guestbook" intro={props.intro} onIntro={props.onIntro} />
            <p className={s.eyebrow} data-eyebrow="">
              {t("wishes.eyebrow")}
            </p>
            <h2>{t("wishes.headline")}</h2>
            {(rows.length > 0 || state === "ready") && word(`${copyKey}.intro`, { count: rows.length })}
            <button ref={wishButton} type="button" className={s.primary} lang={leave?.lang} onClick={() => { setFormIntro(props.introOf?.("form") ?? null); setWriting(true); }}>
              {leave?.text ?? t("wish.leave")}
              <LineIcon d="right" />
            </button>
            <p className={s.small}>{t("wishes.original")}</p>
          </div>
        )}
      </header>
      {/* G4 (T4.5): the map in the band's place, then the count and search above the list, as the approved boards; outside
          the header so the laptop's wide column holds the map, not the 280 px header column. */}
      {together && (
        <TogetherMap
          t={t}
          pins={(rows as Item[]).flatMap((r) => (r.map ? [{ id: r.id, ...r.map, thumb: thumbs[r.media?.find((m) => m.kind === "photo")?.id ?? ""] }] : []))}
          selected={open}
          intro={props.intro}
          read={state}
          onIntro={props.onIntro}
          // A canvas tap opens the same sheet as the card; a place the search hides clears the search, so focus can return.
          onPick={(id) => {
            if (!shown.some((r) => r.id === id)) setQuery("");
            setOpen(id);
          }}
        />
      )}
      {together && rows.length > 0 && <p className={s.small}>{rows.length === 1 ? t("together.one") : t("together.count", { n: rows.length })}</p>}
      {together && rows.length > 0 && (
        <label className={s.search}>
          <span className={s.visuallyHidden}>{t("together.search")}</span>
          <input type="search" value={query} placeholder={t("together.search")} onChange={(event) => setQuery(event.target.value)} />
        </label>
      )}
      {state === "ready" && rows.length === 0 && word(`${copyKey}.empty`)}
      {together && <p role="status">{rows.length > 0 && shown.length === 0 ? t("together.noMatch") : ""}</p>}
      {memories && groups.length > 0 && (
        <div role="group" aria-label={t("memories.filter")} className={s.yearChips}>
          {/* Named by their own words (WCAG 2.5.3): "2024, 2 kỷ niệm", the visible count kept out of the name. */}
          <button type="button" aria-pressed={picked === null} onClick={() => setYear(null)}>
            {t("memories.all")}
            <span className={s.visuallyHidden}>{t("memories.sep")}</span>
            <span aria-hidden="true">{shown.length}</span>
            <span className={s.visuallyHidden}>{countOf(shown.length)}</span>
          </button>
          {groups.map((g) => (
            <button key={g.y} type="button" aria-pressed={picked === g.y} onClick={() => setYear(g.y)}>
              {g.y || t("memories.undated")}
              <span className={s.visuallyHidden}>{t("memories.sep")}</span>
              <span aria-hidden="true">{g.rows.length}</span>
              <span className={s.visuallyHidden}>{countOf(g.rows.length)}</span>
            </button>
          ))}
        </div>
      )}
      {memories &&
        groups
          .filter((g) => picked === null || g.y === picked)
          .map((g) => (
            <section key={g.y} className={s.yearGroup}>
              <h2 className={s.yearHead}>
                {g.y || t("memories.undated")}
                <span className={s.visuallyHidden}>{t("memories.sep")}</span>
                <span>{countOf(g.rows.length)}</span>
              </h2>
              <ul className={s.memoryGrid}>
                {g.rows.map((row) => (
                  <li key={row.id}>{cardOf(row)}</li>
                ))}
              </ul>
            </section>
          ))}
      {!memories && (
        <ul className={s.cards}>
          {shown.map((row) => (
            <li key={row.id}>{cardOf(row)}</li>
          ))}
        </ul>
      )}
      {state === "loading" && <p role="status">{t("state.loading")}</p>}
      {state === "error" && online && <p role="alert">{t("state.readFailed")}</p>}
      {footer && (
        <button type="button" className={s.secondary} aria-disabled={state === "loading" || undefined} onClick={next}>
          {label}
        </button>
      )}
      <p className={s.visuallyHidden} role="status">
        {announce}
      </p>
      {at >= 0 && (
        <PlaceSheet
          world={!!props.onPlace}
          item={(shown as Item[])[at]}
          lang={lang}
          cred={cred}
          t={t}
          onGone={onGone}
          count={shown.length}
          onStep={(by) => setOpen((shown as Item[])[(at + by + shown.length) % shown.length].id)}
          onClose={closeSheet}
        />
      )}
      {writing && (
        <WishSheet
          {...props}
          draft={draft}
          setDraft={setDraft}
          intro={formIntro}
          onIntro={() => props.played?.("form")}
          onClose={(keep) => {
            if (!keep) setDraft(freshDraft(props.summary));
            setWriting(false);
          }}
        />
      )}
    </div>
  );
}

// G6 Leave a wish and G7 sent (guest UI §8; T3.2b). One submission_id per composed wish: sending again after an
// uncertain answer reuses it, so the server answers the first result and counts it once (Q73); any edit makes a new
// wish. Nothing is resent by itself and nothing is stored on the device.
type Draft = { name: string; body: string; sub: string | null };
const NO_DRAFT: Draft = { name: "", body: "", sub: null };
// A signed-in Member starts with its display name (T3.6b); it still ticks the consent like anyone (privacy design §4.1).
const freshDraft = (summary: GuestSummary): Draft => ({ ...NO_DRAFT, name: summary.account?.display_name ?? "" });
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const lines = (text: string) => text.replace(/\r\n?/g, "\n"); // as the server stores line breaks
// What the server counts (Q73): line breaks as one, NFC, trimmed, in user-perceived characters.
const perceived = (text: string) => [...graphemes.segment(lines(text).normalize("NFC").trim())].length;
// What wish_text refuses (controls, bidi controls, line separators); a line break only in the wish.
const REFUSED = /[\0-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/;
const FIELDS = {
  name: { cap: 40, required: "wish.nameRequired", long: "wish.nameLong" },
  body: { cap: 500, required: "wish.bodyRequired", long: "wish.bodyLong" },
} as const;
type Field = keyof typeof FIELDS;
const problemOf = (field: Field, value: string): CopyKey | undefined => {
  const n = perceived(value);
  const text = lines(value);
  if (n === 0) return FIELDS[field].required;
  const kept = text.trim(); // wish_text trims exactly this set (JavaScript's \s) before it checks
  if (REFUSED.test(kept) || (field === "name" && kept.includes("\n"))) return "wish.characters";
  return n > FIELDS[field].cap ? FIELDS[field].long : undefined;
};

function WishSheet(props: Props & { draft: Draft; setDraft: (draft: Draft) => void; onClose: (keep: boolean) => void; receipt?: Receipt; intro?: Intro | null; onIntro?: () => void; onPosted?: (note: string) => void }) {
  const { summary, lang, cred, t, onGone, draft, setDraft, onClose, receipt, onPosted } = props;
  const [cardsBusy, setCardsBusy] = useState(false); // G26 sending from the receipt: Back and Esc wait
  const online = useOnline();
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<"form" | "discard" | "sent">("form");
  const [errors, setErrors] = useState<Partial<Record<Field, CopyKey>>>({});
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<CopyKey | null>(null);
  const [limit, setLimit] = useState<{ now: number; wait: number; shared: boolean; page: boolean } | null>(null);
  // T3.2c consent (privacy design §4.1): each wish its own, never remembered; P1 opens stacked over the form.
  const [agreed, setAgreed] = useState(false);
  const [consentError, setConsentError] = useState<CopyKey | null>(null);
  const [reading, setReading] = useState(false);
  const gate = useNoticeGate(); // after needs_consent, Send waits for the newer notice (read without a reload)
  const focusTo = useRef<string | null>("#wish-name"); // where focus goes once the next render is in
  const live = useRef(true); // a late answer after the sheet is gone never touches a newer draft
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  useEffect(() => {
    if (!focusTo.current) return;
    dialog.current?.querySelector<HTMLElement>(focusTo.current)?.focus();
    focusTo.current = null;
  });
  const show = (next: typeof panel, focus: string) => {
    focusTo.current = focus;
    setPanel(next);
  };
  const close = () => {
    if (cardsBusy) return;
    if (panel === "discard") show("form", "#wish-body");
    else if (panel === "form" && ((draft.name.trim() && draft.name !== freshDraft(summary).name) || draft.body.trim())) show("discard", "[data-keep]");
    else onClose(false);
  };
  const edit = (field: Field, value: string) => {
    setDraft({ ...draft, [field]: value, sub: null });
    setErrors((old) => ({ ...old, [field]: undefined }));
    setProblem(null);
  };
  const owner = summary.names.filter(Boolean).join(" & ");
  const sent = wordText(props, "wishes.sent");
  const sentBody = wordText(props, "wishes.sentBody", { owner });
  // World: G7's own wording as one note (design 5 §4.3.1: the envelope drops in, then the note); read when sent.
  const title = sent?.text ?? t("wish.sent");
  const note = useRef("");
  useEffect(() => {
    note.current = `${title}${/[.!?…]$/.test(title) ? " " : ". "}${sentBody?.text ?? t("wish.sentBody", { owner })}`;
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending || !online || gate.shut) return;
    const found = { name: problemOf("name", draft.name), body: problemOf("body", draft.body) };
    setErrors(found);
    setConsentError(agreed ? null : "wish.consentRequired");
    const first = found.name ? "#wish-name" : found.body ? "#wish-body" : agreed ? null : "#wish-consent";
    if (first) return dialog.current?.querySelector<HTMLElement>(first)?.focus();
    const sub = draft.sub ?? crypto.randomUUID();
    setDraft({ ...draft, sub });
    setSending(true);
    setProblem(null);
    let res: Response;
    try {
      res = await send("/api/guest/wish", { submission_id: sub, display_name: draft.name, body: draft.body, lang, consent: noticeNow().version }, cred);
    } catch {
      if (!live.current) return;
      setSending(false);
      return setProblem("wish.uncertain");
    }
    const r = await res.json().catch(() => null);
    if (!live.current) return;
    setSending(false);
    // G7 only for the server's own "sent"; any other success shape is unconfirmed.
    if (res.ok) {
      if (r?.status !== "sent") return setProblem("wish.uncertain");
      setDraft(freshDraft(summary));
      if (!onPosted) return show("sent", "h2");
      onPosted(note.current);
      return onClose(false);
    }
    if (res.status === 404) return onGone();
    if (res.status === 409 && r?.error === "needs_consent") {
      // The notice changed while the form was open: nothing was stored or counted; tick again (privacy design §4.1).
      focusTo.current = "#wish-consent";
      setAgreed(false);
      gate.wait();
      return setConsentError("wish.consentAgain");
    }
    // A 429 without a wait is not ours (a platform limit): nothing was stored.
    if (res.status === 429 && Number(r?.retry_after) > 0) return setLimit({ now: Date.now(), wait: Number(r.retry_after), shared: r.shared === true, page: r.page === true });
    if (res.status === 429) return setProblem("wish.notSent");
    // A refused request stored nothing; anything else (503, a proxy error) may have.
    setProblem(res.status === 400 || res.status === 403 ? "wish.notSent" : "wish.uncertain");
  };
  const leave = wordText(props, "wishes.button");
  const back = wordText(props, "wishes.back");
  const field = (name: Field, label: CopyKey, placeholder: string) => {
    const n = perceived(draft[name]);
    const id = `wish-${name}`;
    const Tag = name === "name" ? "input" : "textarea";
    return (
      <div className={s.field}>
        <label htmlFor={id}>{t(label)}</label>
        <Tag
          id={id}
          value={draft[name]}
          placeholder={wordText(props, placeholder)?.text}
          autoComplete={name === "name" ? "nickname" : "off"}
          readOnly={sending}
          aria-required="true"
          aria-invalid={errors[name] ? true : undefined}
          aria-describedby={`${id}-error ${id}-count`}
          onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => edit(name, event.target.value)}
        />
        <span id={`${id}-count`} className={s.small}>
          {n}/{FIELDS[name].cap}
        </span>
        {errors[name] && (
          <p id={`${id}-error`} className={s.error}>
            {t(errors[name])}
          </p>
        )}
      </div>
    );
  };
  const sheet = (
    <dialog
      ref={dialog}
      className={s.sheet}
      aria-labelledby="wish-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // The browser may close it without asking (a second back gesture): keep the draft and let it open again.
      onClose={() => onClose(true)}
    >
      <div className={s.sheetHead}>
        <h2 id="wish-title" tabIndex={-1} lang={(panel === "sent" ? sent : leave)?.lang}>
          {panel === "sent" ? (sent?.text ?? t("wish.sent")) : (leave?.text ?? t("wish.leave"))}
        </h2>
        <button type="button" className={`${s.secondary} ${s.closeGlyph}`} aria-label={t("settings.close")} onClick={close} />
      </div>
      {/* G6's writing edge by the intro policy; G7's seal on each confirmed wish, outside the flags (§10.2.1). */}
      {panel === "sent" ? <Signature key="sent" family="sent" intro="full" /> : <Signature key="form" family="form" intro={props.intro} onIntro={props.onIntro} />}
      {panel === "sent" && (
        <>
          <p lang={sentBody?.lang}>{sentBody?.text ?? t("wish.sentBody", { owner })}</p>
          {receipt?.(setCardsBusy)}
          <button type="button" className={s.primary} lang={back?.lang} data-back aria-disabled={cardsBusy || undefined} onClick={() => !cardsBusy && onClose(false)}>
            {back?.text ?? t("wish.back")}
          </button>
        </>
      )}
      {panel === "discard" && (
        <>
          <p>{t("wish.discardText")}</p>
          <div className={s.actions}>
            <button type="button" className={s.primary} data-keep onClick={() => show("form", "#wish-body")}>
              {t("wish.keep")}
            </button>
            <button type="button" className={s.secondary} onClick={() => onClose(false)}>
              {t("wish.discard")}
            </button>
          </div>
        </>
      )}
      {panel === "form" && (
        <form className={s.wishForm} noValidate onSubmit={submit}>
          {field("name", "wish.name", "wishes.namePlaceholder")}
          {field("body", "wish.body", "wishes.messagePlaceholder")}
          <div className={s.field}>
            <label className={s.consent}>
              <input
                type="checkbox"
                id="wish-consent"
                checked={agreed}
                aria-invalid={consentError ? true : undefined}
                aria-describedby="wish-consent-error"
                onChange={(event) => {
                  if (sending) return;
                  setAgreed(event.target.checked);
                  setConsentError(null);
                }}
              />
              <span>{t("wish.consent", { owner })}</span>{" "}
              {/* Inside the label but interactive, so it opens P1 without toggling the box. */}
              <a
                href="/privacy"
                onClick={(event) => {
                  event.preventDefault();
                  setReading(true);
                }}
              >
                {t("wish.consentLink")}
              </a>
            </label>
            {consentError && (
              <p id="wish-consent-error" className={s.error}>
                {t(consentError)}
              </p>
            )}
          </div>
          <NoticeGate
            id="wish"
            gate={gate.gate}
            t={t}
            waiting="wish.noticeWaiting"
            onReload={async () => {
              if (!(await gate.reload())) return;
              setAgreed(false); // a fresh tick for the notice now shown
              setConsentError(null);
              focusTo.current = "a[href='/privacy']";
            }}
          />
          <p className={s.small}>{t("wish.privacy")}</p>
          {!online && <p role="status">{t("wish.offline")}</p>}
          {problem && <p role="alert">{t(problem)}</p>}
          <button type="submit" className={s.primary} aria-disabled={sending || !online || gate.shut || undefined}>
            {t(sending ? "wish.sending" : "wish.send")}
          </button>
        </form>
      )}
      {limit && (
        <LimitNotice
          {...limit}
          lang={lang}
          t={t}
          onOk={() => {
            focusTo.current = "[type=submit], [data-keep]"; // the form, or the discard question if Close came first
            setLimit(null);
          }}
          onView={() => onClose(true)}
        />
      )}
    </dialog>
  );
  return (
    <>
      {sheet}
      {reading && (
        <NoticeSheet
          lang={lang}
          t={t}
          onClose={() => {
            focusTo.current = "a[href='/privacy']"; // back to the link, the draft and the box as they were
            setReading(false);
          }}
        />
      )}
    </>
  );
}

// P1 stacked over G6 in the page's theme (privacy design §3.1): Close and Escape return to the form. One way out
// (owner, 2026-11-28): Back and Close would do the same here.
export function NoticeSheet({ lang, t, onClose }: { lang: Lang; t: T; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={p.sheet}
      aria-labelledby="privacy-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <div className={p.sheetHead}>
        <button type="button" className={s.secondary} onClick={onClose}>
          {t("settings.close")}
        </button>
      </div>
      <PrivacyNotice lang={lang} level={2} />
    </dialog>
  );
}

// The daily-limit notice (canvas page 14, Q75): kind wording and the exact come-back time from the latest-expiring
// exceeded limit, no rule numbers; the shared-network line when the IP limit was the one reached (Q78). T6.3 (Q190):
// when the page's day is full (page), its own wording wins (the guest may have sent nothing), the Wi-Fi line has its own
// words beside it, and going offline while it is open shortens the text and says so once.
// Board 14's line drawing above the daily-limit title (T4.7, Codex review): one per theme, the theme's own shown by CSS;
// decor, its colours from the theme tokens.
function NoticeArt() {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 160 116" } as const;
  return (
    <span className={s.noticeArt} data-notice-art="" aria-hidden="true">
      <svg data-art="a" {...line}>
        <ellipse cx="80" cy="100" rx="42" ry="5" opacity=".25" />
        <rect x="31" y="35" width="98" height="60" rx="12" fill="currentColor" fillOpacity=".08" />
        <path d="M32 42l40 28q8 6 16 0l40-28M34 89l28-24m64 24L98 65M41 43h19" opacity=".65" />
        <path d="M80 41s-17-10-17-19c0-10 13-12 17-3 4-9 17-7 17 3 0 9-17 19-17 19Z" fill="currentColor" fillOpacity=".22" />
        <path d="M19 52v8m-4-4h8M138 24v6m-3-3h6" opacity=".6" />
      </svg>
      <svg data-art="b" {...line}>
        <path d="M108 14a18 18 0 1 0 24 24 19 19 0 0 1-24-24Z" fill="currentColor" fillOpacity=".12" />
        <path d="M74 8v14m-9 3q9-10 18 0" opacity=".7" />
        <path d="m74 27 13 22 25 5-17 20 2 26 -23 -11 -24 11 3-26-17-20 26-5Z" fill="currentColor" fillOpacity=".08" />
        <path d="M60 65q4 5 8 0m12 0q4 5 8 0m-17 12q4 3 8 0" />
        <path d="M24 24v10m-5-5h10m104 41v8m-4-4h8" />
        <circle cx="28" cy="87" r="1.5" />
      </svg>
      <svg data-art="c" {...line}>
        <path data-p="board" d="m27 72 65-21 42 26-64 26Z" />
        <path d="m27 78 43 27 64-23M35 73l35 21 53-17" strokeDasharray="2 4" opacity=".65" />
        <g transform="rotate(-18 80 61)">
          <path data-p="pawn" d="M65 58q4 12-7 23h44Q91 70 95 58Z" />
          <ellipse data-p="pawn" cx="80" cy="82" rx="24" ry="6" />
          <circle data-p="head" cx="80" cy="43" r="17" />
          <path data-p="ink" d="M65 60h30m-24-18q3 4 6 0m7 0q3 4 6 0" />
        </g>
        <path data-p="edge" d="M119 30h8l-8 9h8m6-20h5l-5 6h5" />
      </svg>
      <svg data-art="d" {...line} strokeWidth={1}>
        <path d="M26 31h108v64H26ZM26 32l54 37 54-37M26 95l38-36m70 36L96 59" />
        <circle data-p="seal" cx="80" cy="66" r="6" />
        <path d="M68 108h24M80 6v10" opacity=".6" />
      </svg>
    </span>
  );
}
export function LimitNotice(props: { now: number; wait: number; shared: boolean; page?: boolean; lang: Lang; t: T; onOk: () => void; onView: () => void }) {
  const { now, wait, shared, page, lang, t, onOk, onView } = props;
  const online = useOnline();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  const until = new Date(Math.ceil((now + wait * 1000) / 60_000) * 60_000); // rounded up: never a minute too early
  const locale = lang === "vi" ? "vi-VN" : "en-GB";
  const time = until.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const minutes = Math.ceil(wait / 60);
  // Local calendar days from today to the rounded deadline: today, next day, or its date beyond (a DST day or rounding).
  const days = Math.round((new Date(until).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const date = until.toLocaleDateString(locale, { day: "numeric", month: "long" });
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      className={`${s.sheet} ${s.noticeCard}`}
      aria-labelledby="limit-title"
      aria-describedby="limit-description limit-return"
      // React passes these up to the sheet's own handlers: stop them, so one Escape closes the notice only.
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOk();
      }}
      onClose={(event) => {
        event.stopPropagation();
        onOk();
      }}
    >
      <NoticeArt />
      <h2 id="limit-title">{t(page ? "limit.pageTitle" : "limit.title")}</h2>
      <p id="limit-description">{t(page ? (online ? "limit.pageText" : "limit.pageOffline") : shared ? "limit.textShared" : "limit.text")}</p>
      <p id="limit-return">{t(days <= 0 ? "limit.at" : days === 1 ? "limit.atNextDay" : "limit.atDate", { time, date })}</p>
      <p className={s.small}>{t("limit.in", { h: Math.floor(minutes / 60), m: minutes % 60 })}</p>
      {shared && <p>{t(page ? "limit.pageShared" : "limit.shared")}</p>}
      {page && !online && <p role="status">{t("wish.offline")}</p>}
      <button type="button" className={s.primary} onClick={onOk}>
        {t("limit.ok")}
      </button>
      <button type="button" className={s.linkRow} onClick={onView}>
        {t("limit.view")}
        <LineIcon d="right" />
      </button>
    </dialog>
  );
}

const ratio = (photo: { width: number | null; height: number | null }) => `${photo.width ?? 4} / ${photo.height ?? 3}`;
function MemoryCard({ item, url, onExpired, lang, t }: { item: Item; url: Record<string, string>; onExpired: () => void; lang: Lang; t: T }) {
  const title = pickLang(lang, [[item.lang, item.title], [item.lang_alt, item.title_alt]]);
  const photo = item.media?.find((m) => m.kind === "photo");
  const photos = item.media?.filter((m) => m.kind === "photo").length ?? 0;
  const video = item.media?.some((m) => m.kind === "video");
  const alt = photo && pickLang(lang, [[item.lang, photo.alt], [item.lang_alt, photo.alt_alt]]);
  return (
    // The id names the card's link (aria-labelledby): Chromium does not name a link from an article inside it.
    <article className={s.card} id={`card-${item.id}`}>
      {/* T4.6 step 3 review: the thumbnail's box, from the photo's size, is kept (framed) until its address is signed, so the
          list's layout is final at once: Back restores the guest's place and nothing shifts when the images arrive. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it */}
      {photo && url[photo.id] && <img className={s.thumb} style={{ aspectRatio: ratio(photo) }} src={url[photo.id]} alt={alt?.text ?? ""} lang={alt?.lang} width={photo.width ?? undefined} height={photo.height ?? undefined} onError={onExpired} />}
      {(!photo || !url[photo.id]) && (
        <div className={`${s.thumb} ${s.pileSlot} ${s.thumbWaiting}`} data-slot={item.sort_order % PILE} style={photo ? { aspectRatio: ratio(photo) } : undefined}>
          <PictureIcon />
        </div>
      )}
      {(photos > 1 || video) && (
        <span className={s.cardBadge}>
          {video ? <PlayIcon /> : null}
          {video ? t("memories.video") : t("memories.photos", { n: photos })}
        </span>
      )}
      {title && (
        <h3 className={s.cardTitle} lang={title.lang}>
          {title.text}
        </h3>
      )}
      {item.event_date && item.date_precision && <p className={s.small}>{guestDate(item.event_date, item.date_precision, lang)}</p>}
    </article>
  );
}

function PlaceCard({ item, url, onExpired, lang, onOpen }: { item: Item; url: Record<string, string>; onExpired: () => void; lang: Lang; onOpen: () => void }) {
  const title = pickLang(lang, [[item.lang, item.title], [item.lang_alt, item.title_alt]]);
  const photo = item.media?.find((m) => m.kind === "photo");
  return (
    <button type="button" className={`${s.card} ${s.placeCard}`} data-place={item.id} onClick={onOpen}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it */}
      {photo && url[photo.id] && <img className={s.thumb} src={url[photo.id]} alt="" width={photo.width ?? undefined} height={photo.height ?? undefined} onError={onExpired} />}
      {title && (
        <span className={s.cardTitle} lang={title.lang}>
          {title.text}
        </span>
      )}
      {item.event_date && item.date_precision && <span className={s.small}>{guestDate(item.event_date, item.date_precision, lang)}</span>}
    </button>
  );
}

// G4 place sheet (Phase 3, Q150): a native modal; focus on its heading; previous and next wrap; Escape and Close return
// focus to the place's card. The page's menu button hides under it (Q68, guest.module.css).
export function PlaceSheet(props: { world?: boolean; item: Item; count: number; lang: Lang; cred?: Cred; t: T; onGone: () => void; onStep: (by: number) => void; onClose: () => void }) {
  const { world, item, count, lang, cred, t, onGone, onStep, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = item.media?.find((m) => m.kind === "photo");
  const { urls, refresh } = useMedia(photo ? [photo.id] : [], "display", cred, onGone);
  const [failed, setFailed] = useState<string>();
  const src = photo && urls[photo.id];
  const title = pickLang(lang, [[item.lang, item.title], [item.lang_alt, item.title_alt]]);
  const note = pickLang(lang, [[item.lang, item.body], [item.lang_alt, item.body_alt]]);
  const alt = photo && pickLang(lang, [[item.lang, photo.alt], [item.lang_alt, photo.alt_alt]]);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    d?.querySelector<HTMLElement>("h2")?.focus();
  }, [item.id]);
  return (
    <dialog
      ref={dialog}
      className={world ? `${s.sheet} ${s.worldPlace}` : s.sheet}
      aria-labelledby="place-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {world && <p className={s.kicker} aria-hidden="true">{t("brand")}</p>}
      <div className={s.sheetHead}>
        <h2 id="place-title" tabIndex={-1} lang={title?.lang}>
          {title?.text ?? t("nav.together")}
        </h2>
        <button type="button" className={world ? `${s.secondary} ${s.closeGlyph}` : s.secondary} aria-label={t("settings.close")} onClick={onClose}>
          {!world && t("settings.close")}
        </button>
      </div>
      {world && (!src || failed === src) ? (
        <div className={s.placePlaceholder} aria-hidden="true"><PictureIcon /></div>
      ) : photo && src && (
        // eslint-disable-next-line @next/next/no-img-element -- signed URL, never pass through the optimizer
        <img className={s.sheetPhoto} src={src} alt={alt?.text ?? ""} lang={alt?.lang} width={photo.width ?? undefined} height={photo.height ?? undefined}
          onError={() => { if (world) setFailed(src); refresh(); }} />
      )}
      {item.event_date && item.date_precision && <p className={s.small}>{guestDate(item.event_date, item.date_precision, lang)}</p>}
      {[title, note].some((x) => x && x.lang !== lang) && <p className={s.small}>{t("detail.original")}</p>}
      {note && <p lang={note.lang}>{note.text}</p>}
      {count > 1 && (
        <div className={s.actions}>
          <button type="button" className={s.secondary} aria-label={t("together.prev")} onClick={() => onStep(-1)}>
            {world ? t("together.prev") : "‹"}
          </button>
          <button type="button" className={s.secondary} aria-label={t("together.next")} onClick={() => onStep(1)}>
            {world ? t("together.next") : "›"}
          </button>
        </div>
      )}
    </dialog>
  );
}

type Page = { k: "open" } | { k: "msg" } | { k: "ph"; from: number; photos: (GuestMediaRef & { kind: string })[] } | { k: "vid" };
const PER_PAGE = 4; // photos on a photo page after the cover (approved album, phone)

// G3 memory album (screens G3; T3.1c): the opening page with the cover, the message with its voice note, photo pages,
// the video page. Previous and next keep focus on their buttons; the page label opens the contents; a photo opens the
// viewer, whose Escape returns focus to that photo. Video and voice are signed only when played (G2 -> G3 rule 2).
// shortcut: one page at a time at every size and no page-turn effect; the laptop spread and the turn come with the
// motion work.
export function AlbumView(props: Props & { id: string; onBack: () => void; intro?: Intro | null; onIntro?: () => void }) {
  const { id, lang, cred, t, onGone, onBack } = props;
  const [item, setItem] = useState<Item | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(0);
  const [contents, setContents] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [viewing, setViewing] = useState<number | null>(null);
  const [playVideo, setPlayVideo] = useState(false);
  const [playVoice, setPlayVoice] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const label = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    guestPost<{ item: Item }>("/api/guest/item", { id }, cred)
      .then((r) => {
        if (!live) return;
        setItem(r.item);
        setState("ready");
      })
      .catch((error) => {
        if (!live) return;
        if (error instanceof Gone) onGone();
        else setState(error instanceof NotFound ? "missing" : "error");
      });
    return () => {
      live = false;
    };
  }, [id, cred, onGone, attempt]);

  // The heading (or the gone notice) takes focus once there is something to read (guest UI §5).
  useEffect(() => {
    if (state === "ready" || state === "missing") root.current?.querySelector<HTMLElement>("h1")?.focus();
  }, [state]);

  const all = item?.media ?? [];
  const photos = all.filter((m) => m.kind === "photo");
  const video = all.find((m) => m.kind === "video");
  const voice = all.find((m) => m.kind === "audio");
  const { urls: shown, refresh: reshown } = useMedia(photos.map((m) => m.id), "display", cred, onGone);
  const { urls: poster, refresh: reposter } = useMedia(video ? [video.id] : [], "poster", cred, onGone);
  const { urls: videoUrl, refresh: revideo, retry: retryVideo } = useMedia(playVideo && video ? [video.id] : [], "video", cred, onGone);
  const { urls: voiceUrl, refresh: revoice, retry: retryVoice } = useMedia(playVoice && voice ? [voice.id] : [], "audio", cred, onGone);

  const back = (
    <a className={s.back} href={`${baseOf(cred)}/memories`} onClick={(event) => { event.preventDefault(); onBack(); }}>
      <LineIcon d="back" />
      {t("detail.back")}
    </a>
  );
  if (state !== "ready" || !item)
    return (
      <div className={s.section} ref={root}>
        {state === "loading" && <p role="status">{t("state.loading")}</p>}
        {state === "missing" && <h1 tabIndex={-1}>{t("detail.gone")}</h1>}
        {state === "error" && (
          <>
            <p role="alert">{t("state.readFailed")}</p>
            <button type="button" className={s.secondary} onClick={() => { setState("loading"); setAttempt((n) => n + 1); }}>
              {t("state.retry")}
            </button>
          </>
        )}
        {state !== "loading" && back}
      </div>
    );

  const title = pickLang(lang, [[item.lang, item.title], [item.lang_alt, item.title_alt]]);
  const note = pickLang(lang, [[item.lang, item.body], [item.lang_alt, item.body_alt]]);
  const transcript = voice && pickLang(lang, [[item.lang, voice.alt], [item.lang_alt, voice.alt_alt]]);
  const altOfPhoto = (m: GuestMediaRef) => pickLang(lang, [[item.lang, m.alt], [item.lang_alt, m.alt_alt]]);
  const pages: Page[] = [{ k: "open" }];
  if (note || voice) pages.push({ k: "msg" });
  for (let i = 1; i < photos.length; i += PER_PAGE) pages.push({ k: "ph", from: i, photos: photos.slice(i, i + PER_PAGE) });
  if (video) pages.push({ k: "vid" });
  const chapterName = { open: t("detail.opening"), msg: t("detail.message"), ph: t("detail.photos"), vid: t("detail.video") };
  const chapters = (["open", "msg", "ph", "vid"] as const).map((k) => ({ k, at: pages.findIndex((p) => p.k === k) })).filter((c) => c.at >= 0);
  const here = pages[Math.min(page, pages.length - 1)];
  const turn = (to: number) => {
    if (to < 0 || to >= pages.length) return;
    setPage(to);
    setAnnounce(`${t("detail.page", { n: to + 1, total: pages.length })} · ${chapterName[pages[to].k]}`);
  };
  const photoButton = (m: GuestMediaRef, i: number) => {
    const alt = altOfPhoto(m);
    return (
      <button
        key={m.id}
        type="button"
        className={`album-photo ${s.albumPhoto}`}
        aria-label={shown[m.id] && alt?.text ? undefined : t("home.photo", { n: i + 1, total: photos.length })}
        onClick={(event) => { opener.current = event.currentTarget; setViewing(i); }}>
        {shown[m.id] ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it
          <img src={shown[m.id]} alt={alt?.text ?? ""} lang={alt?.lang} width={m.width ?? undefined} height={m.height ?? undefined} onError={reshown} />
        ) : (
          <span className={s.photoSlot} style={{ aspectRatio: `${m.width ?? 4} / ${m.height ?? 3}` }}>
            <PictureIcon />
          </span>
        )}
      </button>
    );
  };

  return (
    <div className={s.album} ref={root}>
      {back}
      {/* G3 (T4.7 boards): the memory as one page card, with its page number at the foot. */}
      <div className={s.albumCard} data-album-card="">
        <header>
          {item.event_date && item.date_precision && <p className={s.albumMeta}>{guestDate(item.event_date, item.date_precision, lang)}</p>}
          <h1 tabIndex={-1} lang={title?.lang}>
            {title?.text}
          </h1>
          <Signature family="album" intro={props.intro} onIntro={props.onIntro} />
          {title && title.lang !== lang && <p className={s.small}>{t("detail.original")}</p>}
        </header>
        <section className={s.albumPage} aria-label={chapterName[here.k]}>
          {here.k === "open" && photos[0] && photoButton(photos[0], 0)}
          {/* The opening page lists the other chapters as rows; a row turns to it and focus goes to the page label. */}
          {here.k === "open" && chapters.length > 1 && (
            <ul className={s.chapterRows} data-chapters="">
              {chapters
                .filter((c) => c.k !== "open")
                .map((c) => (
                  <li key={c.k}>
                    <button type="button" onClick={() => { turn(c.at); label.current?.focus(); }}>
                      {c.k === "ph" ? `${chapterName.ph} · ${photos.length}` : chapterName[c.k]}
                      <LineIcon d="right" />
                    </button>
                  </li>
                ))}
            </ul>
          )}
          {here.k === "msg" && (
            <>
              <h2>{t("detail.message")}</h2>
              {/* One note per screen: the header's, shown on every page, already says it when the title fell back. */}
              {note && note.lang !== lang && title?.lang === lang && <p className={s.small}>{t("detail.original")}</p>}
              {note && <p lang={note.lang}>{note.text}</p>}
              {voice && (
                <div className={s.voice}>
                  <h3>{t("detail.voice")}</h3>
                  {voiceUrl[voice.id] ? (
                    <audio controls autoPlay src={voiceUrl[voice.id]} onError={revoice} />
                  ) : (
                    <button type="button" className={s.secondary} onClick={() => { setPlayVoice(true); retryVoice(); }}>
                      {t("detail.playVoice")}
                    </button>
                  )}
                  {transcript && (
                    <details>
                      <summary>{t("detail.transcript")}</summary>
                      <p lang={transcript.lang}>{transcript.text}</p>
                    </details>
                  )}
                </div>
              )}
            </>
          )}
          {here.k === "ph" && <div className={s.albumGrid}>{here.photos.map((m, j) => photoButton(m, here.from + j))}</div>}
          {here.k === "vid" && video && (
            <div className={s.video}>
              {videoUrl[video.id] ? (
                <video controls autoPlay src={videoUrl[video.id]} poster={poster[video.id]} width={video.width ?? undefined} height={video.height ?? undefined} onError={revideo} />
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it */}
                  {poster[video.id] && <img src={poster[video.id]} alt="" width={video.width ?? undefined} height={video.height ?? undefined} onError={reposter} />}
                  <button type="button" className={s.primary} onClick={() => { setPlayVideo(true); retryVideo(); }}>
                    {t("detail.playVideo")}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
        <p className={s.folio} aria-hidden="true">
          {String(page + 1).padStart(2, "0")}
          <span>{String(pages.length).padStart(2, "0")}</span>
        </p>
      </div>
      <nav className={s.albumNav} aria-label={t("detail.contents")}>
        <button type="button" className={s.secondary} aria-label={t("detail.prev")} aria-disabled={page === 0 || undefined} onClick={() => turn(page - 1)}>
          <LineIcon d="left" />
          {t("detail.prevShort")}
        </button>
        <button ref={label} type="button" className={s.secondary} aria-expanded={contents} aria-controls="album-contents" onClick={() => setContents((x) => !x)}>
          {t("detail.page", { n: page + 1, total: pages.length })}
          <LineIcon d="down" />
        </button>
        <button type="button" className={s.secondary} aria-label={t("detail.next")} aria-disabled={page === pages.length - 1 || undefined} onClick={() => turn(page + 1)}>
          {t("detail.nextShort")}
          <LineIcon d="right" />
        </button>
      </nav>
      {contents && (
        <ul id="album-contents" className={s.contents}>
          {chapters.map((c) => (
            <li key={c.k}>
              <button type="button" className={s.secondary} aria-current={here.k === c.k || undefined} onClick={() => { turn(c.at); setContents(false); label.current?.focus(); }}>
                {chapterName[c.k]}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={s.visuallyHidden} role="status">
        {announce}
      </p>
      {viewing !== null && photos[viewing] && (
        <PhotoViewer
          photo={photos[viewing]}
          url={shown[photos[viewing].id]}
          onExpired={reshown}
          alt={altOfPhoto(photos[viewing])}
          n={viewing + 1}
          total={photos.length}
          t={t}
          onStep={(by) => setViewing((viewing + by + photos.length) % photos.length)}
          onClose={() => {
            setViewing(null);
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      )}
    </div>
  );
}

function PhotoViewer(props: {
  photo: GuestMediaRef; url?: string; alt: { text: string; lang: Lang } | null; n: number; total: number; t: T;
  onStep: (by: number) => void; onClose: () => void; onExpired: () => void;
}) {
  const { photo, url, alt, n, total, t, onStep, onClose, onExpired } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>("button")?.focus();
    }
  }, []);
  return (
    <dialog
      ref={dialog}
      className={s.viewer}
      aria-label={t("home.photo", { n, total })}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <button type="button" className={s.secondary} onClick={onClose}>
        {t("settings.close")}
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; the image optimizer would cache it */}
      {url && <img src={url} alt={alt?.text ?? ""} lang={alt?.lang} width={photo.width ?? undefined} height={photo.height ?? undefined} onError={onExpired} />}
      <div className={s.stackControls}>
        <button type="button" className={s.secondary} aria-label={t("home.prev")} onClick={() => onStep(-1)}>
          ‹
        </button>
        <p className={s.small} role="status">
          {t("home.photo", { n, total })}
        </p>
        <button type="button" className={s.secondary} aria-label={t("home.next")} onClick={() => onStep(1)}>
          ›
        </button>
      </div>
    </dialog>
  );
}
