"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GuestSummary } from "@/lib/guest";
import { NOTICE } from "@/lib/privacy";
import { takeSaid } from "./account";
import { inAppBrowser, phoneOf } from "./browser";
import { chooseLang, say, type CopyKey } from "./copy";
import { GuestApp, readPrefs } from "./guest-app";
import s from "./entry.module.css";
import { requestSignal } from "@/lib/ui";

// No page is known yet (screens §"standalone route"): the language saved in G8 on this device, else the phone's,
// else English. Called only after the first render, in the browser.
const entryLang = () => chooseLang(readPrefs().lang, navigator.languages, ["en", "vi"], "en");

// token: only for a visit run from memory (cookies blocked), which sends it with every read.
type View = { summary: GuestSummary; remembered: boolean; token?: string };
type State = "loading" | "tap" | "retry" | View;
const dropFragment = () => history.replaceState(null, "", "/g");

// One exchange (design 1 §4 steps 3-6). `stale` turns true once a newer fragment or retry has started;
// from then on this run changes nothing.
async function exchangeOnce(token: string, stale: () => boolean, show: (state: State) => void) {
  const res = await fetch("/api/guest/session", {
    method: "POST",
    signal: requestSignal(),
    headers: { "content-type": "application/json", "x-vegenus-guest": "1" },
    body: JSON.stringify({ token }),
  }).catch(() => null);
  if (stale()) return;
  if (res?.status === 404) {
    dropFragment();
    return show("tap");
  }
  const summary: GuestSummary | null = res?.ok ? await res.json().catch(() => null) : null;
  if (stale()) return;
  if (!summary) {
    dropFragment();
    return show("retry");
  }
  // Did the cookie come back? Only a redirect from the guest home says no; any other probe failure
  // leaves the cookie in place, so the fragment still goes.
  const home = await fetch("/g/home", { redirect: "manual", signal: requestSignal() }).catch(() => null);
  if (stale()) return;
  if (home?.type === "opaqueredirect") {
    // Cookies blocked: the fragment is the only way back after a reload, also after a retry (Codex, round 2).
    history.replaceState(null, "", `/g#${token}`);
    return show({ summary, remembered: false, token });
  }
  dropFragment();
  if (home?.ok) return location.replace("/g/home");
  show({ summary, remembered: true });
}

