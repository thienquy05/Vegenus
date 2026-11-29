"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { PRIVACY } from "@/lib/privacy";
import { Auth, clock, EntryShell, Field, longEnough, nav, post, useDiscard, type Answer } from "./account";
import { chooseLang, say, type CopyKey, type Lang } from "./copy";
import { readPrefs, THEMES } from "./guest-app";
import { NoticeSheet, useOnline } from "./views";
import s from "./guest.module.css";
import "../../../themes/a_dreamy/tokens.css";
import "../../../themes/b_cosmic/tokens.css";
import "../../../themes/c_cozy/tokens.css";
import "../../../themes/d_elegant/tokens.css";

// T3.6b standalone routes on the neutral entry shell (.design/member-signup Standalone boards, approved 2026-11-28,
// Q170): /signin, /join/verify (G24, opened from the email) and /signin/reset. A link's secret is read from the
// fragment, which browsers never send, kept in memory only, and the fragment leaves the address bar at once; a bare
// link changes nothing (E48): only the button posts.
const noop = () => () => {};
const useBrowser = () => useSyncExternalStore(noop, () => true, () => false);
// No page is known yet: the language saved in G8 on this device, else the phone's, else English (as GuestEntry).
const entryLang = () => chooseLang(readPrefs().lang, navigator.languages, ["en", "vi"], "en");
const sayIn = (lang: Lang) => (key: CopyKey, vars?: Record<string, string | number>) => say(key, lang, vars);
// The secret once, also when development runs the effect twice; then the fragment goes.
const takeFragment = (kept: { current: string }) => {
  kept.current ||= location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  return kept.current;
};
// Done or gone replaces the form, so focus does not fall to the page body: done focuses its own line (the heading is
// unchanged), gone the heading (tabIndex -1).
const useHeadingFocus = (phase: string) =>
  useEffect(() => {
    if (phase === "done" || phase === "gone") document.querySelector<HTMLElement>(phase === "done" ? "main [data-done]" : "main h1")?.focus();
  }, [phase]);
const done = (text: string) => (
  <p role="status" tabIndex={-1} data-done>
    <span aria-hidden="true">✓</span> {text}
  </p>
);

export function SignInPage() {
  const browser = useBrowser();
  if (!browser) return <EntryShell lang="en" heading={null} busy>{null}</EntryShell>;
  const lang = entryLang();
  return <Auth mode="page" first={new URLSearchParams(location.search).get("mode") === "forgot" ? "forgot" : "signin"} lang={lang} t={sayIn(lang)} />;
}

type Opened = { display_name: string | null; expires_at: string; theme: string | null; lang: Lang; consent_version: number; consent_recorded: boolean };
type Phase = "loading" | "offline" | "error" | "gone" | "form" | "done";

