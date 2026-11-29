"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usageDate } from "@/lib/usage";
import type { CopyKey } from "./copy";
import { L, T, post, type Vars } from "./parts";
import s from "./owner.module.css";

// O15 Registered guests (T3.6a; `.design/members/`, owner 2026-11-28): the shared cap, the email notice and the page's
// Members, with Remove and Remove all. Shared with O16: the read and recovery screens, the usage block and dates.
type Account = {
  user_id: string;
  display_name: string | null;
  created_at: string;
};
type Snap = {
  cap: number;
  used: number;
  deletions_failing: number; // removed accounts whose Auth deletion failed and is retried daily (data model §3.8)
  email_ready: boolean;
  accounts: Account[];
};
export type Screen = "loading" | "ready" | "error" | "401" | "403" | "setup";
type Phase = "confirm" | "removing" | "failed" | "invalid";
// ids: exactly the rows the owner saw when the dialog opened; neighbors: the rows after it, then before it, nearest first.
type Op = {
  ids: string[];
  row: Account | null;
  opener: string;
  neighbors: string[];
  phase: Phase;
};
export type Note = { lines: [CopyKey, Vars?][]; error: boolean } | null;
// focus: where focus goes once this state draws (kept in the state, so it lands with the render that shows it).
type St = { screen: Screen; snap: Snap | null; op: Op | null; said: Note; focus: string[] | null };

const READ = "/api/owner/members/get";
const REMOVE = "/api/owner/members/remove";
const START: St = { screen: "loading", snap: null, op: null, said: null, focus: null };
export const SAY: Record<"401" | "403" | "setup", CopyKey> = {
  "401": "usage.session",
  "403": "common.accessLost",
  setup: "visibility.setup",
};

const num = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0;
export const usageOk = (x: unknown) => {
  const u = x as Snap | null;
  return !!u && num(u.cap) && num(u.used) && typeof u.email_ready === "boolean";
};
const isSnap = (x: unknown): x is Snap =>
  usageOk(x) &&
  num((x as Snap).deletions_failing) &&
  Array.isArray((x as Snap).accounts) &&
  (x as Snap).accounts.every(
    (a) => !!a && typeof a.user_id === "string" && (typeof a.display_name === "string" || a.display_name === null) && typeof a.created_at === "string",
  );
export const blockedBy = (status: number, body: { error?: string } | null) =>
  status === 401 ? "401" : status === 403 ? "403" : status === 409 && body?.error === "setup_not_finished" ? "setup" : null;
export const ids = (...list: (string | null | false | undefined)[]) => list.filter(Boolean).join(" ") || undefined;

// A time in the page's zone, in both languages (the owner area's convention, as O14's sends).
export function When({ iso, zone }: { iso: string; zone: string }) {
  return (
    <time dateTime={iso}>
      <span lang="en">{usageDate(iso, zone, "en")}</span> / {usageDate(iso, zone, "vi")}
    </time>
  );
}

// The usage block both screens show right after their heading: the server's used/cap, the cap reason and, while email
// is not set up, the notice beside it (CHECKS "Design decisions"); on O15, stuck Auth deletions. children: the action.
export function Usage({
  id,
  snap,
  offline,
  children,
}: {
  id: string;
  snap: { cap: number; used: number; email_ready: boolean; deletions_failing?: number };
  offline: boolean;
  children: ReactNode;
}) {
  const full = snap.used >= snap.cap;
  return (
    <section id={`${id}-usage`} className={`${s.panel} ${s.membersUsage}`} aria-labelledby={`${id}-capacity`}>
      <div className={s.stack}>
        <h2 id={`${id}-capacity`}>
          <T k="members.capacity" vars={{ used: snap.used, cap: snap.cap }} />
        </h2>
        <p id={`${id}-capacity-help`} className={s.small}>
          <T k="members.capacityHelp" />
        </p>
        {full && (
          <p id={`${id}-cap-reason`}>
            <T k="members.full" />
          </p>
        )}
      </div>
      {!snap.email_ready && (
        <aside id={`${id}-email`} className={`${s.notice} ${s.stack}`}>
          <h3>
            <T k="members.email" />
          </h3>
          <p>
            <T k="members.emailHelp" />{" "}
            {!full && !offline && (
              <span id={`${id}-email-create`}>
                <T k="members.emailCreate" />
              </span>
            )}
          </p>
        </aside>
      )}
      {!!snap.deletions_failing && (
        <p id={`${id}-deletions`} className={`${s.notice} ${s.wideRow}`}>
          {snap.deletions_failing === 1 ? (
            <T k="members.deletionsFailingOne" />
          ) : (
            <T k="members.deletionsFailing" vars={{ count: snap.deletions_failing }} />
          )}
        </p>
      )}
      <div className={`${s.usageActions} ${s.wideRow}`}>{children}</div>
    </section>
  );
}

