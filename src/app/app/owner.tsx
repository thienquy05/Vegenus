"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Kind, Lang, Section } from "@/lib/content";
import { cardState, counter, type Home, type HomeRead } from "@/lib/home";
import { dashState, resumeStep, validPage, type Drafts, type Page } from "@/lib/setup";
import { Content } from "./content";
import type { CopyKey } from "./copy";
import { HomeEditor } from "./home";
import { Item } from "./item";
import { Announcers, L, LANG_NAMES, LogOut, SectionList, T, post, useOnline } from "./parts";
import { Upload } from "./upload";
import { ShareCard, ShareView } from "./share";
import { VisibilityView } from "./visibility";
import { SettingsView } from "./settings";
import { WordingView } from "./wording";
import { EmailView } from "./email-view";
import { MembersView } from "./members-view";
import { InvitesView } from "./invites-view";
import { AttentionLine, Spoken, UsageCard, UsageView, useUsage } from "./usage";
import { Wizard } from "./wizard";
import { Wishes } from "./wishes";
import { ZodiacOwnerView } from "./zodiac-view";
import s from "./owner.module.css";
import { requestSignal } from "@/lib/ui";

// O2 dashboard (owner UI "O2 and O3 revision for T2.1b"; E55). It reads the saved page in the browser, so loading,
// offline, access lost and a failed read are states of this screen; a read that never succeeded is never "empty".
type State = "loading" | "empty" | "resumed" | "done" | "error" | "accessLost";
type Read = { state: State | "signedOut"; page?: Page | null; drafts?: Drafts | null };

async function fetchPage(): Promise<Read> {
  if (!navigator.onLine) return { state: "error" };
  try {
    const res = await fetch("/api/owner/page", { method: "POST", signal: requestSignal() });
    if (res.status === 401) return { state: "signedOut" };
    if (res.status === 403) return { state: "accessLost" };
    if (!res.ok) return { state: "error" };
    const body = await res.json();
    // T3.1p: the page validator O9 uses (CHECKS.md "Server needs"); a malformed page is unreadable, not a page.
    if (body?.page !== null && !validPage(body?.page)) return { state: "error" };
    return { state: dashState(body.page), ...body };
  } catch {
    return { state: "error" };
  }
}

// O8 and O9 open each other (the Share shortcut, the Private notice); from is where Back goes, focus what it focuses there.
type View =
  | { name: "dashboard" }
  | { name: "content"; section: Section; status?: CopyKey }
  | { name: "item"; id: string | null; kind: Kind; section: Section }
  | { name: "upload"; id: string; kind: Kind; section: Section }
  | { name: "home" }
  | { name: "usage" }
  | { name: "share"; from: View | null; back?: boolean }
  | { name: "visibility"; from: View | null; back?: boolean }
  | { name: "settings"; returnFocus?: string }
  | { name: "wording"; lang?: Lang }
  | { name: "email" }
  | { name: "members"; returnFocus?: string; target?: string }
  | { name: "invites" }
  | { name: "wishes" }
  | { name: "zodiac" };

type Props = {
  state: State;
  page: Page | null;
  offline: boolean;
  onSetup: () => void;
  onRetry: () => void;
  onContent: () => void;
  status?: CopyKey | null;
  // The result's heading or message, focused after a read the owner asked for.
  headingRef?: RefObject<HTMLElement | null>;
  // The read was the owner's: focus reads the message, so the alert region stays empty (announced once).
  focused?: boolean;
  // The Home card (owner UI O17 and the O2 Home card): its own read, the time its counter is computed at, its actions.
  home?: HomeRead;
  now?: Date;
  onHome?: () => void;
  onHomeRetry?: () => void;
  // O10's entries on O2 (T2.5b): the attention line above the cards, the Usage card, and what their reads announce.
  attention?: ReactNode;
  usageCard?: ReactNode;
  said?: ReactNode;
  onShare?: (opener: string) => void;
  onVisibility?: () => void;
  onSettings?: () => void;
  // T3.2 (O2 → O7): the pending-wish count and the way to moderation.
  onWishes?: () => void;
  // T3.9b (O2 → Z1): the Zodiac screen.
  onZodiac?: () => void;
  // T3.1p: the return read after O8 or O9 (or a back-forward restore) is running, or failed with the snapshot kept.
  stale?: "pending" | "failed" | null;
};