export function VerifyPage() {
  const browser = useBrowser();
  const online = useOnline();
  const secret = useRef("");
  const again = useRef(false); // back from the stale-tab Reload: say "tick again" once the notice matches
  const run = useRef(0);
  const busyRef = useRef(false);
  const focusTo = useRef<string | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [open, setOpen] = useState<Opened | null>(null);
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [updates, setUpdates] = useState(false);
  const [errors, setErrors] = useState<{ password?: CopyKey; consent?: CopyKey }>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<string | null>(null); // the notice link that opened P1
  const lang: Lang = open?.lang ?? (browser ? entryLang() : "en");
  const t = sayIn(lang);
  // This tab's bundled notice is older than the server's: hold Confirm until a reload brings the current one.
  const stale = !!open && !open.consent_recorded && open.consent_version !== PRIVACY.version;
  const clear = () => {
    setPassword("");
    setConsent(false);
    setUpdates(false);
  };
  const discard = useDiscard(t, { dirty: phase === "form" && !!password, clear });
  useHeadingFocus(phase);

  const read = async () => {
    const id = ++run.current;
    const r = await post("/api/join/verify/open", { secret: secret.current });
    return id === run.current ? r : null;
  };
  const show = (r: Answer) => {
    if (r.status === 200 && r.body) {
      setOpen(r.body as Opened);
      setPhase("form");
      if (again.current && (r.body as Opened).consent_version === PRIVACY.version) setErrors({ consent: "join.consentAgain" });
      again.current = false;
    } else setPhase(r.status === 410 ? "gone" : r.status === 0 && !navigator.onLine ? "offline" : "error");
  };
  const load = async () => {
    setPhase("loading");
    const r = await read();
    if (r) show(r);
  };
  useEffect(() => {
    again.current ||= history.state?.consentAgain === true;
    (async () => {
      if (!takeFragment(secret)) return setPhase("gone");
      await load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, []);
  // A layout effect: a passive one may run for the previous render, before the element asked for exists.
  useLayoutEffect(() => {
    if (!focusTo.current) return;
    document.querySelector<HTMLElement>(focusTo.current)?.focus();
    focusTo.current = null;
  });
  // Theme order (Q128): the guest's saved theme, else the page's, else neutral; an unusable link stays neutral.
  useEffect(() => {
    const html = document.documentElement;
    const themed = open && (phase === "form" || phase === "done") ? (readPrefs().theme ?? (open.theme && THEMES.includes(open.theme) ? open.theme : null)) : null;
    if (themed) html.dataset.theme = themed;
    else delete html.dataset.theme;
  }, [open, phase]);

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (!open || busyRef.current || !online || stale) return;
    const recorded = open.consent_recorded;
    const found = { password: longEnough(password) ? undefined : ("join.weak" as const), consent: recorded || consent ? undefined : ("join.consentRequired" as const) };
    setErrors(found);
    if (found.password || found.consent) return (focusTo.current = found.password ? "#join-password" : "#join-consent");
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    const r = await post("/api/join/verify", { secret: secret.current, password, account_consent: !recorded && consent, updates: !recorded && updates, consent_version: PRIVACY.version });
    busyRef.current = false;
    setBusy(false);
    if (r.status === 200) return setPhase("done");
    if (r.status === 410) return setPhase("gone");
    if (r.status === 400 && r.body?.error === "weak_password") {
      focusTo.current = "#join-password";
      return setErrors({ password: "join.weak" });
    }
    if (r.status === 400 && r.body?.error === "needs_consent") {
      // Nothing was stored: read the registration again for the current notice; the password stays, both boxes clear.
      const fresh = await read();
      if (!fresh) return;
      if (fresh.status === 410) return setPhase("gone");
      if (fresh.status !== 200 || !fresh.body) return setStatus(t("account.error"));
      const next = fresh.body as Opened;
      setOpen(next);
      setConsent(false);
      setUpdates(false);
      if (next.consent_recorded) return (focusTo.current = "#join-password");
      if (next.consent_version !== PRIVACY.version) return (focusTo.current = "#join-reload");
      focusTo.current = "#join-consent";
      return setErrors({ consent: "join.consentAgain" });
    }
    // The same link works until its original time (device time; the answer has no zone): said after anything that may
    // be a lost answer, and after an earlier account still being removed.
    const until = t("join.retryUntil", { time: clock(open.expires_at, lang) });
    if (r.status === 409 && r.body?.error === "in_progress") return setStatus(t("join.pending"));
    setStatus(`${t(r.status === 409 && r.body?.error === "try_later" ? "join.tryLater" : "account.error")} ${until}`);
  };
  // The reloaded page reads the link again from the fragment and clears it again.
  const reload = () => {
    if (!navigator.onLine) return; // the reload would fail with the secret in the address
    history.replaceState({ consentAgain: true }, "", `#${secret.current}`);
    nav.reload();
  };
  const notice = (id: string) => (
    <a
      id={id}
      href="/privacy"
      onClick={(event) => {
        event.preventDefault();
        setReading(`#${id}`);
      }}
    >
      {t("join.privacy")}
    </a>
  );

  const heading = (
    <>
      <h1 tabIndex={-1}>{t("join.confirm")}</h1>
      {phase === "form" && open?.display_name && <p id="join-name">{open.display_name}</p>}
    </>
  );
  const content =
    phase === "loading" ? (
      <p role="status">{browser ? t("account.loading") : ""}</p>
    ) : phase === "offline" || phase === "error" ? (
      <>
        <p role="alert">{t(phase === "offline" ? "account.offline" : "account.error")}</p>
        <button type="button" className={s.primary} onClick={() => void load()}>
          {t("account.retry")}
        </button>
      </>
    ) : phase === "gone" ? (
      <>
        <p role="alert">{t("join.gone")}</p>
        <a href="/g/home">{t("join.restart")}</a>
      </>
    ) : phase === "done" ? (
      <>
        {done(t("join.welcome"))}
        <a href="/g/home">{t("join.continue")}</a>
      </>
    ) : (
      <form className={s.wishForm} noValidate onSubmit={confirm}>
        <Field id="join-password" password label={t("account.password")} help={t("join.minimum")} autoComplete="new-password" value={password} onChange={(v) => {
          if (busyRef.current) return;
          setPassword(v);
          setErrors((old) => ({ ...old, password: undefined }));
        }} error={errors.password} readOnly={busy} t={t} />
        {open?.consent_recorded ? (
          <p id="join-recorded">{t("join.recovering")}</p>
        ) : (
          <>
            <div className={s.field}>
              <label className={s.consent}>
                <input type="checkbox" id="join-consent" checked={consent} aria-invalid={errors.consent ? true : undefined} aria-describedby="join-consent-error" onChange={(event) => {
                  if (busyRef.current) return;
                  setConsent(event.target.checked);
                  setErrors((old) => ({ ...old, consent: undefined }));
                }} />
                <span>{t("join.consent")}</span>
              </label>
              {/* Its own target beside the box, so reading the notice never ticks it. */}
              {notice("join-consent-notice")}
              {errors.consent && (
                <p id="join-consent-error" className={s.error}>
                  {t(errors.consent)}
                </p>
              )}
            </div>
            <div className={s.field}>
              <label className={s.consent}>
                <input type="checkbox" id="join-updates" checked={updates} aria-describedby="join-updates-help" onChange={(event) => !busyRef.current && setUpdates(event.target.checked)} />
                <span>{t("join.updates")}</span>
              </label>
              <p id="join-updates-help" className={s.small}>
                {t("join.updatesHelp")} {notice("join-updates-notice")}
              </p>
            </div>
          </>
        )}
        {stale && (
          <>
            <p id="join-reload-status" className={s.error}>
              {t("join.reloadNotice")} {t("join.reloadDraft")}
            </p>
            <button type="button" id="join-reload" className={s.secondary} aria-describedby="join-reload-status" aria-disabled={!online || undefined} onClick={reload}>
              {t("account.reload")}
            </button>
          </>
        )}
        <p id="join-status" role="status">
          {!online ? t("account.offline") : (status ?? "")}
        </p>
        <button type="submit" className={s.primary} aria-disabled={busy || !online || stale || undefined}>
          {t(busy ? "account.sending" : "join.confirmAction")}
        </button>
      </form>
    );
  return (
    <>
      <EntryShell lang={lang} heading={heading} busy={phase === "loading"} onPrivacy={() => setReading("footer a")}>
        {content}
      </EntryShell>
      {reading && (
        <NoticeSheet
          lang={lang}
          t={t}
          onClose={() => {
            focusTo.current = reading;
            setReading(null);
          }}
        />
      )}
      {discard.element}
    </>
  );
}

export function ResetPage() {
  const browser = useBrowser();
  const online = useOnline();
  const token = useRef("");
  const busyRef = useRef(false);
  const focusTo = useRef<string | null>(null);
  const [phase, setPhase] = useState<"form" | "gone" | "done">("form");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<CopyKey | null>(null);
  const [status, setStatus] = useState<CopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const lang: Lang = browser ? entryLang() : "en";
  const t = sayIn(lang);
  const discard = useDiscard(t, { dirty: phase === "form" && !!password, clear: () => setPassword("") });
  const [reading, setReading] = useState(false);
  useHeadingFocus(phase);
  useEffect(() => {
    (async () => {
      if (!takeFragment(token)) setPhase("gone");
    })();
  }, []);
  // A layout effect: a passive one may run for the previous render, before the element asked for exists.
  useLayoutEffect(() => {
    if (!focusTo.current) return;
    document.querySelector<HTMLElement>(focusTo.current)?.focus();
    focusTo.current = null;
  });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !online) return;
    if (!longEnough(password)) {
      focusTo.current = "#reset-password";
      return setError("join.weak");
    }
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    const r = await post("/api/account/reset/confirm", { token: token.current, password });
    busyRef.current = false;
    setBusy(false);
    if (r.status === 200) return setPhase("done");
    if (r.status === 410) return setPhase("gone");
    if (r.status === 400 && r.body?.error === "weak_password") {
      focusTo.current = "#reset-password";
      return setError("join.weak");
    }
    setStatus("account.error");
  };
  return (
    <>
      <EntryShell lang={lang} heading={<h1 tabIndex={-1}>{t("account.reset")}</h1>} onPrivacy={() => setReading(true)}>
        {phase === "gone" ? (
          <>
            <p role="alert">{t("account.resetGone")}</p>
            <a href="/signin?mode=forgot">{t("account.newLink")}</a>
          </>
        ) : phase === "done" ? (
          <>
            {done(t("account.resetDone"))}
            <a href="/g/home">{t("join.continue")}</a>
          </>
        ) : (
          <form className={s.wishForm} noValidate onSubmit={save}>
            <Field id="reset-password" password label={t("account.newPassword")} help={t("join.minimum")} autoComplete="new-password" value={password} onChange={(v) => {
              if (busyRef.current) return;
              setPassword(v);
              setError(null);
            }} error={error} readOnly={busy} t={t} />
            <p id="reset-status" role="status">
              {!online ? t("account.offline") : status ? t(status) : ""}
            </p>
            <button type="submit" className={s.primary} aria-disabled={busy || !online || undefined}>
              {t(busy ? "account.sending" : "account.savePassword")}
            </button>
          </form>
        )}
      </EntryShell>
      {reading && (
        <NoticeSheet
          lang={lang}
          t={t}
          onClose={() => {
            focusTo.current = "footer a";
            setReading(false);
          }}
        />
      )}
      {discard.element}
    </>
  );
}
