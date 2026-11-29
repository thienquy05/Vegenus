"use client";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import type { Cred } from "@/lib/guest";
import { NOTICE } from "@/lib/privacy";
import type { CopyKey, Lang } from "./copy";
import { useOnline } from "./views";
import e from "./entry.module.css";
import s from "./guest.module.css";

// T3.6b Member screens (.design/member-signup, approved 2026-11-28, Q170; guest UI §11): G25 sign in with its forgot
// step, G21 invite code, G22 create account, G23 check your email and the Account sheet, as one sheet in the page theme
// (mode "sheet") or, for sign in and forgot, as the standalone /signin page on the neutral entry shell (mode "page").
// Nothing typed is ever stored: the code, the address and the password live in this component only.
export type T = (key: CopyKey, vars?: Record<string, string | number>) => string;
export type Step = "account" | "signin" | "forgot" | "code" | "create" | "check";

// Where a finished sign-in or sign-out goes; one object so tests can watch it.
export const nav = { reload: () => location.reload(), go: (path: string) => location.assign(path) };
// "You’re signed in/out." on the next page (T3.6b review): a one-shot word in sessionStorage, nothing secret, read once.
const SAID = "vegenus_said";
export function leave(said: "in" | "out", path?: string) {
  try {
    sessionStorage.setItem(SAID, said);
  } catch {} // storage blocked: the next page just says nothing
  if (path) nav.go(path);
  else nav.reload();
}
export function takeSaid() {
  try {
    const said = sessionStorage.getItem(SAID);
    sessionStorage.removeItem(SAID);
    return said;
  } catch {
    return null;
  }
}

