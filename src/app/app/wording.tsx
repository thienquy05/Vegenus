"use client";
import { useEffect, useRef, useState, type ClipboardEvent, type FocusEvent, type ReactNode } from "react";
import { THEMES } from "@/lib/setup";
import { checkWording, clean, wordingLength, type WordingRule } from "@/lib/wording";
import { COPY, type CopyKey } from "./copy";
import { L, T, post } from "./parts";
import {
  LANGS, allIds, applyRead, applySave, changeText, clearPublishResult, clone, complete, dirty, fieldId, hasUnsaved, initial, keyOf,
  langOf, other, publishReason, resolve, rowOf, savedCount, showField, showMissing,
  type Copy, type Ed, type Edits, type KeyRow, type Lang, type Published, type SaveBody, type View,
} from "./wording-state";
import s from "./owner.module.css";
// The guest preview wears each theme's own tokens (owner UI §2 O18).
import "../../../themes/a_dreamy/tokens.css";
import "../../../themes/b_cosmic/tokens.css";
import "../../../themes/c_cozy/tokens.css";
import "../../../themes/d_elegant/tokens.css";

// O18 Wording (editable wording §4; owner UI §2; `.design/wording/`, CHECKS "Interaction decisions"): every wording
// field in both languages, saved per field as a draft (on leaving the field and its own controls, or Enter; Use
// example, Clear and Use all examples at once), one save in flight with later edits queued, conflicts compared and
// never overwritten, and one Publish naming the draft revision this screen last read. The rules live in
// ./wording-state; this file draws them, runs the reads and saves, and moves focus.

const GROUP_KEY: Record<string, CopyKey> = {
  home: "sections.home", memories: "sections.memories", together: "sections.together", wishes: "sections.guestbook",
  tour: "wording.tour", updates: "wording.updates", page: "wording.page", email: "wording.email",
};
const LANG_KEY: Record<Lang, CopyKey> = { en: "wording.english", vi: "wording.vietnamese" };
const RECOVERY: Partial<Record<View, string>> = { "401": "wording-signin", "403": "wording-logout", setup: "wording-setup", error: "wording-retry" };
// How each key sits in the guest preview (the board's slots).
const SLOTS: Record<string, string> = {
  "home.greeting": "greeting", "home.days": "days", "home.photoHint": "hint", "home.scrollCue": "hint", "together.search": "placeholder",
  "wishes.button": "button", "wishes.namePlaceholder": "placeholder", "wishes.messagePlaceholder": "placeholder", "wishes.sent": "heading",
  "wishes.back": "button", "page.title": "metadata", "page.description": "metadata", "email.greeting": "metadata",
};
const TOKEN = /\{([a-z_]+)\}/;
// What sticks out below the sticky strip still counts as covered (the board's 4 px).
const STRIP_SLACK = 4;

const plain = (k: CopyKey, lang: Lang) => COPY[k][lang === "en" ? 0 : 1];
const labelKey = (key: string) => (`wording.${key}` in COPY ? (`wording.${key}` as CopyKey) : null);
const Label = ({ k }: { k: string }) => {
  const key = labelKey(k);
  return key ? <T k={key} /> : <>{k}</>;
};
const errorKey = (row: KeyRow, text: string, rule: WordingRule): CopyKey =>
  rule === "too_long" && wordingLength(text) <= row.max ? "wording.tooDense" : (`wording.${rule}` as CopyKey);
const statusOf = (e: Ed, id: string): CopyKey | null =>
  e.pending.includes(id) ? "save.busy" : e.conflicts[id] ? "wording.saveConflict" : e.status[id] === "saved" ? "wording.saved"
    : e.status[id] === "failed" ? "state.write" : dirty(e, id) ? "wording.pending" : null;
const blockedView = (status: number, body: { error?: string } | null): View | null =>
  status === 401 ? "401" : status === 403 ? "403" : status === 409 && body?.error === "setup_not_finished" ? "setup" : null;
const isCopy = (c: unknown): c is Copy => {
  const x = c as Copy | null;
  return !!x && typeof x.draft_rev === "number" && typeof x.published_rev === "number" && Array.isArray(x.keys) && !!x.fields
    && x.keys.every((k) => LANGS.every((l) => typeof x.fields[k.key]?.[l]?.version === "number"));
};

// Tokens drawn as locked text filled from the read (sample numbers for the counter and counts).
function Filled({ text, e }: { text: string; e: Ed }) {
  const values: Record<string, string> = { days: "128", count: "3", partner_a: e.labelA, partner_b: e.labelB, owner: `${e.labelA} & ${e.labelB}` };
  return (
    <>
      {text.split(TOKEN).map((part, i) =>
        i % 2 === 0 ? part : Object.hasOwn(values, part) ? <span key={i} className={s.wLocked} data-token={part}>{values[part]}</span> : `{${part}}`,
      )}
    </>
  );
}

