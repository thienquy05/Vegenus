"use client";
import { useEffect, useRef, useState } from "react";
import { checkName } from "@/lib/setup";
import type { CopyKey } from "./copy";
import { L, T, post } from "./parts";
import { RECOVERY, SAY, Said, Unavailable, Usage, When, blockedBy, ids, usageOk, type Note, type Screen } from "./members-view";
import s from "./owner.module.css";

// O16 Invite codes (T3.6a; the approved O16 boards, owner 2026-10-28, with the O16 deltas in `.design/members/`): the
// shared usage block from O15, Create with an optional private label and expiry, the new code shown once, Revoke on
// open and reserved codes, and Remove account (to O15) for a code whose Member is still on the page.
type State = "open" | "reserved" | "redeemed" | "revoked" | "expired";
type Code = {
  id: string;
  label: string | null;
  state: State;
  created_at: string;
  expires_at: string | null;
  reserved_until: string | null;
  member_user_id: string | null;
};
type Snap = { cap: number; used: number; email_ready: boolean; codes: Code[] };
type Expiry = null | 7 | 30;
// The code exists only in a "show" dialog: closing it drops it for good (never kept, stored or put in the URL).
type Dialog =
  | {
      kind: "create";
      label: string;
      expiry: Expiry;
      phase: "edit" | "creating" | "failed" | "invalid";
      labelError: CopyKey | null;
    }
  | { kind: "show"; code: string; copied: CopyKey | null }
  | { kind: "revoke"; code: Code; phase: "confirm" | "revoking" | "failed" };
type St = {
  screen: Screen;
  snap: Snap | null;
  dialog: Dialog | null;
  rejected: boolean;
  said: Note;
  focus: string[] | null; // as O15's: where focus goes once this state draws
};

const READ = "/api/owner/invites/get";
const CREATE = "/api/owner/invites";
const REVOKE = "/api/owner/invites/revoke";
const START: St = {
  screen: "loading",
  snap: null,
  dialog: null,
  rejected: false,
  said: null,
  focus: null,
};
const STATES: Record<State, CopyKey> = {
  open: "invites.open",
  reserved: "invites.reserved",
  redeemed: "invites.redeemed",
  revoked: "invites.revokedState",
  expired: "invites.expired",
};
const EXPIRIES: [Expiry, CopyKey][] = [
  [null, "invites.none"],
  [7, "invites.days7"],
  [30, "invites.days30"],
];
const live = (c: Code) => c.state === "open" || c.state === "reserved";
const str = (x: unknown) => typeof x === "string";
const isSnap = (x: unknown): x is Snap =>
  usageOk(x) &&
  Array.isArray((x as Snap).codes) &&
  (x as Snap).codes.every(
    (c) => !!c && str(c.id) && (str(c.label) || c.label === null) && c.state in STATES && str(c.created_at) && (str(c.expires_at) || c.expires_at === null),
  );

