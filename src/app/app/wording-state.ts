import { checkWording, clean, type KeyRules, type WordingRule } from "@/lib/wording";
import type { CopyKey } from "./copy";

// O18 Wording's rules (editable wording §4; the approved board's logic, `.design/wording/wording.js`, ported). Each
// transition copies the state it is given, changes the copy and returns it, so the screen keeps its latest state in a
// ref for the save queue and draws the same object.
export type Lang = "en" | "vi";
export const LANGS: readonly Lang[] = ["en", "vi"];
export type KeyRow = KeyRules & { key: string; group: string; example: Record<Lang, string> };
type FieldRead = { draft: string | null; published: string | null; version: number };
export type Copy = {
  draft_rev: number; published_rev: number; published_at: string | null; default_lang: Lang; label_a: string; label_b: string;
  keys: KeyRow[]; fields: Record<string, Record<Lang, FieldRead>>;
};
export type SavedRow = { key: string; lang: Lang; draft: string | null; version: number };
export type SaveBody = { saved?: { base_rev: number; draft_rev: number; rows: SavedRow[] }; error?: string; rows?: SavedRow[]; key?: string; lang?: Lang; rule?: WordingRule };
export type Published = { published_rev: number; published_at: string; languages: Lang[] };
export type View = "loading" | "editor" | "error" | "401" | "403" | "setup";
// published and failed are the last Publish's feedback, cleared by the next edit.
export type PublishState = "" | "busy" | "published" | "failed" | "conflict" | "default_incomplete";
export type Edits = Record<string, string>;
export type Ed = {
  view: View;
  keys: KeyRow[];
  input: Edits; // what each field shows
  saved: Edits; // the draft the server holds as far as this screen knows ("" when empty)
  published: Record<string, string | null>;
  versions: Record<string, number>;
  errors: Record<string, WordingRule | null>;
  status: Record<string, "saved" | "failed">;
  conflicts: Record<string, SavedRow>; // the other session's saved text, compared before anything is written
  pending: string[]; // the fields of the save in flight
  sentRaw: Edits; // the text that save sent
  draftRev: number;
  publishedRev: number;
  languages: Lang[];
  defaultLang: Lang;
  labelA: string;
  labelB: string;
  publish: PublishState;
  needsReload: boolean; // a save from elsewhere was seen: read again before Publish
  dialog: "" | "compare" | "confirm" | "leave";
  empty: boolean; // Show empty fields only
  missingLang: Lang | null; // that filter narrowed to one language (?lang, default_incomplete)
  groups: string[]; // the open groups
  lang: Lang; // the preview language
  theme: string; // the preview theme
  key: string; // the preview location
};

export const initial = (lang: Lang = "en"): Ed => ({
  view: "loading", keys: [], input: {}, saved: {}, published: {}, versions: {}, errors: {}, status: {}, conflicts: {}, pending: [],
  sentRaw: {}, draftRev: 0, publishedRev: 0, languages: [], defaultLang: "en", labelA: "", labelB: "", publish: "",
  needsReload: false, dialog: "", empty: false, missingLang: null, groups: ["home"], lang, theme: "a_dreamy", key: "",
});
export const clone = (e: Ed): Ed => ({
  ...e, input: { ...e.input }, saved: { ...e.saved }, published: { ...e.published }, versions: { ...e.versions },
  errors: { ...e.errors }, status: { ...e.status }, conflicts: { ...e.conflicts }, pending: [...e.pending], sentRaw: { ...e.sentRaw },
  languages: [...e.languages], groups: [...e.groups],
});

export const fieldId = (key: string, lang: Lang) => `${key}-${lang}`;
export const langOf = (id: string) => id.slice(-2) as Lang;
export const keyOf = (id: string) => id.slice(0, -3);
export const rowOf = (e: Ed, id: string) => e.keys.find((k) => k.key === keyOf(id))!;
export const allIds = (e: Ed) => e.keys.flatMap((k) => LANGS.map((l) => fieldId(k.key, l)));
export const other = (lang: Lang): Lang => (lang === "en" ? "vi" : "en");
const stored = (text: string) => clean(text) || null;
export const dirty = (e: Ed, id: string) => e.input[id] !== e.saved[id];
export const savedCount = (e: Ed, map: Record<string, string | null>, lang: Lang) => e.keys.filter((k) => map[fieldId(k.key, lang)]).length;
export const complete = (e: Ed, map: Record<string, string | null>, lang: Lang) => savedCount(e, map, lang) === e.keys.length;
export const hasUnsaved = (e: Ed) =>
  e.pending.length > 0 || Object.keys(e.conflicts).length > 0 || allIds(e).some((id) => dirty(e, id) || !!e.errors[id] || e.status[id] === "failed");
export const showField = (e: Ed, id: string) =>
  dirty(e, id) || e.pending.includes(id) || !!e.conflicts[id] ||
  ((!e.empty || !clean(e.input[id] ?? "")) && (!e.missingLang || langOf(id) === e.missingLang));