// The guest preview of one location, in the preview language, from the current edits.
function sample(e: Ed, key: string): ReactNode {
  const lang = e.lang;
  const row = e.keys.find((k) => k.key === key);
  if (!row) return null;
  const has = (field: string) => e.keys.some((k) => k.key === field);
  const render = (field: string) => {
    if (!has(field)) return null;
    const value = clean(e.input[fieldId(field, lang)] ?? "");
    const slot = SLOTS[field] ?? (field.endsWith(".title") ? "heading" : "body");
    const Tag = slot === "heading" ? "h3" : "p";
    return (
      <Tag key={field} data-slot={slot}>
        {value ? <Filled text={value} e={e} /> : <i>{plain("wording.previewMissing", lang)}</i>}
      </Tag>
    );
  };
  const title = `${e.labelA} & ${e.labelB}`;
  if (row.group === "home")
    return (
      <>
        {render("home.greeting")}
        <h3>{title}</h3>
        {render("home.days")}
        {(key === "home.photoHint" || key === "home.scrollCue") && render(key)}
      </>
    );
  if (key === "page.title")
    return (
      <div className={s.wFrame}>
        <span>{plain("wording.browserTab", lang)}</span>
        {render(key)}
      </div>
    );
  if (key === "page.description")
    return (
      <div className={s.wFrame}>
        <h3>{title}</h3>
        {render(key)}
      </div>
    );
  if (key === "email.greeting")
    return (
      <div className={s.wFrame}>
        <h3>{plain("wording.digest", lang)}</h3>
        {render(key)}
      </div>
    );
  if (key.endsWith("Placeholder"))
    return (
      <div className={s.wFrame}>
        <h3>{plain("sections.guestbook", lang)}</h3>
        {render("wishes.namePlaceholder")}
        {render("wishes.messagePlaceholder")}
      </div>
    );
  if (row.group === "tour") {
    const step = key.split(".")[1];
    return (
      <div className={s.wFrame}>
        <small>{step} / 3</small>
        {render(`tour.${step}.title`)}
        {render(`tour.${step}.body`)}
      </div>
    );
  }
  return (
    <>
      <h3>{plain(GROUP_KEY[row.group] ?? "review.wording", lang)}</h3>
      {render(key)}
    </>
  );
}

// The small snippet on each row: where the text shows, then the text (the frame itself for page, email, tour and hints).
function snippet(e: Ed, row: KeyRow): ReactNode {
  if (["page", "email", "tour"].includes(row.group) || SLOTS[row.key] === "placeholder") return sample(e, row.key);
  const value = clean(e.input[fieldId(row.key, e.lang)] ?? "");
  const where = labelKey(row.key);
  return (
    <>
      {where && <strong>{plain(where, e.lang)}</strong>} · {value ? <Filled text={value} e={e} /> : plain("wording.previewMissing", e.lang)}
    </>
  );
}