export function Dashboard({ state, page, offline, onSetup, onRetry, onContent, status, headingRef, focused = false, home, now, onHome, onHomeRetry, attention, usageCard, said, onShare, onVisibility, onSettings, onWishes, onZodiac, stale = null }: Props) {
  const h2 = headingRef as RefObject<HTMLHeadingElement | null> | undefined;
  const message = headingRef as RefObject<HTMLParagraphElement | null> | undefined;
  const reason = offline ? "offline-reason" : undefined;
  const alert = focused ? null : state === "error" ? "common.readError" : state === "accessLost" ? "common.accessLost" : null;
  return (
    <div className={s.page}>
      <header className={s.topbar}>
        <h1 id="dashboard-title" className={s.topbarText} tabIndex={-1}>
          <T k="dashboard.overview" />
        </h1>
      </header>
      <main className={s.main}>
        <Announcers status={offline ? "common.offline" : status} alert={alert}>
          {state === "done" && said}
        </Announcers>
        {offline && (
          <p id="offline-reason" className={s.notice}>
            <T k="common.offline" />
          </p>
        )}
        {state === "loading" && (
          <section className={`${s.surface} ${s.narrow}`} aria-busy="true">
            <p>
              <T k="common.loading" />
            </p>
            <div className={s.skeletons} aria-hidden="true">
              <div className={s.skeleton} />
              <div className={s.skeleton} />
              <div className={`${s.skeleton} ${s.skeletonBlock}`} />
            </div>
          </section>
        )}
        {state === "error" && (
          <section className={`${s.surface} ${s.narrow}`}>
            <p className={s.error} tabIndex={-1} ref={message}>
              <T k="common.readError" />
            </p>
            <button type="button" className={s.secondary} disabled={offline} aria-describedby={reason} onClick={onRetry}>
              <L k="common.tryAgain" />
            </button>
          </section>
        )}
        {state === "accessLost" && (
          <section className={`${s.surface} ${s.narrow}`}>
            <p className={s.error} tabIndex={-1} ref={message}>
              <T k="common.accessLost" />
            </p>
          </section>
        )}
        {(state === "empty" || state === "resumed") && (
          <section className={`${s.surface} ${s.narrow} ${s.empty}`}>
            <h2 tabIndex={-1} ref={h2}>
              <T k="dashboard.empty" />
            </h2>
            {state === "resumed" && (
              <>
                <p className={s.badge}>
                  <T k="visibility.private" />
                </p>
                <p className={s.help}>
                  <T k="resume.help" />
                </p>
                <p className={s.help}>
                  <T k="private.help" />
                </p>
              </>
            )}
            <ol className={s.checklist}>
              <li>
                <T k="empty.one" />
              </li>
              <li>
                <T k="empty.two" />
              </li>
              <li>
                <T k="empty.three" />
              </li>
            </ol>
            <button type="button" className={s.primary} disabled={offline} aria-describedby={reason} onClick={onSetup}>
              <L k={state === "empty" ? "dashboard.setup" : "dashboard.continue"} />
            </button>
          </section>
        )}
        {state === "done" && page && status && (
          <p className={s.notice}>
            <T k={status} />
          </p>
        )}
        {state === "done" && page && stale === "failed" && (
          <section className={`${s.surface} ${s.narrow}`}>
            <p id="return-error" className={s.error}>
              <T k="common.readError" />
            </p>
            <button id="dashboard-retry" type="button" className={s.secondary} disabled={offline} aria-describedby={["return-error", reason].filter(Boolean).join(" ")} onClick={onRetry}>
              <L k="common.tryAgain" />
            </button>
          </section>
        )}
        {state === "done" && page && attention}
        {state === "done" && page && (
          <div className={s.dashboard}>
            <section className={`${s.surface} ${s.summary}`}>
              <h2 tabIndex={-1} ref={h2}>
                <bdi>{page.label_a}</bdi> &amp; <bdi>{page.label_b}</bdi>
              </h2>
              <button type="button" className={s.primary} disabled={offline} aria-describedby={reason} onClick={onContent}>
                <L k="content.content" />
              </button>
            </section>
            <section id="visibility-card" className={s.surface} aria-labelledby="visibility-card-title">
              <h3 id="visibility-card-title" tabIndex={-1}>
                <T k="dashboard.visibility" />
              </h3>
              <p className={s.badge}>
                {(offline || stale) && (
                  <>
                    <T k="common.lastKnown" />
                    {" · "}
                  </>
                )}
                <T k={page.visibility === "private" ? "visibility.private" : page.visibility === "published" ? "visibility.published" : "visibility.token"} />
              </p>
              {page.visibility === "published" && page.vanity_name && (
                <p id="visibility-address">
                  <code className={s.address}>{`${location.host}/p/${page.vanity_name}`}</code>
                </p>
              )}
              {onVisibility && (
                <button
                  id="visibility-change"
                  type="button"
                  className={s.secondary}
                  disabled={offline}
                  aria-disabled={stale ? true : undefined}
                  aria-labelledby="visibility-card-title visibility-change-label"
                  aria-describedby={[stale === "failed" ? "return-error" : null, reason].filter(Boolean).join(" ") || undefined}
                  onClick={stale ? undefined : onVisibility}
                >
                  <span id="visibility-change-label">
                    <L k="review.change" />
                  </span>
                </button>
              )}
            </section>
            {onWishes && (page.sections.includes("guestbook") || (page.pending_wishes ?? 0) > 0) && (
              <section id="wishes-card" className={s.surface} aria-labelledby="wishes-card-title">
                <h3 id="wishes-card-title" tabIndex={-1}>
                  <T k="sections.guestbook" />
                </h3>
                <p>
                  <T k="wishes.waiting" vars={{ n: page.pending_wishes ?? 0 }} />
                </p>
                <button id="wishes-open" type="button" className={s.secondary} disabled={offline} aria-describedby={reason} onClick={onWishes}>
                  <L k="wishes.review" />
                </button>
              </section>
            )}
            {onSettings && (
              <section id="settings-card" className={s.surface} aria-labelledby="settings-card-title">
                <h3 id="settings-card-title" tabIndex={-1}>
                  <T k="settings.entry" />
                </h3>
                {offline && (
                  <p className={s.badge}>
                    <T k="common.lastKnown" />
                  </p>
                )}
                <dl className={s.stack}>
                  <div>
                    <dt>
                      <T k="review.names" />
                    </dt>
                    <dd>
                      <bdi>{page.label_a}</bdi> &amp; <bdi>{page.label_b}</bdi>
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <T k="language.label" />
                    </dt>
                    <dd>{LANG_NAMES[page.default_lang]}</dd>
                  </div>
                  <div>
                    <dt>
                      <T k="zone.label" />
                    </dt>
                    <dd>
                      <bdi>{page.timezone}</bdi>
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <T k="settings.theme" />
                    </dt>
                    <dd>
                      <T k={page.theme ? (`theme.${page.theme}` as CopyKey) : "settings.none"} />
                    </dd>
                  </div>
                </dl>
                <button
                  id="settings-change"
                  type="button"
                  className={s.secondary}
                  disabled={offline}
                  aria-describedby={reason || undefined}
                  onClick={onSettings}
                >
                  <L k="settings.change" />
                </button>
              </section>
            )}
            {onZodiac && (
              <section id="zodiac-card" className={s.surface} aria-labelledby="zodiac-card-title">
                <h3 id="zodiac-card-title" tabIndex={-1}>
                  <T k="sections.zodiac" />
                </h3>
                <button id="zodiac-open" type="button" className={s.secondary} disabled={offline} aria-describedby={reason} onClick={onZodiac}>
                  <L k="zodiac.entry" />
                </button>
              </section>
            )}
            <section className={`${s.surface} ${s.sectionsPanel}`}>
              <h3>
                <T k="review.sections" />
              </h3>
              <SectionList sections={page.sections} />
            </section>
            {onShare && <ShareCard page={page} offline={offline} stale={!!stale} onOpen={onShare} />}
            {home && <HomeCard home={home} now={now} offline={offline} onHome={onHome} onRetry={onHomeRetry} />}
            {usageCard}
          </div>
        )}
        <LogOut />
      </main>
    </div>
  );
}