// Why Publish waits, or null when it may go.
export function publishReason(e: Ed, offline: boolean): CopyKey | null {
  if (offline) return "wording.offlineHold";
  if (e.publish === "conflict" || e.needsReload) return "wording.publishConflict";
  if (e.publish === "busy") return "finish.busy";
  if (hasUnsaved(e)) return "wording.finishEdits";
  if (!complete(e, e.saved, e.defaultLang)) return "wording.needDefault";
  if (e.draftRev === e.publishedRev) return "wording.already";
  return null;
}

// A full read: newly saved drafts show, a local edit stays, and an edit over a field saved elsewhere since is compared.
export function applyRead(prev: Ed, copy: Copy): Ed {
  const e = clone(prev);
  e.view = "editor";
  e.keys = copy.keys;
  e.needsReload = false;
  for (const { key } of copy.keys) {
    for (const lang of LANGS) {
      const id = fieldId(key, lang);
      const { draft, published, version } = copy.fields[key][lang];
      e.published[id] = published;
      if (e.input[id] === undefined || !dirty(e, id) || stored(e.input[id]) === draft) e.input[id] = draft ?? "";
      else if (version !== e.versions[id]) {
        e.conflicts[id] = { key, lang, draft, version };
        continue;
      }
      delete e.conflicts[id];
      e.saved[id] = draft ?? "";
      if (!dirty(e, id)) {
        delete e.errors[id];
        if (e.status[id] === "failed") delete e.status[id];
      }
      e.versions[id] = version;
    }
  }
  e.draftRev = copy.draft_rev;
  e.publishedRev = copy.published_rev;
  e.languages = LANGS.filter((l) => complete(e, e.published, l));
  e.defaultLang = copy.default_lang;
  e.labelA = copy.label_a;
  e.labelB = copy.label_b;
  e.key ||= copy.keys[0]?.key ?? "";
  return e;
}

// A save's answer other than 401, 403 and setup_not_finished (the screen handles those).
export function applySave(prev: Ed, status: number, body: SaveBody | null): Ed {
  const e = clone(prev);
  if (status === 400 && body?.error === "invalid" && body.key && body.lang && body.rule) {
    const id = fieldId(body.key, body.lang);
    if (e.sentRaw[id] === e.input[id]) e.errors[id] = body.rule;
  } else if (status === 409 && body?.error === "conflict" && Array.isArray(body.rows)) {
    e.needsReload = true;
    for (const row of body.rows) e.conflicts[fieldId(row.key, row.lang)] = row;
  } else if (status === 200 && Array.isArray(body?.saved?.rows)) {
    const { base_rev, draft_rev, rows } = body.saved;
    e.needsReload ||= base_rev !== e.draftRev;
    e.draftRev = draft_rev;
    for (const { key, lang, draft, version } of rows) {
      const id = fieldId(key, lang);
      e.versions[id] = version;
      e.saved[id] = draft ?? "";
      if (e.input[id] === e.sentRaw[id]) e.input[id] = e.saved[id];
      if (dirty(e, id)) delete e.status[id];
      else {
        delete e.errors[id];
        e.status[id] = "saved";
      }
    }
  } else for (const id of e.pending) e.status[id] = "failed";
  e.pending = [];
  if (e.publish === "default_incomplete" && complete(e, e.saved, e.defaultLang)) e.publish = "";
  return e;
}

export function clearPublishResult(e: Ed) {
  if (e.publish === "published" || e.publish === "failed") e.publish = "";
}

export function changeText(prev: Ed, id: string, text: string): Ed {
  const e = clone(prev);
  clearPublishResult(e);
  e.input[id] = text;
  delete e.status[id];
  e.errors[id] = checkWording(text, rowOf(e, id));
  return e;
}

// Use saved takes the other session's text; Keep mine keeps the field and saves it against the returned version.
export function resolve(prev: Ed, id: string, keep: boolean): Ed {
  const e = clone(prev);
  const row = e.conflicts[id];
  e.saved[id] = row.draft ?? "";
  e.versions[id] = row.version;
  delete e.conflicts[id];
  if (!keep) {
    e.input[id] = row.draft ?? "";
    e.errors[id] = null;
    delete e.status[id];
  }
  if (!Object.keys(e.conflicts).length) e.dialog = "";
  const group = rowOf(e, id).group;
  if (!e.dialog && !e.groups.includes(group)) e.groups.push(group);
  return e;
}

// Show the empty fields of one language, their groups open; the first of them, if any, to focus.
export function showMissing(prev: Ed, lang: Lang): [Ed, string | undefined] {
  const e = clone(prev);
  const missing = allIds(e).filter((id) => langOf(id) === lang && !e.saved[id]);
  e.empty = true;
  e.missingLang = missing.length ? lang : null;
  for (const id of missing) if (!e.groups.includes(rowOf(e, id).group)) e.groups.push(rowOf(e, id).group);
  return [e, missing[0]];
}
