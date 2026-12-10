"use client";
import { useOwnerLanguage } from "./language";
import { useEffect, useRef, useState } from "react";
import { usageDate } from "@/lib/usage";
import { COPY, type CopyKey } from "./copy";
import { L, T, post, type Vars } from "./parts";
import s from "./owner.module.css";

// O14 Email (T3.10; `.design/email/` boards and email.js, CHECKS "Carried to build"): the reminder lead time and the
// wish digest saved together against one version, the not-set-up notice (Q37: saving still works), Send test with its
// result in one mounted polite region, today's slots against the cap and the newest 20 sends. A dirty draft keeps the
// version it was edited against: any read showing a newer one is a conflict, and only Reload adopts it. Named
// email-view because src/lib/email.test.ts keeps every "/email" import to the server modules.
type Send = { template: "reminder" | "wish_digest" | "test"; status: "queued" | "sent" | "failed" | "suppressed"; attempts: number; created_at: string; sent_at: string | null };
// subscribers (T3.7): Notify subscribers about new memories, saved with the rest; active confirmed subscribers against
// the cap, and when the last updates digest went (null: never).
type Subs = { notify: boolean; active: number; cap: number; last_digest_at: string | null };
type Snap = { ready: boolean; address: string | null; reminder_lead_days: number; digest_enabled: boolean; version: number; sent_today: number; daily_cap: number; sends: Send[]; subscribers: Subs };
type Draft = { lead: string; digest: boolean; notify: boolean };
type Screen = "loading" | "ready" | "error" | "401" | "403" | "setup";
type Save = "" | "saving" | "saved" | "conflict" | "reloadFailed" | "unconfirmed" | "invalid";
type Result = "" | "busy" | "sent" | "failed" | "suppressed" | "not_ready" | "cap_reached" | "rate_limited" | "unconfirmed";
type St = {
  screen: Screen; email: Snap | null; base: Snap | null; draft: Draft | null; save: Save; leadError: boolean;
  result: Result; wait: [CopyKey, Vars?] | null; dialog: boolean; note: CopyKey | null; // note: the last save's outcome, for the leave dialog
};

const START: St = { screen: "loading", email: null, base: null, draft: null, save: "", leadError: false, result: "", wait: null, dialog: false, note: null };
const TEMPLATES = ["reminder", "wish_digest", "test"];
const STATUSES = ["queued", "sent", "failed", "suppressed"];
const RESULTS = ["sent", "failed", "suppressed", "not_ready", "cap_reached"]; // the test route retries once itself: never queued
const HOLDS: Result[] = ["busy", "cap_reached", "suppressed", "rate_limited"]; // results that keep Send test waiting
const RECOVERY = { "401": "email-signin", "403": "email-logout", setup: "email-setup" } as const;
const SAVE_NOTE: Record<Save, CopyKey | null> = {
  "": null, saving: "save.busy", saved: "visibility.saved", conflict: "visibility.conflict", reloadFailed: "common.readError", unconfirmed: "email.saveUnconfirmed", invalid: "save.invalid",
};

const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const isSnap = (x: unknown): x is Snap => {
  const e = x as Snap | null;
  return !!e && typeof e.ready === "boolean" && (typeof e.address === "string" || e.address === null) && Number.isInteger(e.reminder_lead_days)
    && typeof e.digest_enabled === "boolean" && num(e.version) && num(e.sent_today) && num(e.daily_cap) && Array.isArray(e.sends)
    && typeof e.subscribers?.notify === "boolean" && num(e.subscribers.active) && num(e.subscribers.cap)
    && (typeof e.subscribers.last_digest_at === "string" || e.subscribers.last_digest_at === null);
};
const known = (r: Send) => !!r && TEMPLATES.includes(r.template) && STATUSES.includes(r.status) && typeof r.created_at === "string";
const toDraft = (e: Snap): Draft => ({ lead: String(e.reminder_lead_days), digest: e.digest_enabled, notify: e.subscribers.notify });
const dirty = (st: St) => !!st.base && !!st.draft
  && (Number(st.draft.lead) !== st.base.reminder_lead_days || st.draft.digest !== st.base.digest_enabled || st.draft.notify !== st.base.subscribers.notify);