export function WordingView({ offline, lang, onBack, onSetup }: { offline: boolean; lang?: Lang; onBack: () => void; onSetup: () => void }) {
  const [ed, setEd] = useState<Ed>(() => initial(lang));
  const [previewOpen, setPreviewOpen] = useState(false);
  const latest = useRef(ed); // the state the queue and the replies build on, ahead of the render
  const queue = useRef<Edits[]>([]); // edits made while a save runs, sent in order once it answers
  const opener = useRef("wording-title"); // the control a dialog returns focus to
  const focusNext = useRef<string[] | null>(null);
  const offlineNow = useRef(offline);
  const reads = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const commit = (next: Ed) => {
    latest.current = next;
    setEd(next);
  };
  const focus = (...ids: string[]) => (focusNext.current = ids);
  // Opened at /app/wording (the new-tab link): Back draws Settings in this document, so the address goes back to /app
  // and a reload does not reopen O18.
  const leave = () => {
    if (location.pathname === "/app/wording") history.replaceState(null, "", "/app");
    onBack();
  };

  // A 401, 403 or setup answer replaces the editor; the queue goes, edits stay in memory for the read after signing in,
  // and the fields sent or queued come back Not saved with their own Try again (never replayed: the account may differ).
  const stop = (view: View) => {
    const e = latest.current;
    const unsent = [...e.pending, ...queue.current.flatMap((q) => Object.keys(q))];
    queue.current = [];
    if (view === "403") commit({ ...initial(e.lang), view });
    else {
      const status = { ...e.status };
      for (const id of unsent) status[id] = "failed";
      commit({ ...e, view, dialog: "", pending: [], status, publish: e.publish === "busy" ? "" : e.publish });
    }
    focus(RECOVERY[view]!);
  };
  // soft: a failed read keeps the editor (after Publish); otherwise it shows Couldn't load with Try again.
  const read = async (soft = false) => {
    const n = ++reads.current;
    const r = await post<{ copy?: unknown; error?: string }>("/api/owner/copy/get", {});
    if (n !== reads.current) return false;
    const view = blockedView(r.status, r.body);
    if (view) return stop(view), false;
    const copy = r.body?.copy;
    if (r.status !== 200 || !isCopy(copy)) {
      if (!soft) {
        commit({ ...latest.current, view: "error", dialog: "", publish: "" });
        focus("wording-retry");
      }
      return false;
    }
    const next = applyRead(latest.current, copy);
    queue.current = queue.current.filter((edits) => !Object.keys(edits).some((id) => next.conflicts[id]));
    commit(next);
    return true;
  };
  const missing = (l: Lang) => {
    const [next, first] = showMissing(latest.current, l);
    commit(next);
    focus(...(first ? [first] : []), "wording-title");
  };

  useEffect(() => {
    heading.current?.focus();
    void read().then((ok) => {
      setPreviewOpen(matchMedia("(min-width: 701px)").matches); // beside the form from tablet up; after it on phones
      if (!ok) return;
      const e = latest.current;
      commit({ ...e, lang: lang ?? e.defaultLang });
      if (lang && allIds(e).some((id) => langOf(id) === lang && !e.saved[id])) missing(lang);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    offlineNow.current = offline;
  }, [offline]);
  // From tablet width up the preview sits beside the form with no summary to open it, so it stays open there.
  useEffect(() => {
    const wide = matchMedia("(min-width: 701px)");
    const follow = () => wide.matches && setPreviewOpen(true);
    wide.addEventListener("change", follow);
    return () => wide.removeEventListener("change", follow);
  }, []);
  // Before the focus plan below, so closing a dialog cannot hand focus back to where it opened.
  useEffect(() => {
    const d = dialogRef.current;
    if (ed.dialog && d && !d.open) {
      d.showModal();
      document.getElementById(ed.dialog === "compare" ? "wording-dialog-title" : "wording-dialog-cancel")?.focus();
    }
    if (!ed.dialog && d?.open) d.close();
  }, [ed.dialog]);
  useEffect(() => {
    const ids = focusNext.current;
    if (!ids) return;
    focusNext.current = null;
    ids.map((id) => document.getElementById(id)).find((el) => el?.getClientRects().length)?.focus();
  });
  // Browser Back, reload and closing ask while anything is unsaved or a Publish runs.
  const guard = hasUnsaved(ed) || ed.publish === "busy";
  useEffect(() => {
    if (!guard) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [guard]);

  const drain = () => {
    const ready = () => latest.current.view === "editor" && !latest.current.pending.length && !latest.current.dialog;
    while (queue.current.length && ready()) void send(queue.current.shift()!);
  };
  const send = async (edits: Edits) => {
    const ids = Object.keys(edits);
    const before = latest.current;
    if (ids.some((id) => before.conflicts[id])) return;
    const e = clone(before);
    clearPublishResult(e);
    e.pending = ids;
    e.sentRaw = edits;
    commit(e);
    const changes = ids.map((id) => ({ key: keyOf(id), lang: langOf(id), text: edits[id], version: e.versions[id] }));
    const r = await post<SaveBody>("/api/owner/copy", { changes });
    const view = blockedView(r.status, r.body);
    if (view) return stop(view);
    const next = applySave(latest.current, r.status, r.body);
    // A conflict discards any queued batch holding a conflicted field (batches are all or nothing); its other edits
    // stay in their fields, unsaved, for an explicit retry.
    queue.current = queue.current.filter((q) => !Object.keys(q).some((id) => next.conflicts[id]));
    if (r.status === 409 && r.body?.error === "conflict" && next.dialog !== "leave") {
      next.dialog = "compare";
      opener.current = "wording-compare";
    }
    commit(next);
    drain();
  };
  // values: the replacement Use example, Clear or Use all examples puts in the fields at the click.
  const save = (ids: string[], values?: (id: string) => string) => {
    let e = latest.current;
    if (e.view !== "editor" || e.publish === "busy") return;
    // A replacement (Use all examples) leaves out a field with an open conflict; a typed save of one waits for its compare.
    if (values) ids = ids.filter((id) => !e.conflicts[id]);
    else if (ids.some((id) => e.conflicts[id])) return;
    if (offlineNow.current) {
      // Kept and marked Not saved, with a Try again for when the connection returns.
      if (values) return;
      const next = clone(e);
      for (const id of ids) if (dirty(next, id) && !next.errors[id]) next.status[id] = "failed";
      return commit(next);
    }
    const queued = (id: string) => queue.current.findLast((q) => Object.hasOwn(q, id))?.[id];
    const previous = (id: string) => queued(id) ?? (e.pending.includes(id) ? e.sentRaw[id] : e.saved[id]);
    if (values) {
      e = clone(e);
      clearPublishResult(e);
      for (const id of ids) {
        e.input[id] = values(id);
        e.errors[id] = checkWording(e.input[id], rowOf(e, id));
        delete e.status[id];
      }
      commit(e);
    }
    const todo = ids.filter((id) => (e.pending.length ? previous(id) !== e.input[id] : dirty(e, id) || e.status[id] === "failed"));
    if (!todo.length || todo.some((id) => checkWording(e.input[id], rowOf(e, id)))) return;
    const edits = Object.fromEntries(todo.map((id) => [id, e.input[id]]));
    if (e.pending.length) queue.current.push(edits);
    else void send(edits);
  };
  const change = (id: string, text: string) => commit(changeText(latest.current, id, text));
  const choose = (id: string, keep: boolean) => {
    const e = latest.current;
    if (!e.conflicts[id] || (keep && (offline || e.pending.length))) return;
    const next = resolve(e, id, keep);
    commit(next);
    if (keep) save([id], () => next.input[id]);
    if (!next.dialog) focus(id, "wording-filter");
    drain();
  };
  const close = () => {
    commit({ ...latest.current, dialog: "" });
    focus(opener.current, "wording-title");
    drain();
  };
  const openDialog = (dialog: Ed["dialog"], from: string) => {
    opener.current = from;
    commit({ ...latest.current, dialog });
  };

  const publish = async () => {
    const before = latest.current;
    if (publishReason(before, offline)) return;
    opener.current = "wording-publish";
    commit({ ...before, dialog: "", publish: "busy" });
    const r = await post<{ published?: Published; error?: string }>("/api/owner/copy/publish", { expected_draft_rev: before.draftRev });
    const view = blockedView(r.status, r.body);
    if (view) return stop(view);
    const refused = r.status === 409 ? r.body?.error : undefined;
    if (r.status === 200 && r.body?.published) {
      const { published_rev, languages } = r.body.published;
      const fresh = await read(true); // publishing moved the field versions: take them before the next save
      if (latest.current.view !== "editor") return;
      commit({ ...latest.current, publish: "published", publishedRev: published_rev, languages, needsReload: latest.current.needsReload || !fresh });
      focus("wording-title");
    } else if (refused === "conflict") {
      commit({ ...latest.current, publish: "conflict" });
      focus("wording-reload");
    } else if (refused === "default_incomplete") {
      commit({ ...latest.current, publish: "default_incomplete" });
      await read(true);
      if (latest.current.view === "editor") missing(latest.current.defaultLang);
    } else {
      commit({ ...latest.current, publish: "failed" });
      focus("wording-title");
    }
  };
  const onPublish = () => {
    const e = latest.current;
    if (publishReason(e, offline)) return;
    if (complete(e, e.saved, other(e.defaultLang))) void publish();
    else openDialog("confirm", "wording-publish");
  };
  const reload = async () => {
    if (offline || latest.current.pending.length) return;
    if (!(await read())) return;
    const e = latest.current;
    const compare = Object.keys(e.conflicts).length > 0;
    opener.current = "wording-compare";
    commit({ ...e, publish: "", dialog: compare ? "compare" : "" });
    if (!compare) focus("wording-title");
  };
  const retry = () => {
    if (offline) return;
    commit({ ...latest.current, view: "loading" });
    heading.current?.focus();
    void read().then((ok) => ok && focus("wording-title"));
  };
  const back = () => {
    const e = latest.current;
    if (!hasUnsaved(e) && e.publish !== "busy") return leave();
    openDialog("leave", "wording-back");
  };
  const toggleGroup = (group: string, open: boolean) => {
    const e = latest.current;
    if (e.groups.includes(group) === open) return;
    commit({ ...e, groups: open ? [...e.groups, group] : e.groups.filter((g) => g !== group) });
  };

  // Focus under the sticky strip scrolls into view; a field's focus moves the preview to its location.
  const onFocusIn = (event: FocusEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    const strip = document.getElementById("wording-strip");
    if (strip && !target.closest("dialog")) {
      const band = strip.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (band.top <= 1 && box.top < band.bottom + STRIP_SLACK && box.bottom > band.top) target.scrollIntoView({ block: "center" });
    }
    const e = latest.current;
    if (target.id in e.input && keyOf(target.id) !== e.key) commit({ ...e, key: keyOf(target.id) });
  };
  // Leaving a field and its own controls saves it, except towards Back or a comparison (they ask or show first).
  const onLeave = (id: string) => (event: FocusEvent<HTMLDivElement>) => {
    const to = event.relatedTarget as HTMLElement | null;
    if (event.currentTarget.contains(to) || to?.closest("#wording-back, [data-compare], dialog")) return;
    const e = latest.current;
    if (!e.errors[id] && e.status[id] !== "failed") save([id]);
  };
  // A pasted line break would be dropped by the browser without a word; keep it so its error shows.
  const onPaste = (id: string) => (event: ClipboardEvent<HTMLInputElement>) => {
    const raw = event.clipboardData.getData("text");
    const input = event.currentTarget;
    if (!/[\r\n]/.test(raw) || input.readOnly) return;
    event.preventDefault();
    change(id, input.value.slice(0, input.selectionStart ?? 0) + raw + input.value.slice(input.selectionEnd ?? input.value.length));
  };
  const insert = (id: string, token: string) => {
    const input = document.getElementById(id) as HTMLInputElement;
    input.setRangeText(`{${token}}`, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
    change(id, input.value);
    input.focus();
  };

  const e = ed;
  const editor = e.view === "editor";
  const reason = editor ? publishReason(e, offline) : null;
  const conflicted = Object.keys(e.conflicts);
  const rowShown = (row: KeyRow) => LANGS.some((l) => showField(e, fieldId(row.key, l)));
  const groups = [...new Set(e.keys.map((k) => k.group))].filter((g) => e.keys.some((k) => k.group === g && rowShown(k)));
  const held = offline || e.publish === "busy";
  const leaveBody: CopyKey = e.pending.length || e.publish === "busy" ? "wording.leavePending" : hasUnsaved(e) ? "settings.leaveUnsaved" : "settings.leaveSaved";

  const bulk = (group: string | null, l: Lang) => {
    const id = `wording-examples-${group ?? "all"}-${l}`;
    const ids = allIds(e).filter((f) => langOf(f) === l && (!group || rowOf(e, f).group === group));
    return (
      <button
        key={id}
        id={id}
        type="button"
        className={s.secondary}
        aria-disabled={held || undefined}
        aria-describedby="wording-replace-help"
        onClick={() => !held && save(ids, (f) => rowOf(latest.current, f).example[langOf(f)])}
      >
        <L k="wording.examples" />
        <span className={s.announcer}>
          {" · "}
          <T k={LANG_KEY[l]} />
          {group && (
            <>
              {" · "}
              <T k={GROUP_KEY[group] ?? "review.wording"} />
            </>
          )}
        </span>
      </button>
    );
  };
  const field = (row: KeyRow, l: Lang) => {
    const id = fieldId(row.key, l);
    const text = e.input[id] ?? "";
    const rule = e.errors[id];
    const status = statusOf(e, id);
    const locked = e.publish === "busy" || !!e.conflicts[id];
    const blocked = offline || locked;
    const token = `{${row.required[0]}}`;
    return (
      <div key={l} className={s.wField} data-field={id} hidden={!showField(e, id)} onBlur={onLeave(id)}>
        <label htmlFor={id}>
          <T k={LANG_KEY[l]} />
          <span className={s.announcer}>
            {" · "}
            <Label k={row.key} />
          </span>
        </label>
        <input
          id={id}
          type="text"
          autoComplete="off"
          lang={l}
          className={s.input}
          value={text}
          placeholder={row.example[l]}
          readOnly={locked}
          aria-invalid={!!rule}
          aria-describedby={`${id}-count ${id}-error ${id}-status`}
          onChange={(event) => change(id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            save([id]);
          }}
          onPaste={onPaste(id)}
        />
        <small id={`${id}-count`} className={rule === "too_long" ? s.error : s.small}>
          <T k="wording.count" vars={{ n: wordingLength(text), cap: row.max }} />
        </small>
        <p id={`${id}-error`} className={s.error} aria-live="polite" aria-atomic="true">
          {rule && <T k={errorKey(row, text, rule)} vars={{ cap: row.max, token }} />}
        </p>
        <p id={`${id}-status`} role="status" className={s.small}>
          {status && <T k={status} />}
        </p>
        {row.required.length > 0 && (
          <p className={s.small}>
            <T k="wording.requiredToken" vars={{ token }} />
          </p>
        )}
        <div className={s.wActions}>
          {row.allowed.map((t) => (
            <button
              key={t}
              id={`${id}-token-${t}`}
              type="button"
              className={s.secondary}
              aria-disabled={locked || undefined}
              aria-labelledby={`${id}-insert-${t}`}
              onClick={() => !locked && insert(id, t)}
            >
              {`{${t}}`}
              <span id={`${id}-insert-${t}`} className={s.announcer}>
                <T k="wording.insert" vars={{ token: `{${t}}` }} />
              </span>
            </button>
          ))}
          <button id={`${id}-example`} type="button" className={s.secondary} aria-disabled={blocked || undefined} onClick={() => !blocked && save([id], () => row.example[l])}>
            <L k="wording.useExample" />
          </button>
          <button id={`${id}-clear`} type="button" className={s.secondary} aria-disabled={blocked || undefined} onClick={() => !blocked && save([id], () => "")}>
            <L k="wording.clear" />
          </button>
          {e.conflicts[id] ? (
            <button id={`${id}-compare`} type="button" className={s.secondary} data-compare="" onClick={() => openDialog("compare", `${id}-compare`)}>
              <L k="wording.saveConflict" />
            </button>
          ) : (
            status === "state.write" && (
              <button id={`${id}-retry`} type="button" className={s.secondary} aria-disabled={blocked || undefined} onClick={() => !blocked && save([id])}>
                <L k="common.tryAgain" />
              </button>
            )
          )}
        </div>
        {/* The whole value, wrapped, while the field has focus: a single-line input cuts long text off. */}
        <p id={`${id}-echo`} className={s.wEcho} lang={l} aria-hidden="true">
          {text}
        </p>
      </div>
    );
  };

  return (
    <div className={`${s.page} ${s.wide}`} onFocus={onFocusIn}>
      <header className={s.usageTop}>
        <button id="wording-back" type="button" className={s.secondary} onClick={back}>
          <L k="settings.entry" />
        </button>
      </header>
      <main aria-labelledby="wording-title">
        <div className={s.usageHeading}>
          <div>
            <h1 id="wording-title" tabIndex={-1} ref={heading}>
              <T k="review.wording" />
            </h1>
            <p className={s.help}>
              <T k="wording.intro" />
            </p>
          </div>
          {editor && (
            <div className={s.wPublish}>
              <button id="wording-publish" type="button" className={s.primary} aria-disabled={!!reason || undefined} aria-describedby="wording-publish-reason" onClick={onPublish}>
                <L k={e.publish === "busy" ? "finish.busy" : "wording.publish"} />
              </button>
              <p id="wording-publish-reason" className={s.small} aria-live="polite">
                {reason && reason !== "finish.busy" && <T k={reason} />}
              </p>
            </div>
          )}
        </div>
        {editor && (
          <>
            <div id="wording-strip" className={s.wStrip} role="status">
              <p id="wording-edit-status">
                <T k={hasUnsaved(e) ? "wording.changes" : "wording.noChanges"} />
              </p>
              <p id="wording-draft-status">
                <T k={e.draftRev !== e.publishedRev ? "wording.draft" : "wording.noDraft"} />
              </p>
            </div>
            <section className={s.panel}>
              <p id="wording-feedback" role="status">
                {e.publish === "published" && <T k="wording.published" />}
                {e.publish === "failed" && <T k="wording.publishFailed" />}
              </p>
              {offline && (
                <p id="wording-offline" className={s.notice}>
                  <T k="wording.offlineHold" />
                </p>
              )}
              {(e.publish === "conflict" || e.needsReload) && (
                <button id="wording-reload" type="button" className={s.secondary} aria-disabled={offline || e.pending.length > 0 || undefined} onClick={() => void reload()}>
                  <L k="wording.reload" />
                </button>
              )}
              {e.publish === "default_incomplete" && (
                <button id="wording-missing" type="button" className={s.secondary} onClick={() => missing(e.defaultLang)}>
                  <L k="wording.showMissing" />
                </button>
              )}
              <div className={s.wProgress}>
                {LANGS.map((l) => (
                  <article key={l} id={`wording-progress-${l}`} className={s.wCard}>
                    <h2>
                      <T k={LANG_KEY[l]} />
                    </h2>
                    <p className={s.small}>
                      <T k="wording.progress" vars={{ n: savedCount(e, e.saved, l), total: e.keys.length }} />
                    </p>
                    <p className={s.small}>
                      <T k={e.languages.includes(l) ? "wording.guestReady" : "wording.guestMissing"} />
                    </p>
                    {l === e.defaultLang && (
                      <p className={s.small}>
                        <T k="language.label" />
                      </p>
                    )}
                    {bulk(null, l)}
                  </article>
                ))}
              </div>
              <p id="wording-replace-help" className={s.small}>
                <T k="wording.replaceHelp" />
              </p>
              <div className={s.usageActions}>
                <button
                  id="wording-filter"
                  type="button"
                  className={s.choice}
                  aria-pressed={e.empty}
                  onClick={() => commit({ ...latest.current, empty: !latest.current.empty, missingLang: null })}
                >
                  <L k="wording.emptyOnly" />
                </button>
                {conflicted.length > 0 && (
                  <button id="wording-compare" type="button" className={s.secondary} data-compare="" onClick={() => openDialog("compare", "wording-compare")}>
                    <L k="wording.saveConflict" />
                  </button>
                )}
              </div>
            </section>
            <div className={s.wLayout}>
              <nav className={s.wJump} aria-labelledby="wording-jump-title">
                <h2 id="wording-jump-title">
                  <T k="wording.jump" />
                </h2>
                {groups.map((g) => (
                  <a
                    key={g}
                    href={`#wording-group-${g}`}
                    onClick={(event) => {
                      event.preventDefault();
                      toggleGroup(g, true);
                      focus(`wording-group-${g}-summary`);
                    }}
                  >
                    <T k={GROUP_KEY[g] ?? "review.wording"} />
                  </a>
                ))}
              </nav>
              <section className={s.wEditor} aria-labelledby="wording-editor-title">
                <h2 id="wording-editor-title">
                  <T k="wording.editor" />
                </h2>
                <p>
                  <T k="wording.saveHelp" />
                </p>
                <p className={s.small}>
                  <T k="wording.publicAfter" />
                </p>
                {groups.map((g) => (
                    <details key={g} id={`wording-group-${g}`} className={s.wGroup} open={e.groups.includes(g)} onToggle={(event) => toggleGroup(g, event.currentTarget.open)}>
                      <summary id={`wording-group-${g}-summary`}>
                        <T k={GROUP_KEY[g] ?? "review.wording"} />
                      </summary>
                      <div className={s.wFields}>
                        <div className={s.wActions}>
                          {LANGS.map((l) => (
                            <div key={l} id={`wording-bulk-${g}-${l}`} className={s.wField}>
                              <strong>
                                <T k={LANG_KEY[l]} />
                              </strong>
                              {bulk(g, l)}
                            </div>
                          ))}
                        </div>
                        {e.keys
                          .filter((row) => row.group === g && rowShown(row))
                          .map((row) => (
                            <article key={row.key} className={s.wRow}>
                              <h3 id={`wording-row-${row.key}`}>
                                <Label k={row.key} />
                              </h3>
                              <div className={s.wSnippet} lang={e.lang}>
                                {snippet(e, row)}
                              </div>
                              <a
                                id={`wording-spot-${row.key}`}
                                href="#wording-preview"
                                className={s.change}
                                aria-labelledby={`wording-spot-${row.key}-label wording-row-${row.key}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  commit({ ...latest.current, key: row.key });
                                  setPreviewOpen(true);
                                  focus("wording-preview-title");
                                }}
                              >
                                <span id={`wording-spot-${row.key}-label`}>
                                  <T k="wording.showPreview" />
                                </span>
                              </a>
                              <div className={s.wLanguages}>{LANGS.map((l) => field(row, l))}</div>
                            </article>
                          ))}
                      </div>
                    </details>
                  ))}
                {!groups.length && (
                  <p>
                    <T k="wording.noEmpty" />
                  </p>
                )}
              </section>
              <details id="wording-preview" className={s.wPreview} open={previewOpen} onToggle={(event) => setPreviewOpen(event.currentTarget.open)}>
                <summary id="wording-preview-summary">
                  <T k="preview.label" />
                </summary>
                <div className={s.stack}>
                  <h2 id="wording-preview-title" tabIndex={-1}>
                    <T k="preview.label" />
                  </h2>
                  <p className={s.small}>
                    <T k="wording.previewHelp" />
                  </p>
                  <div className={s.field}>
                    <label htmlFor="wording-preview-spot">
                      <T k="wording.previewSpot" />
                    </label>
                    <select id="wording-preview-spot" className={s.input} value={e.key} onChange={(event) => commit({ ...latest.current, key: event.target.value })}>
                      {e.keys.map((row) => {
                        const k = labelKey(row.key);
                        return (
                          <option key={row.key} value={row.key}>
                            {k ? COPY[k].join(" / ") : row.key}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div role="group" aria-labelledby="wording-theme-label" className={s.stack}>
                    <p id="wording-theme-label">
                      <T k="preview.theme" />
                    </p>
                    <div className={s.wActions}>
                      {THEMES.map((t) => (
                        <button key={t} id={`wording-theme-${t}`} type="button" className={s.choice} aria-pressed={e.theme === t} onClick={() => commit({ ...latest.current, theme: t })}>
                          <L k={`theme.${t}` as CopyKey} />
                        </button>
                      ))}
                    </div>
                  </div>
                  <div role="group" aria-labelledby="wording-lang-label" className={s.stack}>
                    <p id="wording-lang-label">
                      <T k="preview.language" />
                    </p>
                    <div className={s.wActions}>
                      {LANGS.map((l) => (
                        <button key={l} id={`wording-lang-${l}`} type="button" className={s.choice} aria-pressed={e.lang === l} onClick={() => commit({ ...latest.current, lang: l })}>
                          <L k={LANG_KEY[l]} />
                        </button>
                      ))}
                    </div>
                  </div>
                  <div id="wording-sample" className={s.preview} data-theme={e.theme} lang={e.lang}>
                    {sample(e, e.key)}
                  </div>
                </div>
              </details>
            </div>
          </>
        )}
        {!editor && (
          <section className={s.panel} aria-busy={e.view === "loading" || undefined}>
            {e.view === "loading" && (
              <p>
                <T k="common.loading" />
              </p>
            )}
            {e.view === "setup" && (
              <>
                <p id="wording-setup-message">
                  <T k="visibility.setup" />
                </p>
                <button id="wording-setup" type="button" className={s.secondary} aria-describedby="wording-setup-message" onClick={onSetup}>
                  <L k="visibility.setupLink" />
                </button>
              </>
            )}
            {(e.view === "error" || e.view === "401" || e.view === "403") && (
              <>
                <p id="wording-error" className={s.error}>
                  <T k={e.view === "401" ? "usage.session" : e.view === "403" ? "common.accessLost" : "common.readError"} />
                </p>
                <div className={s.usageActions}>
                  {e.view === "401" && (
                    <a id="wording-signin" className={s.secondary} href="/login?next=%2Fapp" target="_blank" rel="noopener">
                      <L k="content.signin" />
                    </a>
                  )}
                  {e.view === "403" ? (
                    <form method="post" action="/api/owner/logout">
                      <button id="wording-logout" type="submit" className={s.secondary} aria-describedby="wording-error">
                        <L k="dashboard.logout" />
                      </button>
                    </form>
                  ) : (
                    <button id="wording-retry" type="button" className={s.secondary} aria-disabled={offline || undefined} aria-describedby="wording-error" onClick={retry}>
                      <L k="common.tryAgain" />
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        )}
        <dialog
          id="wording-dialog"
          ref={dialogRef}
          className={s.dialog}
          aria-labelledby="wording-dialog-title"
          aria-describedby="wording-dialog-body"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          {e.dialog === "compare" && (
            <div className={s.stack}>
              <h2 id="wording-dialog-title" tabIndex={-1}>
                <T k="wording.compare" />
              </h2>
              <p id="wording-dialog-body">
                <T k="wording.compareHelp" />
              </p>
              {conflicted.map((id) => {
                const row = e.conflicts[id];
                const l = langOf(id);
                return (
                  <article key={id} className={s.stack}>
                    <h3>
                      <T k={LANG_KEY[l]} /> · <Label k={row.key} />
                    </h3>
                    <dl className={s.wCompare}>
                      <div>
                        <dt>
                          <T k="wording.mine" />
                        </dt>
                        <dd id={`${id}-mine`} lang={e.input[id] ? l : undefined}>
                          {e.input[id] || <T k="wording.blank" />}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <T k="wording.theirs" />
                        </dt>
                        <dd id={`${id}-theirs`} lang={row.draft ? l : undefined}>
                          {row.draft ?? <T k="wording.blank" />}
                        </dd>
                      </div>
                    </dl>
                    <div className={s.usageActions}>
                      <button id={`${id}-keep`} type="button" className={s.secondary} aria-disabled={offline || e.pending.length > 0 || undefined} onClick={() => choose(id, true)}>
                        <L k="conflict.keep" />
                      </button>
                      <button id={`${id}-use-saved`} type="button" className={s.secondary} onClick={() => choose(id, false)}>
                        <L k="wording.useSaved" />
                      </button>
                    </div>
                  </article>
                );
              })}
              <button id="wording-dialog-close" type="button" className={s.secondary} onClick={close}>
                <L k="shell.close" />
              </button>
            </div>
          )}
          {(e.dialog === "confirm" || e.dialog === "leave") && (
            <div className={s.stack}>
              <h2 id="wording-dialog-title">
                <T k={e.dialog === "confirm" ? "wording.confirm" : "wording.leaveTitle"} />
              </h2>
              <p id="wording-dialog-body">
                <T k={e.dialog === "leave" ? leaveBody : e.defaultLang === "en" ? "wording.confirmVi" : "wording.confirmEn"} />
              </p>
              <button id="wording-dialog-cancel" type="button" className={s.secondary} onClick={close}>
                <L k={e.dialog === "confirm" ? "content.cancel" : "share.stay"} />
              </button>
              <button
                id="wording-dialog-act"
                type="button"
                className={e.dialog === "confirm" ? s.primary : `${s.secondary} ${s.danger}`}
                onClick={() => (e.dialog === "confirm" ? void publish() : leave())}
              >
                <L k={e.dialog === "confirm" ? "wording.confirmAction" : "settings.leave"} />
              </button>
            </div>
          )}
        </dialog>
      </main>
    </div>
  );
}