export function InvitesView({
  offline,
  zone,
  onBack,
  onRemove,
  onSetup,
}: {
  offline: boolean;
  zone: string;
  onBack: () => void;
  onRemove: (member: string) => void;
  onSetup: () => void;
}) {
  const [st, setSt] = useState<St>(START);
  const latest = useRef(st);
  const seq = useRef(0); // the newest read or write; older answers, and any after the screen closed, are dropped
  const writing = useRef(false);
  const deferred = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const commit = (next: St) => setSt((latest.current = next));
  const change = (patch: Partial<St>) => commit({ ...latest.current, ...patch });
  const focus = (...list: string[]) => change({ focus: list });

  const stop = (status: number, body: { error?: string } | null) => {
    const screen = blockedBy(status, body);
    if (!screen) return false;
    deferred.current = false;
    commit({ ...START, screen, said: { lines: [[SAY[screen]]], error: true } });
    focus(`invites-${RECOVERY[screen]}`);
    return true;
  };
  // As O15's: background keeps the list drawn; offline, a failed read keeps it as Last known.
  const read = async (background: boolean, focusTo?: string[]) => {
    const n = ++seq.current;
    if (!background) {
      change({ screen: "loading", dialog: null, said: null });
      if (focusTo) focus("invites-title");
    }
    const r = await post<{ invites?: unknown; error?: string }>(READ, {});
    if (n !== seq.current || stop(r.status, r.body)) return;
    const snap = r.status === 200 ? r.body?.invites : undefined;
    if (isSnap(snap)) {
      change({ screen: "ready", snap });
      if (focusTo) focus(...focusTo);
      return;
    }
    const e = latest.current;
    if (e.snap && (background || !navigator.onLine)) return change({ screen: "ready" });
    commit({
      ...e,
      screen: "error",
      snap: null,
      said: !navigator.onLine ? null : { lines: [["common.readError"]], error: true },
    });
    focus("invites-retry");
  };
  // The show-once panel is never replaced by a read: one wanted while it is open runs when it closes.
  const reconnect = () => {
    if (writing.current || latest.current.dialog?.kind === "show") return void (deferred.current = true);
    const e = latest.current;
    if (e.snap && (e.screen === "ready" || e.screen === "loading")) void read(true);
    else if (e.screen === "error" || e.screen === "loading") void read(false);
  };
  // Starts a write: a number that later reads cannot reuse; settle() tells whether its answer still counts.
  const begin = () => {
    writing.current = true;
    return ++seq.current;
  };
  const settle = (n: number) => {
    if (n !== seq.current) return null;
    writing.current = false;
    const later = deferred.current;
    deferred.current = false;
    return { later };
  };

  useEffect(() => {
    heading.current?.focus();
    void read(false);
    const back = () => reconnect();
    const answers = seq;
    addEventListener("online", back);
    return () => {
      removeEventListener("online", back);
      answers.current++; // a later answer finds the screen closed
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = !!st.dialog;
  useEffect(() => {
    const d = dialogRef.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  useEffect(() => {
    st.focus
      ?.map((id) => document.getElementById(id))
      .find(Boolean)
      ?.focus();
  }, [st.focus]);

  const full = (e: St) => !e.snap || e.snap.used >= e.snap.cap;
  const openCreate = () => {
    const e = latest.current;
    if (!navigator.onLine || full(e) || e.dialog) return;
    change({
      dialog: {
        kind: "create",
        label: "",
        expiry: null,
        phase: "edit",
        labelError: null,
      },
    });
    focus("invites-label");
  };
  const edit = (patch: { label?: string; expiry?: Expiry }) => {
    const d = latest.current.dialog;
    if (d?.kind === "create" && d.phase !== "creating")
      change({
        dialog: {
          ...d,
          ...patch,
          labelError: patch.label === undefined ? d.labelError : null,
        },
      });
  };
  const create = async () => {
    const d = latest.current.dialog;
    if (d?.kind !== "create" || d.phase === "creating") return;
    const { value, error } = checkName(d.label);
    if (error && error !== "required") {
      change({ dialog: { ...d, labelError: `name.${error}` } });
      return focus("invites-label");
    }
    const n = begin();
    change({ dialog: { ...d, phase: "creating", labelError: null } });
    const r = await post<{ code?: unknown; invites?: unknown; error?: string }>(CREATE, { label: error ? null : value, expires_in_days: d.expiry });
    const done = settle(n);
    if (!done || stop(r.status, r.body)) return;
    const code = r.body?.code;
    if (r.status === 200 && typeof code === "string") {
      // The only time this code exists: shown even when the list in the answer is unusable (then read again).
      const snap = r.body?.invites;
      change({
        dialog: { kind: "show", code, copied: null },
        rejected: false,
        ...(isSnap(snap) && { snap }),
      });
      focus("invites-copy");
      if (!isSnap(snap) || done.later) deferred.current = true; // read once the panel closes
      return;
    }
    if (r.status === 409 && r.body?.error === "cap_reached") {
      // The attempt was refused at the cap; the counter and Create follow a fresh read, the reason stays.
      change({ dialog: null, rejected: true });
      focus("invites-create");
      return void read(true);
    }
    change({
      dialog: {
        ...d,
        phase: r.status === 400 ? "invalid" : "failed",
        labelError: null,
      },
    });
    focus("invites-submit");
    // An unconfirmed create may have made a code the owner never saw: the list shows it, to revoke.
    if (r.status !== 400 || done.later) void read(true);
  };
  const copy = async () => {
    const d = latest.current.dialog;
    if (d?.kind !== "show") return;
    let copied: CopyKey = "invites.copied";
    try {
      await navigator.clipboard.writeText(d.code);
    } catch {
      copied = "invites.select";
      getSelection()?.selectAllChildren(document.getElementById("invites-code")!);
    }
    const now = latest.current.dialog;
    if (now?.kind === "show") change({ dialog: { ...now, copied } });
  };
  const openRevoke = (c: Code) => {
    const e = latest.current;
    if (!navigator.onLine || e.dialog || !live(c)) return;
    change({ dialog: { kind: "revoke", code: c, phase: "confirm" } });
    focus("invites-cancel");
  };
  const revoke = async () => {
    const d = latest.current.dialog;
    if (d?.kind !== "revoke" || d.phase === "revoking") return;
    const n = begin();
    change({ dialog: { ...d, phase: "revoking" }, said: null });
    const r = await post<{ invites?: unknown; error?: string }>(REVOKE, {
      id: d.code.id,
    });
    const done = settle(n);
    if (!done || stop(r.status, r.body)) return;
    const snap = r.body?.invites;
    if (r.status === 200 && isSnap(snap)) {
      change({
        snap,
        dialog: null,
        said: { lines: [["invites.revoked"]], error: false },
      });
      focus(`invites-name-${d.code.id}`, "invites-title");
      if (done.later) void read(true);
      return;
    }
    if (r.status === 404) {
      change({
        dialog: null,
        said: { lines: [["invites.gone"]], error: false },
      });
      focus("invites-title");
      return void read(true);
    }
    change({ dialog: { ...d, phase: "failed" } });
    focus("invites-submit");
    if (done.later) void read(true);
  };
  const close = () => {
    const d = latest.current.dialog;
    if (!d || (d.kind === "create" && d.phase === "creating") || (d.kind === "revoke" && d.phase === "revoking")) return;
    change({ dialog: null });
    focus(d.kind === "revoke" ? `invites-revoke-${d.code.id}` : "invites-create");
    if (d.kind === "show" && deferred.current) {
      deferred.current = false;
      void read(true);
    }
  };

  const { snap, dialog } = st;
  const list = snap && (st.screen === "ready" || (st.screen === "loading" && offline));
  const atCap = !!snap && snap.used >= snap.cap;
  const pending = (dialog?.kind === "create" && dialog.phase === "creating") || (dialog?.kind === "revoke" && dialog.phase === "revoking");
  const busy = pending ? { "aria-disabled": true, "aria-describedby": "invites-dialog-status" } : {};
  const status: CopyKey | null = !dialog
    ? null
    : dialog.kind === "show"
      ? dialog.copied
      : dialog.kind === "create"
        ? ({
            edit: null,
            creating: "invites.creating",
            failed: "invites.failed",
            invalid: "save.invalid",
          }[dialog.phase] as CopyKey | null)
        : ({
            confirm: null,
            revoking: "invites.revoking",
            failed: "invites.revokeFailed",
          }[dialog.phase] as CopyKey | null);
  const offlineId = offline ? "invites-offline-message" : null;
  const notice = snap && !snap.email_ready && (
    <p className={s.small}>
      <strong>
        <T k="members.email" />
      </strong>{" "}
      <T k="members.emailHelp" />
    </p>
  );

  return (
    <div className={`${s.page} ${s.wide}`}>
      <header className={s.usageTop}>
        <button id="invites-back" type="button" className={s.secondary} onClick={onBack}>
          <L k="settings.members" />
        </button>
      </header>
      <main aria-labelledby="invites-title">
        <div className={s.usageHeading}>
          <h1 id="invites-title" tabIndex={-1} ref={heading}>
            <T k="members.invites" />
          </h1>
        </div>
        <Said id="invites-result" said={st.said} />
        {list ? (
          <>
            {offline && (
              <div id="invites-offline" className={`${s.notice} ${s.stack}`}>
                <p id="invites-offline-message">
                  <T k="common.offline" /> <T k="common.lastKnown" />
                </p>
                <button id="invites-reconnect" type="button" className={s.secondary} aria-describedby="invites-offline-message" onClick={reconnect}>
                  <L k="members.reconnect" />
                </button>
              </div>
            )}
            <div className={s.membersLayout}>
              <Usage id="invites" snap={snap} offline={offline}>
                {st.rejected && (
                  <p id="invites-rejected" className={`${s.error} ${s.wideRow}`}>
                    <T k="invites.rejected" />
                  </p>
                )}
                <button
                  id="invites-create"
                  type="button"
                  className={s.primary}
                  aria-disabled={offline || atCap || undefined}
                  aria-describedby={ids(atCap && "invites-cap-reason", st.rejected && "invites-rejected", offlineId)}
                  onClick={openCreate}
                >
                  <L k="invites.create" />
                </button>
              </Usage>
              <div className={`${s.panel} ${s.codesPanel}`}>
                {snap.codes.length ? (
                  <table id="invites-table" className={s.codes} aria-labelledby="invites-title">
                    <thead>
                      <tr>
                        {(
                          ["invites.labelColumn", "invites.state", "invites.created", "invites.expires", "invites.reservedUntil", "invites.actions"] as const
                        ).map((k) => (
                          <th key={k} scope="col">
                            <T k={k} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {snap.codes.map((c) => (
                        <tr key={c.id} id={`invites-row-${c.id}`}>
                          <th scope="row" id={`invites-name-${c.id}`} tabIndex={-1}>
                            {c.label === null ? <T k="invites.noLabel" /> : <bdi>{c.label}</bdi>}
                          </th>
                          <td>
                            <span className={s.cellLabel}>
                              <T k="invites.state" />
                            </span>
                            <span id={`invites-state-${c.id}`}>
                              <T k={STATES[c.state]} />
                            </span>
                          </td>
                          <td id={`invites-created-${c.id}`}>
                            <span className={s.cellLabel}>
                              <T k="invites.created" />
                            </span>
                            <When iso={c.created_at} zone={zone} />
                          </td>
                          <td>
                            <span className={s.cellLabel}>
                              <T k="invites.expires" />
                            </span>
                            {c.expires_at ? <When iso={c.expires_at} zone={zone} /> : <T k="invites.none" />}
                          </td>
                          <td>
                            <span className={s.cellLabel}>
                              <T k="invites.reservedUntil" />
                            </span>
                            {c.state === "reserved" && c.reserved_until ? <When iso={c.reserved_until} zone={zone} /> : "—"}
                          </td>
                          <td>
                            {(live(c) || c.member_user_id) && (
                              <div className={s.cellActions}>
                                {live(c) && (
                                  <button
                                    id={`invites-revoke-${c.id}`}
                                    type="button"
                                    className={`${s.secondary} ${s.danger}`}
                                    aria-labelledby={`invites-revoke-${c.id} invites-name-${c.id} invites-created-${c.id}`}
                                    aria-disabled={offline || undefined}
                                    aria-describedby={offlineId ?? undefined}
                                    onClick={() => openRevoke(c)}
                                  >
                                    <L k="invites.revoke" />
                                  </button>
                                )}
                                {c.member_user_id && (
                                  <button
                                    id={`invites-remove-${c.id}`}
                                    type="button"
                                    className={s.secondary}
                                    aria-labelledby={`invites-remove-${c.id} invites-name-${c.id} invites-created-${c.id}`}
                                    onClick={() => onRemove(c.member_user_id!)}
                                  >
                                    <L k="invites.removeAccount" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p id="invites-empty">
                    <T k="invites.empty" />
                  </p>
                )}
                <p id="invites-lost" className={s.small}>
                  <T k="invites.lost" />
                </p>
              </div>
            </div>
          </>
        ) : (
          <Unavailable id="invites" screen={st.screen} offline={offline} onRetry={() => void read(false, ["invites-title"])} onSetup={onSetup} />
        )}
        <dialog
          id="invites-dialog"
          ref={dialogRef}
          className={s.dialog}
          aria-labelledby="invites-dialog-title"
          aria-describedby={ids(dialog?.kind === "show" && "invites-once", dialog?.kind === "revoke" && "invites-revoke-help", "invites-dialog-status")}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          {dialog?.kind === "create" && (
            <form
              className={s.stack}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <h2 id="invites-dialog-title">
                <T k="invites.create" />
              </h2>
              {notice}
              <div className={s.field}>
                <label htmlFor="invites-label">
                  <T k="invites.label" />
                </label>
                <input
                  id="invites-label"
                  className={s.input}
                  dir="auto"
                  maxLength={40}
                  autoComplete="off"
                  value={dialog.label}
                  readOnly={dialog.phase === "creating"}
                  aria-invalid={!!dialog.labelError || undefined}
                  aria-describedby="invites-label-help invites-label-error"
                  onChange={(event) => edit({ label: event.target.value })}
                />
                <p id="invites-label-help" className={s.small}>
                  <T k="invites.labelHelp" />
                </p>
                <p id="invites-label-error" className={s.error} aria-live="polite">
                  {dialog.labelError && <T k={dialog.labelError} />}
                </p>
              </div>
              <fieldset className={`${s.fieldset} ${s.stack}`}>
                <legend>
                  <T k="invites.expiry" />
                </legend>
                <div className={s.radio}>
                  {EXPIRIES.map(([days, k]) => (
                    <label key={k}>
                      <input
                        id={`invites-expiry-${days ?? "none"}`}
                        type="radio"
                        name="invites-expiry"
                        checked={dialog.expiry === days}
                        aria-disabled={dialog.phase === "creating" || undefined}
                        onChange={() => edit({ expiry: days })}
                      />
                      <L k={k} />
                    </label>
                  ))}
                </div>
              </fieldset>
              <p id="invites-dialog-status" role="status" aria-live="polite" aria-atomic="true" className={pending ? s.small : s.error}>
                {status && <T k={status} />}
              </p>
              <div className={s.usageActions}>
                <button id="invites-cancel" type="button" className={s.secondary} {...busy} onClick={close}>
                  <L k="content.cancel" />
                </button>
                <button id="invites-submit" type="submit" className={s.secondary} {...busy}>
                  <L k={dialog.phase === "failed" ? "common.tryAgain" : "invites.create"} />
                </button>
              </div>
            </form>
          )}
          {dialog?.kind === "show" && (
            <div className={s.stack}>
              <h2 id="invites-dialog-title">
                <T k="invites.code" />
              </h2>
              {notice}
              <p id="invites-code" className={s.inviteCode} translate="no">
                {dialog.code}
              </p>
              <p id="invites-once">
                <strong>
                  <T k="invites.once" />
                </strong>
              </p>
              <p id="invites-dialog-status" role="status" aria-live="polite" aria-atomic="true" className={s.small}>
                {status && <T k={status} />}
              </p>
              <div className={s.usageActions}>
                <button id="invites-copy" type="button" className={s.secondary} onClick={() => void copy()}>
                  <L k="invites.copy" />
                </button>
                <button id="invites-close" type="button" className={s.secondary} onClick={close}>
                  <L k="shell.close" />
                </button>
              </div>
            </div>
          )}
          {dialog?.kind === "revoke" && (
            <div className={s.stack}>
              <h2 id="invites-dialog-title">
                <T k="invites.revokeTitle" />
              </h2>
              <p id="invites-revoke-help">
                <T k="invites.revokeHelp" />
              </p>
              <p>
                {dialog.code.label === null ? <T k="invites.noLabel" /> : <bdi>{dialog.code.label}</bdi>}
                <br />
                <span className={s.small}>
                  <T k="invites.created" /> · <When iso={dialog.code.created_at} zone={zone} />
                </span>
              </p>
              <p id="invites-dialog-status" role="status" aria-live="polite" aria-atomic="true" className={pending ? s.small : s.error}>
                {status && <T k={status} />}
              </p>
              <div className={s.usageActions}>
                <button id="invites-cancel" type="button" className={s.secondary} {...busy} onClick={close}>
                  <L k="content.cancel" />
                </button>
                <button id="invites-submit" type="button" className={`${s.secondary} ${s.danger}`} {...busy} onClick={() => void revoke()}>
                  <L k={dialog.phase === "failed" ? "common.tryAgain" : "invites.revoke"} />
                </button>
              </div>
            </div>
          )}
        </dialog>
      </main>
    </div>
  );
}