const CARD_STATUS = { new: "home.new", draft: "home.cardDraft", published: "content.published", changes: "home.cardChanged" } as const;

// O2 Home card (PRD Q144 defaults 1, 8 and 11): read before any status or counter is shown; the counter is the
// published Home's, in the page time zone; a failed read has its own Try again and never reads as "No Home yet".
function HomeCard({ home, now, offline, onHome, onRetry }: { home: HomeRead; now?: Date; offline: boolean; onHome?: () => void; onRetry?: () => void }) {
  const reason = offline ? "offline-reason" : undefined;
  const ready = home.state === "ready" ? home.home : undefined;
  const start = ready?.published ? counter(ready.published.start_date, ready.timezone, now) : null;
  return (
    <section id="home-card" className={s.surface}>
      <h3 id="home-card-title" tabIndex={-1}>
        <T k="sections.home" />
      </h3>
      {home.state === "loading" && (
        <p role="status">
          <T k="common.loading" />
        </p>
      )}
      {home.state === "error" && (
        <>
          <p className={s.error} role="alert">
            <T k="common.readError" />
          </p>
          <button id="home-retry" type="button" className={s.secondary} disabled={offline} aria-describedby={reason} onClick={onRetry}>
            <L k="common.tryAgain" />
          </button>
        </>
      )}
      {ready !== undefined && (
        <>
          <p className={s.badge}>
            <T k={CARD_STATUS[cardState(ready)]} />
          </p>
          {start?.kind === "none" && (
            <p>
              <T k="home.noDate" />
            </p>
          )}
          {start?.kind === "future" && (
            <p>
              <T k="home.future" vars={{ date: start.date }} />
            </p>
          )}
          {start?.kind === "day" && (
            <p>
              <T k={start.utc ? "home.dayUtc" : "home.day"} vars={{ days: start.days }} />
            </p>
          )}
          <button id="home-action" type="button" className={s.secondary} disabled={offline} aria-describedby={reason} onClick={onHome}>
            <L k={ready ? "home.edit" : "home.setup"} />
          </button>
        </>
      )}
    </section>
  );
}