// The mounted polite region of a screen: results, and recovery messages (those only for screen readers, since the
// screen shows them too).
export function Said({ id, said }: { id: string; said: Note }) {
  return (
    <p id={id} role="status" aria-live="polite" aria-atomic="true" className={said?.error ? s.announcer : s.small}>
      {said?.lines.map(([k, vars], i) => (
        <span key={k}>
          {i > 0 && " "}
          <T k={k} vars={vars} />
        </span>
      ))}
    </p>
  );
}

// Everything but a list: loading, offline before a read, a failed read, Sign in again, Access lost, Finish setup first.
export function Unavailable({
  id,
  screen,
  offline,
  onRetry,
  onSetup,
}: {
  id: string;
  screen: Screen;
  offline: boolean;
  onRetry: () => void;
  onSetup: () => void;
}) {
  if (screen === "loading" && !offline) {
    return (
      <section className={s.panel} aria-busy="true">
        <p>
          <T k="common.loading" />
        </p>
      </section>
    );
  }
  const key: CopyKey = screen === "401" || screen === "403" || screen === "setup" ? SAY[screen] : offline ? "common.offline" : "common.readError";
  return (
    <section className={s.panel}>
      <p id={`${id}-error`} className={s.error}>
        <T k={key} />
      </p>
      <div className={s.usageActions}>
        {screen === "401" && (
          <a id={`${id}-signin`} className={s.secondary} href="/login?next=%2Fapp" target="_blank" rel="noopener" aria-describedby={`${id}-error`}>
            <L k="content.signin" />
          </a>
        )}
        {screen === "403" ? (
          <form method="post" action="/api/owner/logout">
            <button id={`${id}-logout`} type="submit" className={s.secondary} aria-describedby={`${id}-error`}>
              <L k="dashboard.logout" />
            </button>
          </form>
        ) : screen === "setup" ? (
          <button id={`${id}-setup`} type="button" className={s.secondary} aria-describedby={`${id}-error`} onClick={onSetup}>
            <L k="visibility.setupLink" />
          </button>
        ) : (
          <button id={`${id}-retry`} type="button" className={s.secondary} aria-describedby={`${id}-error`} onClick={onRetry}>
            <L k={offline && screen !== "401" ? "members.reconnect" : "common.tryAgain"} />
          </button>
        )}
      </div>
    </section>
  );
}

export const RECOVERY = {
  "401": "signin",
  "403": "logout",
  setup: "setup",
} as const;