const validLead = (v: string) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 30;
const blockedBy = (status: number, body: { error?: string } | null): keyof typeof RECOVERY | null =>
  status === 401 ? "401" : status === 403 ? "403" : status === 409 && body?.error === "setup_not_finished" ? "setup" : null;
// The 429's delay in seconds, rounded up to minutes or hours; without a usable delay, "later".
const retryCopy = (seconds: unknown): [CopyKey, Vars?] =>
  !num(seconds) || (seconds as number) <= 0 ? ["email.test_rate_unknown"]
    : (seconds as number) >= 3600 ? ["email.test_rate_hours", { wait: Math.ceil((seconds as number) / 3600) }]
      : ["email.test_rate_limited", { wait: Math.ceil((seconds as number) / 60) }];
const savedLine = (e: Snap) =>
  ([0, 1] as const).map((i) => `${(e.reminder_lead_days === 1 ? COPY["email.savedLeadOne"][i] : COPY["email.savedLead"][i].replace("{days}", String(e.reminder_lead_days)))} · ${COPY[e.digest_enabled ? "email.digestOn" : "email.digestOff"][i]}`) as unknown as readonly [string, string];

// zone: the page's time zone, for the send times (the owner area's convention).
export function EmailView({ offline, zone, onBack, onSetup }: { offline: boolean; zone: string; onBack: () => void; onSetup: () => void }) {
  const uiLang = useOwnerLanguage();
  const [st, setSt] = useState<St>(START);
  const latest = useRef(st); // the state replies build on, ahead of the render
  const focusNext = useRef<string | null>(null);
  const reads = useRef(0);
  const lost = useRef(false); // access lost: every later answer is dropped
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const commit = (next: St) => setSt((latest.current = next));
  const change = (patch: Partial<St>) => commit({ ...latest.current, ...patch });
  const focus = (id: string) => (focusNext.current = id);

  // A 401, 403 or setup answer replaces the screen and closes the dialog. 401 keeps the draft for the read after
  // signing in again; 403 clears everything.
  const stop = (r: { status: number; body: { error?: string } | null }) => {
    const screen = blockedBy(r.status, r.body);
    if (!screen) return false;
    reads.current++;
    clearTimeout(timer.current);
    const e = latest.current;
    if (screen === "403") lost.current = true;
    commit(screen === "403" ? { ...START, screen } : { ...e, screen, dialog: false, save: e.save === "saving" ? "" : e.save, result: e.result === "busy" ? "" : e.result });
    focus(RECOVERY[screen]);
    return true;
  };
  // undefined: stale or handled by stop(); null: failed.
  const fetchSnap = async (): Promise<Snap | null | undefined> => {
    const n = ++reads.current;
    const r = await post<{ email?: unknown; error?: string }>("/api/owner/email/get", {});
    if (lost.current || n !== reads.current || stop(r)) return undefined;
    return r.status === 200 && isSnap(r.body?.email) ? r.body.email : null;
  };
  // keep: a dirty draft stays on its base version (a newer one is a conflict); otherwise the snapshot is adopted whole.
  const adopt = (email: Snap, keep: boolean, patch: Partial<St> = {}) => {
    const e: St = { ...latest.current, ...patch, screen: "ready", email };
    if (keep && dirty(e)) return commit(email.version !== e.base!.version ? { ...e, save: "conflict" } : e);
    commit({ ...e, base: email, draft: toDraft(email), leadError: false, save: e.save === "conflict" || e.save === "reloadFailed" ? "" : e.save });
  };
  // The first read and Try again (also after signing in again, keeping the draft).
  const load = async () => {
    const email = await fetchSnap();
    if (email) return adopt(email, true, { save: "" });
    if (email === null) {
      change({ screen: "error" });
      focus("email-retry");
    }
  };
  const reread = () => {
    change({ screen: "loading" });
    heading.current?.focus();
    void load();
  };
  // Readiness, quota and history again (after a test, a test delay ending, reconnecting); a failure keeps the last.
  const refresh = async () => {
    const email = await fetchSnap();
    if (email && latest.current.screen === "ready") adopt(email, true);
  };

  useEffect(() => {
    heading.current?.focus();
    if (offline) change({ screen: "error" });
    else void load();
    const back = () => (latest.current.screen === "ready" ? void refresh() : latest.current.screen === "error" && reread());
    addEventListener("online", back);
    return () => {
      removeEventListener("online", back);
      clearTimeout(timer.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Before the focus plan below, so closing the dialog cannot hand focus back to where it opened.
  useEffect(() => {
    const d = dialogRef.current;
    if (st.dialog && d && !d.open) {
      d.showModal();
      document.getElementById("email-dialog-cancel")?.focus();
    }
    if (!st.dialog && d?.open) d.close();
  }, [st.dialog]);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    document.getElementById(id)?.focus();
  });
  // Browser Back, reload and closing ask while a draft or a sent save is pending.
  const pending = dirty(st) || st.save === "saving";
  useEffect(() => {
    if (!pending) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [pending]);

  const testState = (e: St) => {
    const m = e.email;
    const reason: CopyKey | null = !m ? null : !m.ready ? "email.notReadyTest" : m.sent_today >= m.daily_cap && e.result !== "cap_reached" ? "email.capHelp" : e.save === "saving" ? "save.busy" : null;
    return { reason, blocked: !m || !!reason || offline || HOLDS.includes(e.result) };
  };
  const conflicted = (e: St) => e.save === "conflict" || e.save === "reloadFailed";
  const saveBlocked = (e: St) => !dirty(e) || e.save === "saving" || conflicted(e) || offline || e.result === "busy";

  const save = async () => {
    const e = latest.current;
    if (e.screen !== "ready" || saveBlocked(e)) return;
    if (!validLead(e.draft!.lead)) {
      change({ leadError: true });
      return focus("email-lead");
    }
    // While mail is not set up the switch is disabled, and its stored value is still sent (CHECKS "O14").
    const body = { reminder_lead_days: Number(e.draft!.lead), digest_enabled: e.draft!.digest, notify_subscribers: e.draft!.notify, version: e.base!.version };
    reads.current++; // a save makes every outstanding read stale
    change({ save: "saving", leadError: false });
    focus("email-save");
    const r = await post<{ email?: unknown; error?: string }>("/api/owner/email", body);
    if (lost.current || stop(r)) return;
    const now = latest.current;
    const here = !now.dialog && (document.activeElement === document.body || document.activeElement?.id === "email-save");
    if (r.status === 200 && isSnap(r.body?.email)) {
      const email = r.body.email;
      return commit({ ...now, email, base: email, draft: toDraft(email), save: "saved", note: "settings.leaveSaved" });
    }
    if (r.status === 409 && r.body?.error === "conflict") {
      commit({ ...now, save: "conflict", note: "visibility.conflict" });
      if (here) focus("email-reload");
      return;
    }
    commit({ ...now, save: r.status === 400 ? "invalid" : "unconfirmed", note: r.status === 400 ? "save.invalid" : "email.saveUnconfirmed" });
  };
  const reload = async () => {
    if (offline || latest.current.result === "busy") return;
    const email = await fetchSnap();
    if (email === undefined) return;
    const here = !latest.current.dialog && (document.activeElement === document.body || document.activeElement?.id === "email-reload");
    if (email) adopt(email, false, { save: "" });
    else change({ save: "reloadFailed" });
    if (here) focus(email ? "email-lead" : "email-reload");
  };
  // Never repeated by itself: an unconfirmed test may have gone out.
  const sendTest = async () => {
    if (latest.current.screen !== "ready" || testState(latest.current).blocked) return;
    clearTimeout(timer.current);
    change({ result: "busy", wait: null });
    const r = await post<{ status?: string; error?: string; retry_after?: unknown }>("/api/owner/email/test", {});
    if (lost.current || stop(r)) return;
    const status = r.body?.status;
    if (r.status === 200 && status && RESULTS.includes(status)) change({ result: status as Result, wait: null });
    else if (r.status === 429 && r.body?.error === "rate_limited") {
      const wait = retryCopy(r.body.retry_after);
      change({ result: "rate_limited", wait });
      // When the known delay ends: Send test again, and a fresh read.
      if (wait[1]) {
        timer.current = setTimeout(() => {
          if (latest.current.result !== "rate_limited") return;
          change({ result: "", wait: null });
          void refresh();
        }, Math.min(r.body.retry_after as number, 86_400) * 1000);
      }
    } else change({ result: "unconfirmed", wait: null });
    void refresh();
  };
  const edit = (patch: Partial<Draft>) => {
    const e = latest.current;
    if (!e.draft || e.save === "saving") return;
    commit({ ...e, draft: { ...e.draft, ...patch }, leadError: false, save: conflicted(e) ? e.save : "" });
  };
  const back = () => {
    const e = latest.current;
    if (!dirty(e) && e.save !== "saving") return onBack();
    change({ dialog: true, note: null });
  };
  const closeDialog = (leave: boolean) => {
    change({ dialog: false });
    if (leave) onBack();
    else focus("email-back");
  };

  const { email, draft } = st;
  const isDirty = dirty(st);
  const saving = st.save === "saving";
  const offlineId = offline ? "email-offline" : null;
  const test = testState(st);
  const resultKey: CopyKey | null = st.result === "busy" ? "email.testBusy" : st.result === "rate_limited" ? st.wait![0] : st.result ? (`email.test_${st.result}` as CopyKey) : null;
  const saveNote = SAVE_NOTE[st.save];
  const leaveBody: CopyKey | null = saving ? "settings.leavePending" : isDirty ? "content.leaveBody" : null;
  const ids = (...list: (string | null | false)[]) => list.filter(Boolean).join(" ");

  return (
    <div className={`${s.page} ${s.wide}`}>
      <header className={s.usageTop}>
        <button id="email-back" type="button" className={s.secondary} onClick={back}>
          <L k="settings.entry" />
        </button>
      </header>
      <main aria-labelledby="email-title">
        <div className={s.usageHeading}>
          <h1 id="email-title" tabIndex={-1} ref={heading}>
            <T k="settings.email" />
          </h1>
        </div>
        {st.screen === "ready" && email && draft ? (
          <>
            {offline && (
              <div id="email-offline" className={s.notice} role="status">
                <p>
                  <T k="common.offline" />
                </p>
                <p className={s.small}>
                  <T k="common.lastKnown" />
                </p>
              </div>
            )}
            {!email.ready && (
              <aside id="email-readiness" className={s.notice}>
                <p>
                  <strong>
                    <T k="email.notReady" />
                  </strong>
                </p>
                <p className={s.small}>
                  <T k="email.notReadyHelp" />
                </p>
              </aside>
            )}
            <div className={`${s.usageBody} ${s.emailBody}`}>
              <form
                id="email-preferences"
                className={s.panel}
                aria-labelledby="email-preferences-title"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}
              >
                <h2 id="email-preferences-title">
                  <T k="email.preferences" />
                </h2>
                <div className={s.field}>
                  <label htmlFor="email-lead">
                    <T k="email.lead" />
                  </label>
                  <input
                    id="email-lead"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={30}
                    step={1}
                    required
                    className={s.input}
                    value={draft.lead}
                    disabled={saving}
                    aria-invalid={st.leadError || undefined}
                    aria-describedby="email-lead-help email-lead-error"
                    onChange={(event) => edit({ lead: event.target.value })}
                  />
                  <p id="email-lead-help" className={s.small}>
                    <T k="email.leadHelp" />
                  </p>
                  <p id="email-lead-error" className={s.error} aria-live="polite">
                    {st.leadError && <T k="email.leadError" />}
                  </p>
                </div>
                <div>
                  <div className={s.check}>
                    <input id="email-digest" type="checkbox" role="switch" checked={draft.digest} disabled={saving} aria-describedby="email-digest-help" onChange={(event) => edit({ digest: event.target.checked })} />
                    <label htmlFor="email-digest">
                      <T k="email.digest" />
                    </label>
                  </div>
                  <p id="email-digest-help" className={s.small}>
                    <T k="email.digestHelp" />
                  </p>
                </div>
                <div id="email-subscribers">
                  <div className={s.check}>
                    <input
                      id="email-notify"
                      type="checkbox"
                      role="switch"
                      checked={draft.notify}
                      disabled={saving || !email.ready}
                      aria-describedby={ids(email.ready ? null : "email-notify-paused", "email-priority")}
                      onChange={(event) => edit({ notify: event.target.checked })}
                    />
                    <label htmlFor="email-notify" id="email-notify-label">
                      <T k="email.notify" />
                    </label>
                  </div>
                  {!email.ready && (
                    <p id="email-notify-paused" className={s.small}>
                      <T k="email.notifyPaused" />
                    </p>
                  )}
                  <p id="email-priority" className={s.small}>
                    <T k="email.priority" />
                  </p>
                  <p>
                    <T k="email.active" />: <strong id="email-active">{email.subscribers.active}/{email.subscribers.cap}</strong>
                  </p>
                  <p>
                    <T k="email.lastDigest" />:{" "}
                    <span id="email-last-digest">
                      {email.subscribers.last_digest_at ? (
                        <time dateTime={email.subscribers.last_digest_at}>
                          {usageDate(email.subscribers.last_digest_at, zone, uiLang)}
                        </time>
                      ) : (
                        <T k="email.never" />
                      )}
                    </span>
                  </p>
                </div>
                <p id="email-save-status" role="status" aria-atomic="true" className={saveNote && st.save !== "saving" && st.save !== "saved" ? s.error : s.small}>
                  {saveNote && <T k={saveNote} />}
                  {isDirty && (
                    <>
                      {saveNote && <br />}
                      <T k="visibility.unsaved" />
                      <br />
                      <T k="settings.savedValues" vars={{ values: savedLine(email) }} />
                    </>
                  )}
                </p>
                {conflicted(st) ? (
                  <>
                    <p id="email-reload-help" className={s.small}>
                      <T k="settings.reloadHelp" />
                    </p>
                    <button
                      id="email-reload"
                      type="button"
                      className={s.secondary}
                      aria-disabled={offline || st.result === "busy" || undefined}
                      aria-describedby={ids("email-save-status", "email-reload-help", offlineId)}
                      onClick={() => void reload()}
                    >
                      <L k={st.save === "reloadFailed" ? "common.tryAgain" : "visibility.reload"} />
                    </button>
                  </>
                ) : (
                  <button id="email-save" type="submit" className={s.primary} aria-disabled={saveBlocked(st) || undefined} aria-describedby={ids("email-save-status", "email-lead-error", offlineId)}>
                    <L k={st.save === "unconfirmed" ? "common.tryAgain" : "visibility.save"} />
                  </button>
                )}
              </form>
              <section id="email-test-panel" className={s.panel} aria-labelledby="email-test-title">
                <h2 id="email-test-title">
                  <T k="email.test" />
                </h2>
                <p>
                  <T k="email.address" />
                  <br />
                  <bdi id="email-address">{email.address}</bdi>
                </p>
                <button
                  id="email-test"
                  type="button"
                  className={s.secondary}
                  aria-disabled={test.blocked || undefined}
                  aria-describedby={ids("email-test-result", test.reason && "email-test-reason", offlineId)}
                  onClick={() => void sendTest()}
                >
                  <L k="email.sendTest" />
                </button>
                {test.reason && (
                  <p id="email-test-reason" className={s.small}>
                    <T k={test.reason} />
                  </p>
                )}
                {/* Mounted while the editor shows, so each result is announced once and a Save never touches it. */}
                <p id="email-test-result" role="status" aria-live="polite" aria-atomic="true">
                  {resultKey && <T k={resultKey} vars={st.result === "rate_limited" ? st.wait![1] : undefined} />}
                </p>
              </section>
              <section id="email-history" className={`${s.panel} ${s.wideRow} ${s.emailHistory}`} aria-labelledby="email-history-title">
                <h2 id="email-history-title">
                  <T k="email.history" />
                </h2>
                <p id="email-quota">
                  <T k="email.quota" vars={{ used: email.sent_today, cap: email.daily_cap }} />
                </p>
                <p className={s.small}>
                  <T k="email.quotaHelp" />
                </p>
                {email.sends.some(known) ? (
                  <ol className={s.emailList}>
                    {email.sends.filter(known).slice(0, 20).map((row, i) => {
                      const at = row.sent_at ?? row.created_at;
                      return (
                        <li key={i}>
                          <h3>
                            <T k={`email.${row.template}` as CopyKey} />
                          </h3>
                          <p>
                            <T k={`email.${row.status}` as CopyKey} />
                          </p>
                          <p className={s.small}>
                            <time dateTime={at}>
                              {usageDate(at, zone, uiLang)}
                            </time>
                          </p>
                          <p className={s.small}>
                            <T k="email.attempts" vars={{ count: row.attempts }} />
                          </p>
                          {(row.status === "failed" || row.status === "suppressed") && (
                            <p className={`${s.small} ${s.wideRow}`}>
                              <T k={`email.${row.status}Help` as CopyKey} />
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p>
                    <T k="email.empty" />
                  </p>
                )}
              </section>
            </div>
          </>
        ) : (
          <section className={s.panel} aria-busy={st.screen === "loading" || undefined}>
            {st.screen === "loading" && (
              <p>
                <T k="common.loading" />
              </p>
            )}
            {st.screen === "setup" && (
              <>
                <p id="email-setup-message">
                  <T k="visibility.setup" />
                </p>
                <button id="email-setup" type="button" className={s.secondary} aria-describedby="email-setup-message" onClick={onSetup}>
                  <L k="visibility.setupLink" />
                </button>
              </>
            )}
            {(st.screen === "error" || st.screen === "401" || st.screen === "403") && (
              <>
                <p id="email-error" className={s.error}>
                  <T k={st.screen === "401" ? "usage.session" : st.screen === "403" ? "common.accessLost" : offline ? "common.offline" : "common.readError"} />
                </p>
                <div className={s.usageActions}>
                  {st.screen === "401" && (
                    <a id="email-signin" className={s.secondary} href="/login?next=%2Fapp" target="_blank" rel="noopener">
                      <L k="content.signin" />
                    </a>
                  )}
                  {st.screen === "403" ? (
                    <form method="post" action="/api/owner/logout">
                      <button id="email-logout" type="submit" className={s.secondary} aria-describedby="email-error">
                        <L k="dashboard.logout" />
                      </button>
                    </form>
                  ) : (
                    <button id="email-retry" type="button" className={s.secondary} aria-disabled={offline || undefined} aria-describedby="email-error" onClick={() => !offline && reread()}>
                      <L k="common.tryAgain" />
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        )}
        <dialog
          id="email-dialog"
          ref={dialogRef}
          className={s.dialog}
          aria-labelledby="email-dialog-title"
          aria-describedby={ids(leaveBody && "email-dialog-body", "email-dialog-status")}
          onCancel={(event) => {
            event.preventDefault();
            closeDialog(false);
          }}
        >
          {st.dialog && (
            <div className={s.stack}>
              <h2 id="email-dialog-title">
                <T k={saving ? "settings.leaveTitle" : isDirty ? "content.leaveTitle" : "email.leaveSettledTitle"} />
              </h2>
              {leaveBody && (
                <p id="email-dialog-body">
                  <T k={leaveBody} />
                </p>
              )}
              <p id="email-dialog-status" role="status" aria-live="polite" aria-atomic="true">
                {st.note && <T k={st.note} />}
              </p>
              <button id="email-dialog-cancel" type="button" className={s.secondary} onClick={() => closeDialog(false)}>
                <L k="share.stay" />
              </button>
              <button id="email-dialog-act" type="button" className={`${s.secondary} ${s.danger}`} onClick={() => closeDialog(true)}>
                <L k={saving || !isDirty ? "settings.leave" : "visibility.discard"} />
              </button>
            </div>
          )}
        </dialog>
      </main>
    </div>
  );
}