// Every Member call (BRIEF "Server contract"): same origin, the guest header, never cached. No answer is status 0.
export type Answer = { status: number; body: Record<string, unknown> | null };
export async function post(path: string, body: object): Promise<Answer> {
  try {
    const res = await fetch(path, {
      method: "POST",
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

// The display name in G8 and the Account sheet: the first 24 characters, then an ellipsis; "No name" when empty.
export const shortName = (name: string | null | undefined, t: T) => {
  const c = [...(name ?? "").trim()];
  return !c.length ? t("account.noName") : c.length > 24 ? `${c.slice(0, 24).join("")}…` : c.join("");
};
export const clock = (iso: string, lang: Lang, timeZone?: string) =>
  new Date(iso).toLocaleTimeString(lang === "vi" ? "vi-VN" : "en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
// The server's own checks (src/lib/join.ts), so a refusal is said on the field before anything is sent.
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const longEnough = (v: string) => [...v].length >= 10;

// A labelled input with its help and error linked; a password field gets Show password, a real button with a pressed state.
export function Field(props: {
  id: string; label: string; value: string; onChange: (v: string) => void; autoComplete: string; t: T;
  error?: CopyKey | null; help?: string; readOnly?: boolean; type?: string; password?: boolean; input?: InputHTMLAttributes<HTMLInputElement>;
}) {
  const { id, label, value, onChange, autoComplete, t, error, help, readOnly, type = "text", password, input } = props;
  const [shown, setShown] = useState(false);
  return (
    <div className={s.field}>
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={password ? (shown ? "text" : "password") : type}
        value={value}
        autoComplete={autoComplete}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={[help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
        onChange={(event) => onChange(event.target.value)}
        {...input}
      />
      {help && (
        <p id={`${id}-help`} className={s.small}>
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className={s.error}>
          {t(error)}
        </p>
      )}
      {password && (
        <button type="button" id={`${id}-show`} className={s.secondary} style={{ justifySelf: "start" }} aria-pressed={shown} aria-controls={id} onClick={() => setShown(!shown)}>
          {t("account.show")}
        </button>
      )}
    </div>
  );
}

// "Discard what you typed?" (guest UI §11.4) over a sheet or a standalone page. Keep editing returns focus where it was.
// page: on a standalone page Escape asks while something is typed (in a sheet, the sheet's own Escape asks).
export function useDiscard(t: T, page?: { dirty: boolean; clear: () => void }) {
  const [then, setThen] = useState<(() => void) | null>(null);
  const back = useRef<HTMLElement | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !then) back.current?.focus();
    asked.current = !!then;
  }, [then]);
  const ask = (next: () => void) => {
    back.current = document.activeElement as HTMLElement | null;
    setThen(() => next);
  };
  useEffect(() => {
    if (!page) return;
    const esc = (event: KeyboardEvent) => {
      // An open dialog (the notice, this question) answers its own Escape.
      if (event.key !== "Escape" || !page.dirty || (event.target as Element | null)?.closest?.("dialog")) return;
      event.preventDefault(); // else the same key press cancels the question as soon as it opens
      back.current = document.activeElement as HTMLElement | null;
      setThen(() => page.clear);
    };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  });
  const element = then && (
    <Discard
      t={t}
      onKeep={() => setThen(null)}
      onDiscard={() => {
        back.current = null;
        setThen(null);
        then();
      }}
    />
  );
  return { ask, element };
}
function Discard({ t, onKeep, onDiscard }: { t: T; onKeep: () => void; onDiscard: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    d?.querySelector<HTMLElement>("[data-keep]")?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      id="auth-discard"
      role="alertdialog"
      className={s.sheet}
      aria-labelledby="auth-discard-title"
      onCancel={(event) => {
        event.preventDefault();
        onKeep();
      }}
      onClose={onKeep}
    >
      <h2 id="auth-discard-title">{t("account.discardQuestion")}</h2>
      <div className={s.actions}>
        <button type="button" className={s.primary} data-keep onClick={onKeep}>
          {t("account.keepEditing")}
        </button>
        <button type="button" className={s.secondary} onClick={onDiscard}>
          {t("account.discard")}
        </button>
      </div>
    </dialog>
  );
}

// The neutral entry shell (T3.5, entry.module.css): heading beside the content on a laptop, the privacy link below.
// onPrivacy: a page holding a link's secret in memory only opens the notice in place, since leaving would lose it.
export function EntryShell({ lang, heading, children, busy, onPrivacy }: { lang: Lang; heading: ReactNode; children: ReactNode; busy?: boolean; onPrivacy?: () => void }) {
  return (
    <div className={e.entry}>
      <main className={e.main} lang={lang} aria-busy={busy || undefined}>
        <div>{heading}</div>
        <div>{children}</div>
      </main>
      <footer className={e.footer} lang={lang}>
        <a
          href="/privacy"
          onClick={(event) => {
            if (!onPrivacy) return;
            event.preventDefault();
            onPrivacy();
          }}
        >
          {NOTICE.title[lang === "vi" ? 1 : 0]}
        </a>
      </footer>
    </div>
  );
}

const TITLE: Record<Step, CopyKey> = {
  account: "account.title", signin: "account.signIn", forgot: "account.forgot",
  code: "join.codeTitle", create: "join.createTitle", check: "join.checkTitle",
};
const FIRST: Record<Step, string> = {
  account: "#auth-title", signin: "#auth-email", forgot: "#auth-forgot-email",
  code: "#auth-code", create: "#auth-reg-email", check: "#auth-title",
};
const EMPTY = { email: "", password: "", keep: false, forgot: "", code: "", regEmail: "", regName: "" };
type Fields = typeof EMPTY;
const COOL_MS = 60_000; // the server ignores a resend within 60 s; the screen says so in words only
const RESENDS = 3; // the server's cap; a local count, since the answer never says whether a resend was taken

export function Auth(props: { mode: "sheet" | "page"; first: Step; lang: Lang; t: T; name?: string | null; timezone?: string; cred?: Cred; onClose?: () => void }) {
  const { mode, first, lang, t, name, timezone, cred, onClose } = props;
  const online = useOnline();
  const [step, setStep] = useState(first);
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Fields, CopyKey>>>({});
  const [status, setStatus] = useState<CopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false); // too many tries or mail off: the form waits (guest UI §11.3)
  const [until, setUntil] = useState<string | null>(null); // G23: the original window, never extended by a resend
  const [expired, setExpired] = useState(false);
  const [codeOk, setCodeOk] = useState(false); // at the original time: may a different address still use the invite?
  const [cool, setCool] = useState(false);
  const [resends, setResends] = useState(0);
  const busyRef = useRef(false);
  const run = useRef(0); // a newer step or request makes an older answer stale
  const coolTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const focusTo = useRef<string | null>(FIRST[first]);
  const dialog = useRef<HTMLDialogElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null); // where the guest was in the sheet, for a reopen after a native close
  const dirty = ["signin", "forgot", "code", "create"].includes(step) && [f.email, f.password, f.forgot, f.code, f.regEmail, f.regName].some((v) => v.trim());
  const discard = useDiscard(t, mode === "page" ? { dirty, clear: () => setF(EMPTY) } : undefined);

  useLayoutEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal(); // before the focus below, which showModal's own focus would undo
    return () => clearTimeout(coolTimer.current);
  }, []);
  // A layout effect: a passive one may run for the previous render, before the element asked for exists.
  useLayoutEffect(() => {
    if (!focusTo.current) return;
    document.querySelector<HTMLElement>(focusTo.current)?.focus();
    focusTo.current = null;
  });
  useEffect(() => {
    if (!until) return;
    const id = setTimeout(() => setExpired(true), Math.max(0, Date.parse(until) - Date.now()));
    return () => clearTimeout(id);
  }, [until]);
  // At the original time the different-address path is offered only while the invite still works (G23, T3.6b review).
  // A check without a clear answer (offline, too many tries, a server error) runs again when the device is back online.
  const codeKnown = useRef(false);
  useEffect(() => {
    if (!expired || !online || codeKnown.current) return;
    const id = run.current;
    (async () => {
      const r = await post("/api/join/code", { code: f.code });
      if (id !== run.current) return;
      codeKnown.current = r.status === 200 || r.status === 400;
      setCodeOk(r.status === 200);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- at expiry and on reconnecting, with the code then typed
  }, [expired, online]);

  const set = (key: keyof Fields) => (value: string | boolean) => {
    if (busyRef.current) return;
    setF((old) => ({ ...old, [key]: value }));
    setErrors((old) => ({ ...old, [key]: undefined }));
  };
  const goStep = (next: Step, focus: string) => {
    run.current++;
    busyRef.current = false;
    setBusy(false);
    setBlocked(false);
    setStatus(null);
    setErrors({});
    focusTo.current = focus;
    setStep(next);
  };
  const refuse = (key: keyof Fields, error: CopyKey) => {
    setErrors({ [key]: error });
    focusTo.current = `#${{ email: "auth-email", password: "auth-password", forgot: "auth-forgot-email", code: "auth-code", regEmail: "auth-reg-email", regName: "auth-reg-name", keep: "auth-keep" }[key]}`;
  };
  const call = async (path: string, body: object) => {
    const id = ++run.current;
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    const r = await post(path, body);
    if (id !== run.current) return null;
    busyRef.current = false;
    setBusy(false);
    return r;
  };
  const waits = () => busyRef.current || blocked || !online;
  const fail = (r: Answer, mailOff: CopyKey) => {
    const key = r.status === 429 ? "account.rate" : r.status === 503 && r.body?.error === "email_unavailable" ? mailOff : "account.error";
    setStatus(key);
    setBlocked(key !== "account.error");
  };
  const restart = (next: "code" | "create", focus: string) => {
    setUntil(null);
    setExpired(false);
    setCodeOk(false);
    codeKnown.current = false;
    setResends(0);
    setCool(false);
    clearTimeout(coolTimer.current);
    if (next === "create") setF((old) => ({ ...old, regEmail: "" }));
    goStep(next, focus);
  };
  const codeRefused = () => {
    restart("code", "#auth-code");
    setErrors({ code: "join.codeInvalid" });
  };
  const startCool = () => {
    setCool(true);
    clearTimeout(coolTimer.current);
    coolTimer.current = setTimeout(() => setCool(false), COOL_MS);
  };

  const signIn = async () => {
    if (!validEmail(f.email)) return refuse("email", "account.emailInvalid");
    if (!f.password) return refuse("password", "account.passwordRequired");
    // A visit run from memory (cookies blocked, E30) could not keep the sign-in cookie: send nothing, so no session or
    // session_keep row is made that nothing could use.
    if (typeof cred === "string") return setStatus("account.cookiesNeeded");
    const r = await call("/api/account/login", { email: f.email.trim(), password: f.password, keep: f.keep });
    if (!r) return;
    // Standalone, or from a Published page: the Member's own page; in a token or Member visit, read access again.
    if (r.status === 200) return leave("in", mode === "page" || typeof cred === "object" ? "/g/home" : undefined);
    if (r.status === 400) return setStatus("account.wrong");
    fail(r, "account.error");
  };
  const forgot = async () => {
    if (!validEmail(f.forgot)) return refuse("forgot", "account.emailInvalid");
    const r = await call("/api/account/reset", { email: f.forgot.trim(), lang });
    if (!r) return;
    if (r.status === 200) return setStatus("account.forgotSent");
    if (r.status === 400) return refuse("forgot", "account.emailInvalid");
    fail(r, "account.resetMailOff");
  };
  const code = async () => {
    if (!f.code.trim()) return refuse("code", "join.codeInvalid");
    const r = await call("/api/join/code", { code: f.code });
    if (!r) return;
    if (r.status === 400) return codeRefused();
    if (r.status !== 200) return fail(r, "join.mailOff");
    goStep("create", "#auth-reg-email");
    // A valid code still checks while mail is off; the next step then waits (Q37).
    if (r.body?.email_ready !== true) {
      setStatus("join.mailOff");
      setBlocked(true);
    }
  };
  // G22 Continue and G23 Send again: the same request; a repeat inside the window is a resend.
  const register = async () => {
    if (step === "create" && !validEmail(f.regEmail)) return refuse("regEmail", "account.emailInvalid");
    const resend = step === "check";
    const r = await call("/api/join/register", { code: f.code, email: f.regEmail.trim(), display_name: f.regName.trim() || null, lang });
    if (!r) return;
    if (r.status === 200 && typeof r.body?.expires_at === "string") {
      if (resend) setResends((n) => n + 1);
      else {
        goStep("check", "#auth-title");
        setUntil(r.body.expires_at);
      }
      return startCool();
    }
    if (r.status === 400 && r.body?.error === "code_invalid") return codeRefused();
    if (r.status === 400 && r.body?.field === "email" && !resend) return refuse("regEmail", "account.emailInvalid");
    if (r.status === 400 && r.body?.field === "display_name" && !resend) return refuse("regName", "wish.nameLong");
    fail(r, "join.mailOff");
  };
  const signOut = async () => {
    if (busyRef.current || !online) return;
    const r = await call("/api/account/logout", {});
    if (r?.status === 200) leave("out");
    else if (r) setStatus("account.error");
  };
  const submit = (event: FormEvent, action: () => Promise<unknown>) => {
    event.preventDefault();
    if (!waits()) void action();
  };
  const close = () => (dirty ? discard.ask(() => onClose?.()) : onClose?.());

  const hold = busy || blocked || !online || undefined;
  const send = (key: CopyKey) => (
    <button type="submit" className={s.primary} aria-disabled={hold}>
      {t(busy ? "account.sending" : key)}
    </button>
  );
  const email = (id: string, key: "email" | "forgot" | "regEmail") => (
    <Field id={id} type="email" label={t("account.email")} autoComplete="email" value={f[key]} onChange={set(key)} error={errors[key]} readOnly={busy} t={t} input={{ autoCapitalize: "off", spellCheck: false }} />
  );
  const time = until ? clock(until, lang, timezone) : "";
  const limited = resends >= RESENDS;

  const body =
    step === "account" ? (
      <>
        <p id="auth-name">{shortName(name, t)}</p>
        <button type="button" className={s.primary} aria-disabled={busy || !online || undefined} onClick={signOut}>
          {t(busy ? "account.sending" : "account.signOut")}
        </button>
      </>
    ) : step === "signin" ? (
      <form className={s.wishForm} noValidate onSubmit={(event) => submit(event, signIn)}>
        {email("auth-email", "email")}
        <Field id="auth-password" password label={t("account.password")} autoComplete="current-password" value={f.password} onChange={set("password")} error={errors.password} readOnly={busy} t={t} />
        <div>
          <label className={s.consent}>
            <input type="checkbox" id="auth-keep" checked={f.keep} aria-describedby="auth-keep-help" onChange={(event) => set("keep")(event.target.checked)} />
            <span>{t("account.keep")}</span>
          </label>
          <p id="auth-keep-help" className={s.small}>
            {t("account.keepHelp")}
          </p>
        </div>
        {send("account.signIn")}
        <button type="button" id="auth-forgot" className={s.secondary} onClick={() => goStep("forgot", "#auth-forgot-email")}>
          {t("account.forgot")}
        </button>
        {/* G21 lives on the page (one page per account); the standalone page leads there. */}
        {mode === "sheet" ? (
          <button type="button" id="auth-invite" className={s.secondary} onClick={() => goStep("code", "#auth-code")}>
            {t("account.invite")}
          </button>
        ) : (
          <a href="/g/home">{t("account.invite")}</a>
        )}
      </form>
    ) : step === "forgot" ? (
      <form className={s.wishForm} noValidate onSubmit={(event) => submit(event, forgot)}>
        {email("auth-forgot-email", "forgot")}
        {send("account.sendLink")}
        <button type="button" className={s.secondary} onClick={() => goStep("signin", "#auth-forgot")}>
          {t("account.back")}
        </button>
      </form>
    ) : step === "code" ? (
      <form className={s.wishForm} noValidate onSubmit={(event) => submit(event, code)}>
        <Field id="auth-code" label={t("join.code")} help={t("join.codeHelp")} autoComplete="off" value={f.code} onChange={set("code")} error={errors.code} readOnly={busy} t={t} input={{ autoCapitalize: "characters", spellCheck: false }} />
        {send("join.next")}
        <button type="button" className={s.secondary} onClick={() => goStep("signin", "#auth-invite")}>
          {t("account.back")}
        </button>
      </form>
    ) : step === "create" ? (
      <form className={s.wishForm} noValidate onSubmit={(event) => submit(event, register)}>
        {email("auth-reg-email", "regEmail")}
        <Field id="auth-reg-name" label={t("join.name")} autoComplete="nickname" value={f.regName} onChange={set("regName")} error={errors.regName} readOnly={busy} t={t} />
        {send("join.next")}
        <button type="button" className={s.secondary} onClick={() => goStep("code", "#auth-code")}>
          {t("account.back")}
        </button>
      </form>
    ) : (
      // G23: the same screen for a new and an existing address; the answer says nothing about delivery.
      <>
        <p id="auth-sent">{t("join.sent", { email: f.regEmail.trim(), time })}</p>
        {!expired ? (
          <>
            <p id="auth-change">{t("join.changeAfter", { time })}</p>
            {(cool || limited) && (
              <p id="auth-hint" className={s.small}>
                {t(limited ? "join.resendLimit" : "join.cooldown")}
              </p>
            )}
            <button type="button" className={s.primary} aria-disabled={hold || cool || limited || undefined} onClick={() => !(waits() || cool || limited) && void register()}>
              {t(busy ? "account.sending" : "join.sendAgain")}
            </button>
          </>
        ) : (
          <div className={s.actions}>
            <button type="button" className={s.primary} onClick={() => restart("code", "#auth-code")}>
              {t("join.restart")}
            </button>
            {codeOk && (
              <button type="button" className={s.secondary} onClick={() => restart("create", "#auth-reg-email")}>
                {t("join.useDifferentEmail")}
              </button>
            )}
          </div>
        )}
      </>
    );
  const said = (
    <p id="auth-status" role="status" className={s.note16}>
      {!online ? t("account.offline") : status ? t(status) : ""}
    </p>
  );

  if (mode === "page")
    return (
      <>
        <EntryShell
          lang={lang}
          heading={
            <h1 id="auth-title" tabIndex={-1}>
              {t(TITLE[step])}
            </h1>
          }
        >
          {said}
          {body}
        </EntryShell>
        {discard.element}
      </>
    );
  return (
    <>
      <dialog
        ref={dialog}
        id="auth-sheet"
        className={s.sheet}
        aria-labelledby="auth-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        // The browser may close it without asking (a back gesture, a repeated Esc): with a draft, open it again and ask.
        onFocus={(event) => (lastFocus.current = event.target as HTMLElement)}
        onClose={() => {
          if (!dirty) return onClose?.();
          const back = lastFocus.current; // showModal's own focus would overwrite it
          dialog.current?.showModal();
          back?.focus(); // so Keep editing returns there
          close();
        }}
      >
        <div className={s.sheetHead}>
          <h2 id="auth-title" tabIndex={-1}>
            {t(TITLE[step])}
          </h2>
          <button type="button" className={s.secondary} onClick={close}>
            {t("account.close")}
          </button>
        </div>
        {said}
        {body}
      </dialog>
      {discard.element}
    </>
  );
}