// returnFocus: focused once the first read draws (Back from O16); target: a Member whose Remove is focused then (O16's
// Remove account), or Guest accounts when it is gone.
export function MembersView({
  offline,
  zone,
  returnFocus,
  target,
  onBack,
  onInvites,
  onSetup,
}: {
  offline: boolean;
  zone: string;
  returnFocus?: string;
  target?: string;
  onBack: () => void;
  onInvites: () => void;
  onSetup: () => void;
}) {
  const [st, setSt] = useState<St>(START);
  const latest = useRef(st); // the state replies build on, ahead of the render
  const seq = useRef(0); // the newest read or removal; any older answer, or one after the screen closed, is dropped
  const writing = useRef(false);
  const deferred = useRef(false); // reconnected while a removal was pending: read once it settles
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const commit = (next: St) => setSt((latest.current = next));
  const change = (patch: Partial<St>) => commit({ ...latest.current, ...patch });
  const focus = (...list: string[]) => change({ focus: list });

  // 401, 403 and setup replace the screen, close the dialog and clear the snapshot.
  const stop = (status: number, body: { error?: string } | null) => {
    const screen = blockedBy(status, body);
    if (!screen) return false;
    deferred.current = false;
    commit({ ...START, screen, said: { lines: [[SAY[screen]]], error: true } });
    focus(`members-${RECOVERY[screen]}`);
    return true;
  };
  // background: the list stays drawn (reconnecting); otherwise Loading, then focusTo. Offline, a failed read keeps the
  // snapshot as Last known.
  const read = async (background: boolean, focusTo?: string[]) => {
    const n = ++seq.current;
    if (!background) {
      change({ screen: "loading", op: null, said: null });
      if (focusTo) focus("members-title");
    }
    const r = await post<{ members?: unknown; error?: string }>(READ, {});
    if (n !== seq.current || stop(r.status, r.body)) return;
    const snap = r.status === 200 ? r.body?.members : undefined;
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
    focus("members-retry");
  };
  const reconnect = () => {
    if (writing.current) return void (deferred.current = true);
    const e = latest.current;
    if (e.snap && (e.screen === "ready" || e.screen === "loading")) void read(true);
    else if (e.screen === "error" || e.screen === "loading") void read(false);
  };

  useEffect(() => {
    heading.current?.focus();
    void read(false, target ? [`members-remove-${target}`, "members-list"] : returnFocus ? [returnFocus] : undefined);
    const back = () => reconnect();
    const answers = seq;
    addEventListener("online", back);
    return () => {
      removeEventListener("online", back);
      answers.current++; // a later answer finds the screen closed
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Before the focus plan below, so closing the dialog cannot hand focus back to where it opened.
  useEffect(() => {
    const d = dialogRef.current;
    if (st.op && d && !d.open) d.showModal();
    if (!st.op && d?.open) d.close();
  }, [st.op]);
  useEffect(() => {
    st.focus
      ?.map((id) => document.getElementById(id))
      .find(Boolean)
      ?.focus();
  }, [st.focus]);

  const confirm = (chosen: string[], opener: string) => {
    const e = latest.current;
    if (!e.snap || !navigator.onLine || e.op) return;
    const list = e.snap.accounts.map((a) => a.user_id);
    const all = opener === "members-all";
    const i = list.indexOf(chosen[0]);
    change({
      op: {
        ids: chosen,
        row: all ? null : e.snap.accounts[i],
        opener,
        neighbors: all ? [] : [...list.slice(i + 1), ...list.slice(0, i).reverse()],
        phase: "confirm",
      },
    });
    focus("members-cancel");
  };
  const close = () => {
    const op = latest.current.op;
    if (!op || op.phase === "removing") return;
    change({ op: null });
    focus(op.opener);
  };
  // One removal at a time; it makes every earlier read stale. 503 and network keep the ids for Try again.
  const submit = async () => {
    const e = latest.current;
    const op = e.op;
    if (!op || op.phase === "removing") return;
    if (op.phase === "invalid") return void read(false, ["members-list"]);
    const n = ++seq.current;
    writing.current = true;
    commit({ ...e, op: { ...op, phase: "removing" }, said: null });
    focus("members-submit");
    const r = await post<{
      members?: unknown;
      removed?: unknown;
      error?: string;
    }>(REMOVE, { user_ids: [...op.ids] });
    if (n !== seq.current) return;
    writing.current = false;
    const later = deferred.current;
    deferred.current = false;
    if (stop(r.status, r.body)) return;
    const snap = r.body?.members;
    const removed = r.body?.removed;
    if (r.status === 200 && isSnap(snap) && num(removed) && (removed as number) <= op.ids.length) {
      const count = removed as number;
      const gone = op.ids.length - count;
      const lines: [CopyKey, Vars?][] = [];
      if (count) lines.push(count === 1 ? ["members.removedOne"] : ["members.removedMany", { count }]);
      if (gone) lines.push(["members.alreadyGone", { count: gone }]);
      commit({
        ...latest.current,
        screen: "ready",
        snap,
        op: null,
        said: { lines, error: false },
      });
      const next = op.neighbors.find((id) => snap.accounts.some((a) => a.user_id === id));
      focus(next ? `members-remove-${next}` : "members-list");
    } else {
      change({ op: { ...op, phase: r.status === 400 ? "invalid" : "failed" } });
      focus("members-submit");
    }
    if (later) void read(true);
  };

  const { snap, op } = st;
  const list = snap && (st.screen === "ready" || (st.screen === "loading" && offline));
  const blocked = offline ? { "aria-disabled": true, "aria-describedby": "members-offline-message" } : {};
  const removing = op?.phase === "removing";
  const busy = removing ? { "aria-disabled": true, "aria-describedby": "members-dialog-status" } : {};
  const status: CopyKey | null = removing ? "members.removing" : op?.phase === "failed" ? "members.failed" : op?.phase === "invalid" ? "members.invalid" : null;

  return (
    <div className={`${s.page} ${s.wide}`}>
      <header className={s.usageTop}>
        <button id="members-back" type="button" className={s.secondary} onClick={onBack}>
          <L k="settings.entry" />
        </button>
      </header>
      <main aria-labelledby="members-title">
        <div className={s.usageHeading}>
          <h1 id="members-title" tabIndex={-1} ref={heading}>
            <T k="settings.members" />
          </h1>
        </div>
        <Said id="members-result" said={st.said} />
        {list ? (
          <>
            {offline && (
              <div id="members-offline" className={`${s.notice} ${s.stack}`}>
                <p id="members-offline-message">
                  <T k="common.offline" /> <T k="common.lastKnown" />
                </p>
                <button id="members-reconnect" type="button" className={s.secondary} aria-describedby="members-offline-message" onClick={reconnect}>
                  <L k="members.reconnect" />
                </button>
              </div>
            )}
            <div className={s.membersLayout}>
              <Usage id="members" snap={snap} offline={offline}>
                <button id="members-invites" type="button" className={s.secondary} onClick={onInvites}>
                  <L k="members.invites" />
                </button>
              </Usage>
              <section className={s.panel} aria-labelledby="members-list">
                <h2 id="members-list" tabIndex={-1}>
                  <T k="members.list" />
                </h2>
                {snap.accounts.length ? (
                  <>
                    <button
                      id="members-all"
                      type="button"
                      className={`${s.secondary} ${s.danger}`}
                      {...blocked}
                      onClick={() =>
                        confirm(
                          snap.accounts.map((a) => a.user_id),
                          "members-all",
                        )
                      }
                    >
                      <L k="members.removeAll" />
                    </button>
                    <ul id="members-records" className={s.records}>
                      {snap.accounts.map((a) => {
                        const id = a.user_id;
                        return (
                          <li key={id} id={`members-row-${id}`} className={s.record}>
                            <dl className={s.recordFields}>
                              <div>
                                <dt>
                                  <T k="members.name" />
                                </dt>
                                <dd id={`members-name-${id}`}>{a.display_name === null ? <T k="members.noName" /> : <bdi>{a.display_name}</bdi>}</dd>
                              </div>
                              <div>
                                <dt>
                                  <T k="members.date" />
                                </dt>
                                <dd id={`members-date-${id}`}>
                                  <When iso={a.created_at} zone={zone} />
                                </dd>
                              </div>
                            </dl>
                            <button
                              id={`members-remove-${id}`}
                              type="button"
                              className={`${s.secondary} ${s.danger}`}
                              aria-labelledby={`members-remove-${id} members-name-${id} members-date-${id}`}
                              {...blocked}
                              onClick={() => confirm([id], `members-remove-${id}`)}
                            >
                              <L k="members.remove" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                ) : (
                  <p id="members-empty">
                    <T k="members.empty" />
                  </p>
                )}
              </section>
            </div>
          </>
        ) : (
          <Unavailable id="members" screen={st.screen} offline={offline} onRetry={() => void read(false, ["members-list"])} onSetup={onSetup} />
        )}
        <dialog
          id="members-dialog"
          ref={dialogRef}
          className={s.dialog}
          aria-labelledby="members-dialog-title"
          aria-describedby="members-consequences members-dialog-status"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          {op && (
            <div className={s.stack}>
              <h2 id="members-dialog-title">
                {!op.row ? (
                  <T k="members.confirmAll" vars={{ count: op.ids.length }} />
                ) : op.row.display_name === null ? (
                  <T k="members.confirmUnnamed" />
                ) : (
                  <T k="members.confirmOne" vars={{ name: op.row.display_name }} />
                )}
              </h2>
              {op.row && op.row.display_name === null && (
                <p id="members-dialog-date" className={s.small}>
                  <T k="members.date" /> · <When iso={op.row.created_at} zone={zone} />
                </p>
              )}
              <div id="members-consequences" className={s.stack}>
                <p>
                  <T k={op.row ? "members.effectOne" : "members.effectAll"} />
                </p>
                <p>
                  <T k="members.wishes" />
                </p>
                <p>
                  <T k="members.link" />
                </p>
              </div>
              <p id="members-dialog-status" role="status" aria-live="polite" aria-atomic="true" className={removing ? s.small : s.error}>
                {status && <T k={status} />}
              </p>
              <div className={s.usageActions}>
                <button id="members-cancel" type="button" className={s.secondary} {...busy} onClick={close}>
                  <L k="content.cancel" />
                </button>
                <button id="members-submit" type="button" className={`${s.secondary} ${s.danger}`} {...busy} onClick={() => void submit()}>
                  <L
                    k={op.phase === "invalid" ? "members.reload" : op.phase === "failed" ? "common.tryAgain" : op.row ? "members.remove" : "members.removeAll"}
                  />
                </button>
              </div>
            </div>
          )}
        </dialog>
      </main>
    </div>
  );
}