// wording: /app/wording opens O18 directly (Settings' new-tab link, `?lang=en|vi`); its Back goes to Settings.
export default function Owner({ wording }: { wording?: { lang?: Lang } } = {}) {
  const router = useRouter();
  const online = useOnline();
  const [state, setState] = useState<State>("loading");
  const [data, setData] = useState<{ page: Page | null; drafts: Drafts | null }>({ page: null, drafts: null });
  const [wizard, setWizard] = useState(false);
  // O4, O5 and O6 are views of /app, not routes (dynamic routes are refused, src/lib/routes.ts).
  const [view, setView] = useState<View>(wording ? { name: "wording", lang: wording.lang } : { name: "dashboard" });
  // The O2 control that opened O8 or O9 and its fallback, focused again once the return read has drawn the latest
  // snapshot (Q146 18).
  const opener = useRef<[string, string] | null>(null);
  const returning = useRef(false);
  const [stale, setStale] = useState<"pending" | "failed" | null>(null);
  // The usage snapshot O2 and O10 share (owner UI O10): read on the dashboard like the Home card, and by O10 itself.
  const usage = useUsage(online);
  const usageOpener = useRef<string | null>(null); // the O2 control that opened O10, focused again on Back
  const usageRetry = useRef(false);
  // The Home card's own read (owner UI O2 Home card): on the dashboard once the page is set up, again on each return
  // to it and on reconnecting; until it answers the card claims nothing.
  const [home, setHome] = useState<HomeRead>({ state: "loading" });
  const focusHome = useRef(false);
  const homeRead = useRef(0); // the latest Home read; an older answer is ignored
  const [status, setStatus] = useState<CopyKey | null>(null);
  // A Finish whose outcome is unknown keeps its retry through Leave and resume (owner UI O3 states).
  const [uncertain, setUncertain] = useState(false);
  const heading = useRef<HTMLElement>(null);
  const focusResult = useRef(false);
  // Only the first read is not the owner's; every later one moves focus to its result.
  const [asked, setAsked] = useState(false);
  // A message from the wizard ("Your page is set up") waits for the read, so the dashboard's mounted live region
  // announces it and it shows with the result.
  const pending = useRef<CopyKey | null>(null);

  const apply = useCallback(
    ({ state, page = null, drafts = null }: Read) => {
      if (state === "signedOut") return router.push("/login?next=%2Fapp");
      if (state === "empty" || state === "resumed" || state === "done") setData({ page, drafts });
      if (state === "done") setUncertain(false);
      setStatus(pending.current);
      pending.current = null;
      setState(state);
    },
    [router],
  );
  const signedOut = useCallback(() => router.push("/login?next=%2Fapp"), [router]);
  // announce: the owner asked (Try again), so the result is announced; a failure is the card's alert.
  const readHome = useCallback(
    (announce = false) => {
      const n = ++homeRead.current;
      void post<{ home: Home | null }>("/api/owner/home/get", {}).then((r) => {
        if (n !== homeRead.current) return;
        if (r.status === 401) return signedOut();
        const ok = r.status === 200 && r.body;
        setHome(ok ? { state: "ready", home: r.body!.home } : { state: "error" });
        if (announce && ok) setStatus("home.cardLoaded");
      });
    },
    [signedOut],
  );
  const onDashboard = state === "done" && view.name === "dashboard" && !wizard;
  useEffect(() => {
    if (onDashboard && online) readHome();
  }, [onDashboard, online, readHome]);
  // On each arrival at the dashboard; on reconnecting only while nothing has been read yet (the boards' rule), so a
  // kept error and its Try again are not swapped out under the owner.
  useEffect(() => {
    if (onDashboard) usage.load(false);
  }, [onDashboard]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (onDashboard && online && !usage.read.snapshot && usage.read.outcome === "loading") usage.load(false);
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps
  // Focus inside the Usage card or the attention line, kept when a redraw removes the focused control (no focusin then).
  const usageFocus = useRef(false);
  useEffect(() => {
    const seen = (e: FocusEvent) => (usageFocus.current = !!(e.target as Element).closest?.("#usage-card, #usage-attention"));
    document.addEventListener("focusin", seen);
    return () => document.removeEventListener("focusin", seen);
  }, []);
  useEffect(() => {
    if (view.name !== "dashboard" || !usageFocus.current || document.activeElement !== document.body) return;
    (document.getElementById("usage-retry") ?? document.getElementById("usage-entry-link") ?? document.getElementById("usage-card-title"))?.focus();
  }, [usage.read, view.name]);
  // A failed Try again on the card focuses its Try again again (owner UI O10 accessibility).
  useEffect(() => {
    if (usageRetry.current && usage.read.outcome !== "loading") {
      usageRetry.current = false;
      if (usage.read.outcome === "error") document.getElementById("usage-retry")?.focus();
    }
  }, [usage.read.outcome]);
  useEffect(() => {
    if (focusHome.current && view.name === "dashboard") {
      focusHome.current = false;
      document.getElementById("home-card-title")?.focus();
    }
    if (focusRetry.current && view.name === "dashboard") {
      focusRetry.current = false;
      document.getElementById("dashboard-retry")?.focus();
    } else if (stale !== "failed" && opener.current && view.name === "dashboard" && !returning.current) {
      // Only while nothing else holds focus: a late (background) re-read never takes focus the owner moved.
      const now = document.activeElement;
      if (!now || now === document.body || !now.isConnected)
        // The opener's card may be gone (O7 emptied the queue of a page with Wishes off): then O2's heading.
        (document.getElementById(opener.current[0]) ?? document.getElementById(opener.current[1]) ?? document.getElementById("dashboard-title"))?.focus();
      opener.current = null;
    }
    if (usageOpener.current && view.name === "dashboard") {
      (document.getElementById(usageOpener.current) ?? document.getElementById("usage-card-title"))?.focus();
      usageOpener.current = null;
    }
  }, [view, state, data, stale]);
  const leave = (next: typeof view) => {
    homeRead.current++; // a read still in flight belongs to the dashboard just left
    usage.leave();
    setHome({ state: "loading" });
    setView(next);
  };
  const pageRead = useRef(0); // the latest owner read; an older answer is ignored
  const focusRetry = useRef(false);
  const read = () => {
    const n = ++pageRead.current;
    setStale(null);
    setState("loading");
    void fetchPage().then((r) => n === pageRead.current && apply(r));
  };
  // T3.1p (owner UI O2 Visibility row): a kept snapshot says Last known while this read runs, and beside Try again when it
  // fails; any other answer (a page, none, 403, 401) is applied as usual, so no stale page outlives it.
  const kept = state === "done" && !!data.page;
  // focus: the owner came back from O8 or O9 (or pressed Try again), so a failure focuses Try again; a reconnect or a
  // back-forward restore is not the owner's action and never moves focus.
  const revalidate = (focus = true) => {
    returning.current = true;
    setStale(kept ? "pending" : null);
    const n = ++pageRead.current;
    void fetchPage().then((r) => {
      if (n !== pageRead.current) return;
      returning.current = false;
      if (r.state === "error" && kept) {
        focusRetry.current = focus;
        return setStale("failed");
      }
      setStale(null);
      if (r.state === "signedOut") {
        setData({ page: null, drafts: null }); // no page data while sign-in takes over (owner UI O2)
        setState("loading");
      }
      apply(r);
    });
  };
  const restore = useRef<() => void>(() => {});
  useEffect(() => {
    restore.current = onDashboard ? () => revalidate(false) : () => {}; // a restore of another view is that view's own
  });
  // Reconnecting on O2 revalidates it too (CHECKS line 6), so values read before going offline never look current.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) restore.current();
    wasOnline.current = online;
  }, [online]);
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => e.persisted && restore.current();
    addEventListener("pageshow", shown);
    return () => removeEventListener("pageshow", shown);
  }, []);

  useEffect(() => {
    void fetchPage().then(apply);
  }, [apply]);

  useEffect(() => {
    if (focusResult.current && state !== "loading") {
      focusResult.current = false;
      heading.current?.focus();
    }
  }, [state, wizard, view]);

  if (wizard) {
    return (
      <Wizard
        page={data.page}
        drafts={data.drafts}
        initialStep={data.page ? resumeStep(data.page) : 1}
        uncertain={uncertain}
        onUncertain={setUncertain}
        onExit={(message) => {
          pending.current = message ?? null;
          setStatus(null);
          setWizard(false);
          focusResult.current = true;
          setAsked(true);
          read();
        }}
      />
    );
  }
  if (view.name === "content") {
    return (
      <Content
        initialSection={view.section}
        status={view.status}
        onSignedOut={signedOut}
        onOpen={({ id, kind, section }) => setView({ name: "item", id, kind, section })}
        onBack={() => {
          focusResult.current = true;
          setStatus(null);
          setView({ name: "dashboard" });
        }}
      />
    );
  }
  if (view.name === "item") {
    return (
      <Item
        id={view.id}
        kind={view.kind}
        lang={(data.page?.default_lang ?? "vi") as Lang}
        onSignedOut={signedOut}
        onBack={(status) => setView({ name: "content", section: view.section, status })}
        onUpload={(id) => setView({ name: "upload", id, kind: view.kind, section: view.section })}
      />
    );
  }
  if (view.name === "home" && data.page) {
    return (
      <HomeEditor
        page={data.page}
        drafts={data.drafts}
        onSignedOut={signedOut}
        onContent={() => setView({ name: "content", section: "memories" })}
        onBack={() => {
          focusHome.current = true;
          setStatus(null);
          setView({ name: "dashboard" });
        }}
      />
    );
  }
  if (view.name === "usage") {
    return (
      <UsageView
        read={usage.read}
        said={usage.said}
        offline={!online}
        onLoad={usage.load}
        onSay={usage.say}
        onContent={() => {
          usage.leave();
          setView({ name: "content", section: "memories" });
        }}
        onBack={() => {
          usage.leave();
          setStatus(null);
          setView({ name: "dashboard" });
        }}
      />
    );
  }
  // Back from O8 or O9: to the view that opened it, or to O2, whose return read draws what O8 or O9 changed before focus
  // goes back to the opener; a failure is O2's own.
  const back = (from: View | null) => {
    if (from) return setView({ ...from, back: true } as View);
    setStatus(null);
    setView({ name: "dashboard" });
    revalidate();
  };
  if (view.name === "share") {
    return (
      <ShareView
        offline={!online}
        returnFocus={view.back ? "share-visibility" : undefined}
        onBack={() => back(view.from)}
        onVisibility={() => setView({ name: "visibility", from: view })}
      />
    );
  }
  if (view.name === "visibility") {
    return (
      <VisibilityView
        offline={!online}
        returnFocus={view.back}
        onBack={() => back(view.from)}
        onShare={() => setView({ name: "share", from: view })}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  // O19: Back returns to O2, whose return read draws the saved settings (and its Home card reads again on arrival, so a
  // changed zone moves the counter) before focus goes back to Change.
  // shortcut: a 401 on that return read goes to login as from O8 and O9, not to O2's own Sign in again; change all three together.
  if (view.name === "settings") {
    return (
      <SettingsView
        offline={!online}
        returnFocus={view.returnFocus}
        onWording={() => setView({ name: "wording" })}
        onEmail={() => setView({ name: "email" })}
        onMembers={() => setView({ name: "members" })}
        onBack={(snap) => {
          // O19's last accepted snapshot draws O2 at once; offline it stays there as Last known (CHECKS "Build contract").
          if (snap) setData((old) => ({ ...old, page: snap }));
          if (snap && !online) {
            opener.current = ["settings-card-title", "settings-card-title"]; // Change is disabled offline
            setStatus(null);
            setView({ name: "dashboard" });
          } else back(null);
        }}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  // O18: opened from Settings (or directly at /app/wording); Back returns to Settings, to the control that opened it.
  if (view.name === "wording") {
    return (
      <WordingView
        offline={!online}
        lang={view.lang}
        onBack={() => setView({ name: "settings", returnFocus: "settings-wording-open" })}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  // O14: opened from Settings; Back returns to Settings and its Open. Send times use the page's zone.
  if (view.name === "email") {
    return (
      <EmailView
        offline={!online}
        zone={data.page?.timezone ?? "UTC"}
        onBack={() => setView({ name: "settings", returnFocus: "settings-email-open" })}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  // O15: opened from Settings (Back returns to its Open) or from O16's Remove account at that Member (target). O15 is
  // mounted afresh on each visit, so every return from O16 reads it again; O16's Back focuses O15's Invite codes.
  if (view.name === "members") {
    return (
      <MembersView
        offline={!online}
        zone={data.page?.timezone ?? "UTC"}
        returnFocus={view.returnFocus}
        target={view.target}
        onBack={() => setView({ name: "settings", returnFocus: "settings-members-open" })}
        onInvites={() => setView({ name: "invites" })}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  if (view.name === "invites") {
    return (
      <InvitesView
        offline={!online}
        zone={data.page?.timezone ?? "UTC"}
        onBack={() => setView({ name: "members", returnFocus: "members-invites" })}
        onRemove={(target) => setView({ name: "members", target })}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  // O7: Back returns to O2, whose return read draws the new pending count before focus goes back to Review wishes.
  if (view.name === "wishes") {
    return (
      <Wishes
        onSignedOut={signedOut}
        onBack={() => {
          opener.current = ["wishes-open", "wishes-card-title"];
          back(null);
        }}
      />
    );
  }
  // Z1: Back returns to O2, whose return read draws an O9-relevant change before focus goes back to Manage Zodiac.
  if (view.name === "zodiac") {
    return (
      <ZodiacOwnerView
        offline={!online}
        zone={data.page?.timezone}
        onBack={() => {
          opener.current = ["zodiac-open", "zodiac-card-title"];
          back(null);
        }}
        onSetup={() => {
          setStatus(null);
          setView({ name: "dashboard" });
          setWizard(true);
        }}
      />
    );
  }
  if (view.name === "upload") {
    return <Upload id={view.id} onSignedOut={signedOut} onBack={() => setView({ name: "item", id: view.id, kind: view.kind, section: view.section })} />;
  }
  return (
    <Dashboard
      state={state}
      page={data.page}
      offline={!online}
      status={status}
      headingRef={heading}
      focused={asked}
      onSetup={() => {
        setStatus(null);
        setWizard(true);
      }}
      onContent={() => leave({ name: "content", section: "memories" })}
      home={home}
      onHome={() => leave({ name: "home" })}
      onShare={(id) => {
        opener.current = [id, "share-card-title"];
        leave({ name: "share", from: null });
      }}
      onVisibility={() => {
        opener.current = ["visibility-change", "visibility-card-title"];
        leave({ name: "visibility", from: null });
      }}
      onSettings={() => {
        opener.current = ["settings-change", "settings-card-title"];
        leave({ name: "settings" });
      }}
      onWishes={() => {
        opener.current = ["wishes-open", "wishes-card-title"];
        leave({ name: "wishes" });
      }}
      onZodiac={() => {
        opener.current = ["zodiac-open", "zodiac-card-title"];
        leave({ name: "zodiac" });
      }}
      said={<Spoken said={usage.said} />}
      attention={
        <AttentionLine
          read={usage.read}
          offline={!online}
          onOpen={() => {
            usageOpener.current = "usage-attention-link";
            leave({ name: "usage" });
          }}
        />
      }
      usageCard={
        <UsageCard
          read={usage.read}
          offline={!online}
          onBlocked={usage.say}
          onOpen={() => {
            usageOpener.current = "usage-entry-link";
            leave({ name: "usage" });
          }}
          onRetry={() => {
            setStatus(null);
            document.getElementById("usage-card-title")?.focus();
            usageRetry.current = true;
            usage.load(true);
          }}
        />
      }
      onHomeRetry={() => {
        // Try again leaves with the error, so focus goes to the card's title first, never to the page.
        document.getElementById("home-card-title")?.focus();
        usage.clear(); // the status region is shared: an older usage message is not read again with Home's
        setStatus(null);
        setHome({ state: "loading" });
        readHome(true);
      }}
      stale={stale}
      onRetry={() => {
        if (stale === "failed") return revalidate(); // the kept snapshot stays drawn; focus follows the result
        focusResult.current = true;
        setAsked(true);
        read();
      }}
    />
  );
}