// Design 1 §4. The token is read from the fragment, sent only in the POST body, and the fragment is
// removed from the address bar, except when cookies are blocked (E30): then the visit runs from memory
// and the fragment stays, so a reload or "Open in browser" still works.
// A network or server failure is not a wrong token (Codex, T1.5a review): the fragment goes, the token
// stays in memory, and the guest can try again without a new tap.
// No access shows G-E1, or G-E2 in a recognized in-app browser, whatever the cause (no fragment, or a wrong, rotated or
// private token: the screen depends on the browser, never on the token; Q167, .design/entry-dropped).
export function GuestEntry() {
  const [state, setState] = useState<State>("loading");
  const token = useRef("");
  // Each exchange gets a number, and exchanges run one at a time (Codex, rounds 3-4): the server sets the
  // cookie in its answer, so an older answer arriving late would overwrite a newer cookie. A newer token
  // waits for the one in flight; an outdated one never posts.
  // ponytail: per tab. Two tabs exchanging tokens of two different pages at once can end with either cookie
  // (one vegenus_g per browser, Codex round 5). One page per site today; a per-page cookie when tenancy
  // (Q84) arrives.
  const run = useRef(0);
  const refocus = useRef(false); // Try again was pressed: its failure gives focus back to the button
  const retryButton = useRef<HTMLButtonElement>(null);
  const queue = useRef(Promise.resolve());

  const exchange = useCallback(() => {
    const id = ++run.current;
    const stale = () => id !== run.current;
    const turn = queue.current.then(() => (stale() ? undefined : exchangeOnce(token.current, stale, setState)));
    queue.current = turn.catch(() => {});
  }, []);

  // On load and whenever only the fragment changes, e.g. a re-tap in the same tab (Codex, round 3).
  // replaceState never fires hashchange, so our own fragment edits do not restart this.
  useEffect(() => {
    const start = () => {
      token.current = location.hash.slice(1);
      if (!token.current) {
        run.current++;
        return setState("tap");
      }
      setState("loading");
      exchange();
    };
    (async () => start())();
    addEventListener("hashchange", start);
    return () => removeEventListener("hashchange", start);
  }, [exchange]);

  // A Member with no token who signs out lands on G-E1 or G-E2 (T3.6b): "You’re signed out." is said here, in a region
  // mounted empty first and then filled, so it is announced; any other line, or one reaching the retry screen, is dropped
  // so a later page does not say it.
  const [saying, setSaying] = useState<CopyKey | null>(null);
  const [said, setSaid] = useState<CopyKey | null>(null);
  useEffect(() => {
    if (state !== "tap" && state !== "retry") return;
    const word = takeSaid();
    (async () => {
      if (word === "out" && state === "tap") setSaying("account.signedOut");
    })();
  }, [state]);
  useEffect(() => {
    if (!saying) return;
    (async () => setSaid(saying))();
  }, [saying]);

  // Focus left with the button while it read; it comes back (and into view) unless the guest put it elsewhere.
  useEffect(() => {
    if (state === "loading") return;
    const asked = refocus.current; // only the press that led to this result counts
    refocus.current = false;
    if (state === "retry" && asked && (!document.activeElement || document.activeElement === document.body)) retryButton.current?.focus();
  }, [state]);

  if (typeof state === "string") {
    // The entry shell (neutral, no page known). Loading is empty but keeps the alert region mounted, so the retry
    // screen's failure text lands in a region that already exists and is announced (keys keep it the same node).
    const lang = state === "loading" ? "en" : entryLang();
    const t = (key: CopyKey) => say(key, lang);
    const ua = state === "tap" ? navigator.userAgent : "";
    const inApp = inAppBrowser(ua);
    const scan = ({ iphone: "entry.scanIPhone", android: "entry.scanAndroid", unknown: "entry.scanPhone" } as const)[phoneOf(ua)];
    return (
      <div className={s.entry}>
        <main className={s.main} lang={lang} aria-busy={state === "loading" || undefined}>
          <div>
            {state === "tap" && <h1 key="h">{t(inApp ? "entry.inAppHeading" : "entry.tapHeading")}</h1>}
            {state === "retry" && <h1 key="h">{t("entry.retryHeading")}</h1>}
            {state === "tap" && saying && (
              <p key="said" id="guest-said" role="status">
                {said ? t(said) : ""}
              </p>
            )}
            {state === "tap" ? (
              <p key="text">{t(inApp ? "entry.inApp" : "entry.tap")}</p>
            ) : (
              <p key="alert" role="alert">
                {state === "retry" ? t("entry.failed") : ""}
              </p>
            )}
            {state === "retry" && (
              <button
                key="b"
                id="retry"
                ref={retryButton}
                type="button"
                onClick={() => {
                  refocus.current = true;
                  setState("loading");
                  exchange();
                }}
              >
                {t("state.retry")}
              </button>
            )}
          </div>
          {state === "tap" && inApp && (
            <ol>
              <li>{t(scan)}</li>
              <li>{t("entry.tapAgain")}</li>
            </ol>
          )}
        </main>
        {state !== "loading" && (
          <footer className={s.footer} lang={lang}>
            <a href="/privacy">{NOTICE.title[lang === "vi" ? 1 : 0]}</a>
          </footer>
        )}
      </div>
    );
  }
  // Cookies blocked: the visit runs from memory and every read carries the token (E30).
  return (
    <GuestApp summary={state.summary} section="home" cred={state.token} memoryOnly={!state.remembered} />
  );
}
