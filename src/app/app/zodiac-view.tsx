"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkName } from "@/lib/setup";
import { canChi, menh } from "@/lib/zodiac/names";
import { ANIMALS, ELEMENT, MENH, MODALITY, SIGNS } from "@/lib/zodiac/reference";
import type { BirthSky } from "@/lib/zodiac/sky";
import { SkyFacts } from "../g/sky";
import type { CopyKey } from "./copy";
import { Announcers, L, T, post } from "./parts";
import s from "./owner.module.css";

// Z1 Zodiac (T3.9b; .design/zodiac boards and CHECKS "Carried to build", design review 1; data model §3.10). Each
// partner saves on its own version; the record is sent only when date, place or time changed, so a label or choice
// save never touches the sealed data. Publish takes both saved versions at once: under 14 dates the dialog needs a
// choice per partner, hiding saves that partner first, and the Publish that follows uses the versions that warned
// (only the hidden slot's advances), so a save elsewhere meanwhile is a conflict, never a publish of unseen values.
// The decrypted date stays in this screen's memory only.
type Slot = 1 | 2;
type Birth = { date: string; time?: string; place?: number };
type Partner = {
  slot: Slot; label: string; version: number | null; birth: Birth | null; unavailable: boolean;
  lunar: { year: number; month: number; day: number; leap: boolean } | null; changed: boolean;
  has_time?: boolean; has_place?: boolean; western_sign?: number | null; moon_sign?: number | null; rising_sign?: number | null;
  vn_year?: number | null; vn_month?: number | null; vn_day?: number | null; vn_hour?: number | null; notes?: string[];
  show_details?: boolean; hide_animal?: boolean; narrowing?: number | null; published_at?: string | null; birth_sky?: BirthSky | null;
};
type Snap = { default_system: "western" | "vietnamese"; published_at: string | null; partners: Partner[] };
type Draft = { label: string; date: string; place: number | null; query: string; time: string; details: boolean; hide: boolean };
type Field = "label" | "date" | "place" | "time";
type SlotState = { draft: Draft; errors: Partial<Record<Field, CopyKey>>; note: CopyKey | null; busy: boolean; request: string | null };
type Place = [number, string, string, string, ...unknown[]]; // id, city, country, region, then coordinates and zone
type Narrow = { kind: "narrow"; partners: { slot: Slot; days: number }[]; versions: Record<Slot, number | null>; choice: Partial<Record<Slot, "consent" | "hide">> };
type Dialog = null | { kind: "remove"; slot: Slot } | { kind: "unpublish" } | Narrow;
type Screen = "loading" | "ready" | "error" | "401" | "403" | "setup";
type Answer = { status: number; body: { zodiac?: Snap; error?: string; reason?: string; partners?: { slot: Slot; days: number }[] } | null };

const FIELDS: Field[] = ["label", "date", "place", "time"];
const NAME_ERROR = { required: "name.required", length: "name.length", characters: "name.characters" } as const;
const QUIET: (CopyKey | null)[] = [null, "save.busy", "visibility.saved", "zodiac.reloaded", "zodiac.removed"];
const pair = (en: string, vi: string) => (
  <>
    <span lang="en">{en}</span> / {vi}
  </>
);
const placeName = (places: Place[] | null, id: number) => {
  const row = places?.find((r) => r[0] === id);
  return row ? `${row[1]}, ${row[3] && row[3] !== row[1] ? `${row[3]}, ` : ""}${row[2]}` : "";
};
const toDraft = (p: Partner): Draft => ({
  label: p.label, date: p.birth?.date ?? "", place: p.birth?.place ?? null, time: p.birth?.time ?? "",
  query: "", details: !!p.show_details, hide: !!p.hide_animal,
});
// The record as the draft has it, or undefined when it is unchanged (or unreadable and not re-entered): keep.
function birthOf(d: Draft, p: Partner): Birth | undefined {
  const b = p.birth;
  if (!b ? d.date === "" : d.date === b.date && d.place === (b.place ?? null) && d.time === (b.time ?? "")) return undefined;
  return { date: d.date, ...(d.place !== null && { place: d.place }), ...(d.time && { time: d.time }) };
}
const dirty = (d: Draft, p: Partner) =>
  d.label !== p.label || d.details !== !!p.show_details || d.hide !== !!p.hide_animal || birthOf(d, p) !== undefined;
const realDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const fold = (v: string) => v.normalize("NFD").replace(/\p{M}|\s/gu, "").toLowerCase().replaceAll("đ", "d");
// Exact city names first, then prefixes, then partial names, then region or country (CHECKS: "ha noi" finds Hanoi).
function matches(places: Place[] | null, query: string) {
  const term = fold(query);
  if (!places || !term) return [];
  const rank = ([, name, country, region]: Place) => {
    const city = fold(name);
    return city === term ? 0 : city.startsWith(term) ? 1 : city.includes(term) ? 2 : fold(`${region}${country}`).includes(term) ? 3 : -1;
  };
  return places.map((row) => [row, rank(row)] as const).filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([row]) => row);
}

export function ZodiacOwnerView({ offline, zone, onBack, onSetup }: { offline: boolean; zone?: string; onBack: () => void; onSetup: () => void }) {
  const [screen, setScreen] = useState<Screen>(offline ? "error" : "loading");
  const [snap, setSnapState] = useState<Snap | null>(null);
  const [slots, setSlots] = useState<Record<Slot, SlotState> | null>(null);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [open, setOpen] = useState<{ slot: Slot; active: number } | null>(null); // the place list showing
  const [pub, setPub] = useState<CopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [system, setSystem] = useState<CopyKey | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [said, setSaid] = useState<CopyKey | null>(null);
  const snapRef = useRef<Snap | null>(null);
  const opener = useRef<string | null>(null);
  const focusNext = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const setSnap = (next: Snap) => setSnapState((snapRef.current = next));
  const partner = (slot: Slot) => snapRef.current!.partners[slot - 1];
  const patchSlot = (slot: Slot, patch: Partial<SlotState>) => setSlots((old) => old && { ...old, [slot]: { ...old[slot], ...patch } });
  // A fresh snapshot: the slots it names get their saved values, the others keep their drafts.
  const adopt = (next: Snap, reset: Slot[]) => {
    setSnap(next);
    setSlots((old) => {
      const fresh = (slot: Slot): SlotState => ({ draft: toDraft(next.partners[slot - 1]), errors: {}, note: null, busy: false, request: null });
      return { 1: !old || reset.includes(1) ? fresh(1) : old[1], 2: !old || reset.includes(2) ? fresh(2) : old[2] };
    });
  };
  // 401, 403 and setup replace the screen; true when handled.
  const stop = (r: Answer) => {
    const next: Screen | null = r.status === 401 ? "401" : r.status === 403 ? "403" : r.status === 409 && r.body?.error === "setup_not_finished" ? "setup" : null;
    if (!next) return false;
    setDialog(null);
    setBusy(false);
    if (next === "403") setSlots(null); // access lost: nothing decrypted stays
    setScreen(next);
    return true;
  };
  const load = async (reset: Slot[] = [1, 2]) => {
    const r = (await post("/api/owner/zodiac/get", {})) as Answer;
    if (stop(r)) return false;
    if (r.status !== 200 || !r.body?.zodiac) {
      if (!snapRef.current) setScreen("error");
      return false;
    }
    adopt(r.body.zodiac, reset);
    setScreen("ready");
    return true;
  };

  const loadPlaces = async () => setPlaces((await import("@/lib/zodiac/places.json")).default as unknown as Place[]);
  useEffect(() => {
    heading.current?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() sets state only after its fetch resolves
    if (!offline) void load();
    // The 125 KB list loads only with this screen, never in the dashboard bundle.
    void loadPlaces();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const d = dialogRef.current;
    if (dialog && d && !d.open) d.showModal();
    if (!dialog && d?.open) d.close();
  }, [dialog]);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    document.getElementById(id)?.focus();
  });
  const closeDialog = () => {
    setDialog(null);
    focusNext.current = opener.current;
  };

  const save = async (slot: Slot) => {
    const st = slots![slot];
    if (st.busy || busy) return;
    const p = partner(slot);
    const d = st.draft;
    const name = checkName(d.label);
    const birth = birthOf(d, p);
    const errors: SlotState["errors"] = {};
    if (name.error) errors.label = NAME_ERROR[name.error];
    if (birth && (!realDay(d.date) || d.date < "1920-01-01" || d.date > new Date().toISOString().slice(0, 10))) errors.date = "zodiac.invalidDate";
    if (d.query.trim() && d.place === null) errors.place = "zodiac.unknownPlace";
    if (d.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)) errors.time = "zodiac.invalidTime";
    else if (d.time && d.place === null) errors.time = "zodiac.timePlace";
    const first = FIELDS.find((f) => errors[f]);
    if (first) {
      patchSlot(slot, { errors, note: null });
      focusNext.current = `zodiac-${slot}-${first}`;
      return;
    }
    const request = st.request ?? crypto.randomUUID();
    patchSlot(slot, { errors: {}, note: "save.busy", busy: true, request });
    const body = { slot, base_version: p.version, label: name.value, show_details: d.details, hide_animal: d.hide, request_id: request, ...(birth && { birth }) };
    const r = (await post("/api/owner/zodiac", body)) as Answer;
    if (stop(r)) return;
    if (r.status === 200 && r.body?.zodiac) {
      adopt(r.body.zodiac, [slot]);
      return patchSlot(slot, { note: "visibility.saved" });
    }
    const error = r.body?.error;
    const fieldErrors: SlotState["errors"] =
      error === "invalid_birth" ? { date: "zodiac.invalidDate" } : error === "invalid_name" ? { label: NAME_ERROR[r.body?.reason as keyof typeof NAME_ERROR] ?? "name.characters" } : {};
    const note: CopyKey | null = Object.keys(fieldErrors).length ? null : error === "conflict" ? "zodiac.conflict" : error === "birth_key_missing" ? "zodiac.keyMissing" : "state.write";
    // Only an unanswered save keeps its request id, so trying again cannot apply it twice.
    patchSlot(slot, { busy: false, note, errors: fieldErrors, request: note === "state.write" ? request : null });
    const firstError = FIELDS.find((f) => fieldErrors[f]);
    if (firstError) focusNext.current = `zodiac-${slot}-${firstError}`;
  };
  const reloadAll = async () => {
    const keep = slots!;
    const clean = ([1, 2] as const).filter((slot) => !dirty(keep[slot].draft, partner(slot)));
    if (await load(clean)) setPub(null);
  };
  const reload = async (slot: Slot) => {
    if (await load([])) patchSlot(slot, { note: "zodiac.reloaded" });
  };

  // Publish (or its confirmation after the dialog): versions are the ones that warned, consent the slots agreed.
  const publish = async (versions: Record<Slot, number | null>, consent: Slot[]) => {
    setBusy(true);
    setPub("zodiac.publishing");
    const r = (await post("/api/owner/zodiac/publish", { versions, consent, request_id: crypto.randomUUID() })) as Answer;
    if (stop(r)) return;
    if (r.status === 200 && r.body?.zodiac) {
      setBusy(false);
      adopt(r.body.zodiac, []);
      setPub(null);
      return setSaid("zodiac.published");
    }
    if (r.body?.error === "narrowing" && r.body.partners) {
      // T4.4: a one-date answer for an older record with details cannot say whether a sky caused it; Publish has just
      // filled that sky, so re-read (drafts kept) before choosing the dialog's wording. The versions stay the ones tried.
      // Publish stays busy through the re-read; a version that moved meanwhile was another session's save: a conflict.
      if (r.body.partners.some(({ slot }) => partner(slot).show_details && !partner(slot).birth_sky)) {
        const read = await load([]);
        setBusy(false);
        if (!read) return setPub("zodiac.failed");
        if (([1, 2] as const).some((slot) => partner(slot).version !== versions[slot])) return setPub("zodiac.conflict");
      }
      setBusy(false);
      setPub(null);
      opener.current = "zodiac-publish";
      return setDialog({ kind: "narrow", partners: r.body.partners, versions, choice: {} });
    }
    setBusy(false);
    setPub(r.body?.error === "conflict" ? "zodiac.conflict" : r.body?.error === "nothing_to_publish" ? "zodiac.nothingToPublish" : "zodiac.failed");
  };
  const confirmNarrow = async (d: Narrow) => {
    if (d.partners.some((p) => !d.choice[p.slot])) return;
    const versions = { ...d.versions };
    const consent = d.partners.filter((p) => d.choice[p.slot] === "consent").map((p) => p.slot);
    setDialog(null);
    focusNext.current = "zodiac-publish";
    for (const { slot } of d.partners.filter((p) => d.choice[p.slot] === "hide")) {
      const p = partner(slot);
      setBusy(true);
      setPub("zodiac.publishing");
      const r = (await post("/api/owner/zodiac", { slot, base_version: versions[slot], label: p.label, show_details: !!p.show_details, hide_animal: true, request_id: crypto.randomUUID() })) as Answer;
      if (stop(r)) return;
      setBusy(false);
      if (r.status !== 200 || !r.body?.zodiac) return setPub(r.body?.error === "conflict" ? "zodiac.conflict" : "zodiac.failed");
      adopt(r.body.zodiac, [slot]);
      versions[slot] = r.body.zodiac.partners[slot - 1].version;
    }
    await publish(versions, consent);
  };
  const unpublish = async () => {
    setDialog(null);
    focusNext.current = "zodiac-publish";
    setBusy(true);
    setPub("zodiac.unpublishing");
    const r = (await post("/api/owner/zodiac/unpublish", { request_id: crypto.randomUUID() })) as Answer;
    if (stop(r)) return;
    setBusy(false);
    if (r.status === 200 && r.body?.zodiac) {
      adopt(r.body.zodiac, []);
      setPub(null);
      return setSaid("zodiac.unpublishedDone");
    }
    setPub("zodiac.failed");
  };
  const remove = async (slot: Slot) => {
    setDialog(null);
    const p = partner(slot);
    patchSlot(slot, { busy: true, note: "save.busy" });
    const r = (await post("/api/owner/zodiac", { slot, base_version: p.version, label: p.label, show_details: !!p.show_details, hide_animal: !!p.hide_animal, birth: null, request_id: crypto.randomUUID() })) as Answer;
    if (stop(r)) return;
    if (r.status === 200 && r.body?.zodiac) {
      adopt(r.body.zodiac, [slot]);
      patchSlot(slot, { note: "zodiac.removed" });
      focusNext.current = `zodiac-${slot}-label`; // Remove is gone with the record
      return;
    }
    patchSlot(slot, { busy: false, note: r.body?.error === "conflict" ? "zodiac.conflict" : "state.write" });
    focusNext.current = `zodiac-${slot}-remove`;
  };
  const chooseSystem = async (value: "western" | "vietnamese") => {
    const before = snapRef.current!.default_system;
    setSnap({ ...snapRef.current!, default_system: value });
    setSystem("save.busy");
    const r = (await post("/api/owner/zodiac/system", { default_system: value, request_id: crypto.randomUUID() })) as Answer;
    if (stop(r)) return;
    if (r.status === 200 && r.body?.zodiac) {
      setSnap({ ...snapRef.current!, default_system: r.body.zodiac.default_system });
      return setSystem("visibility.saved");
    }
    setSnap({ ...snapRef.current!, default_system: before }); // the control goes back to the saved value
    setSystem("zodiac.failed");
  };
  const edit = (slot: Slot, patch: Partial<Draft>) =>
    setSlots((old) => old && { ...old, [slot]: { ...old[slot], draft: { ...old[slot].draft, ...patch }, request: null, note: old[slot].note === "zodiac.conflict" ? old[slot].note : null } });

  const anyDirty = !!snap && !!slots && ([1, 2] as const).some((slot) => dirty(slots[slot].draft, snap.partners[slot - 1]));
  const anyChanged = !!snap?.partners.some((p) => p.changed);
  const waiting = busy || !!slots && (slots[1].busy || slots[2].busy); // a running save or Remove moves a version
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone });

  const results = (p: Partner) => {
    const sign = SIGNS[p.western_sign!];
    const animal = ANIMALS[p.vn_year! % 12];
    const element = MENH[menh(p.vn_year!)];
    const signOf = (i: number | null | undefined, missing: CopyKey) => (i === null || i === undefined ? <T k={missing} /> : pair(SIGNS[i].en, SIGNS[i].vi));
    const row = (k: CopyKey, value: ReactNode) => (
      <div key={k}>
        <dt>
          <T k={k} />
        </dt>
        <dd>{value}</dd>
      </div>
    );
    return (
      <>
        <dl className={s.stack}>
          {row("zodiac.sun", <>{pair(sign.en, sign.vi)} · {pair(ELEMENT[sign.element].en, ELEMENT[sign.element].vi)} · {pair(MODALITY[sign.modality].en, MODALITY[sign.modality].vi)}</>)}
          {row("zodiac.moon", signOf(p.moon_sign, "zodiac.needTime"))}
          {row("zodiac.rising", signOf(p.rising_sign, p.has_time && p.has_place ? "zodiac.polar" : "zodiac.needPlaceTime"))}
          {row("zodiac.year", canChi(p.vn_year!))}
          {row("zodiac.month", canChi(p.vn_month!))}
          {row("zodiac.day", canChi(p.vn_day!))}
          {row("zodiac.hour", p.vn_hour === null || p.vn_hour === undefined ? <T k="zodiac.needTime" /> : canChi(p.vn_hour))}
          {row("zodiac.animal", pair(animal.en, animal.vi))}
          {row("zodiac.menh", pair(element.en, element.vi))}
          {p.lunar && row("zodiac.lunar", <>{`${p.lunar.day}/${p.lunar.month}/${p.lunar.year}`}{p.lunar.leap && <> · <T k="zodiac.leap" /></>}</>)}
        </dl>
        {p.hide_animal && (
          <p className={s.small}>
            <T k={p.changed ? "zodiac.hiddenNext" : "zodiac.hidden"} />
          </p>
        )}
        <section id={`zodiac-${p.slot}-sky`} className={s.sky} aria-labelledby={`zodiac-${p.slot}-sky-title`}>
          <h4 id={`zodiac-${p.slot}-sky-title`}>
            <T k="zodiac.sky.title" />
          </h4>
          {p.birth_sky ? (
            <SkyFacts sky={p.birth_sky} lang="both" fun={<T k="zodiac.fun" />} positions={<T k="zodiac.sky.positions" />} heading="h4" className={s.skyFacts} />
          ) : (
            <p className={s.small}>
              <T k="zodiac.sky.legacy" />
            </p>
          )}
        </section>
        {(p.notes ?? []).length > 0 && (
          <ul className={s.list}>
            {p.notes!.map((n) => (
              <li key={n}>
                <T k={`zodiac.${n}` as CopyKey} />
              </li>
            ))}
          </ul>
        )}
      </>
    );
  };

  const panel = (slot: Slot) => {
    const p = snap!.partners[slot - 1];
    const { draft: d, errors, note, busy: saving } = slots![slot];
    const id = (f: string) => `zodiac-${slot}-${f}`;
    const list = open?.slot === slot ? matches(places, d.query) : [];
    const expanded = open?.slot === slot && d.query.trim() !== "" && d.place === null;
    const active = expanded && open && list[open.active] ? id(`place-${list[open.active][0]}`) : undefined;
    const hasChart = p.western_sign !== undefined && p.western_sign !== null;
    const choose = (row: Place) => {
      edit(slot, { place: row[0], query: "" });
      setOpen(null);
    };
    const error = (f: Field) => (
      <p id={id(`${f}-error`)} className={s.error} aria-live="polite">
        {errors[f] && <T k={errors[f]!} />}
      </p>
    );
    return (
      <form
        key={slot}
        className={s.panel}
        aria-labelledby={id("title")}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save(slot);
        }}
      >
        <h2 id={id("title")}>
          <T k="zodiac.partner" vars={{ n: slot }} />
        </h2>
        <div className={s.field}>
          <label htmlFor={id("label")}>
            <T k="zodiac.label" />
          </label>
          <input id={id("label")} className={s.input} value={d.label} disabled={saving} aria-invalid={!!errors.label || undefined} aria-describedby={`${id("label-hint")} ${id("label-error")}`} onChange={(e) => edit(slot, { label: e.target.value })} />
          <p id={id("label-hint")} className={s.small}>
            <T k="zodiac.nameHint" /> <T k="name.help" />
          </p>
          {error("label")}
        </div>
        {p.unavailable && (
          <div className={s.notice} role="note">
            <p>
              <strong>
                <T k="zodiac.unavailable" />
              </strong>
            </p>
            <p className={s.small}>
              <T k="zodiac.reenter" />
            </p>
          </div>
        )}
        <div className={s.field}>
          <label htmlFor={id("date")}>
            <T k="zodiac.date" />
          </label>
          <input id={id("date")} type="date" min="1920-01-01" className={s.input} value={d.date} disabled={saving} aria-invalid={!!errors.date || undefined} aria-describedby={id("date-error")} onChange={(e) => edit(slot, { date: e.target.value })} />
          {error("date")}
        </div>
        <div className={s.field}>
          <label htmlFor={id("place")}>
            <T k="zodiac.place" />
          </label>
          <input
            id={id("place")}
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={id("places")}
            aria-activedescendant={active}
            className={s.input}
            value={d.query || (d.place !== null ? placeName(places, d.place) : "")}
            disabled={saving}
            aria-invalid={!!errors.place || undefined}
            aria-describedby={`${id("place-hint")} ${id("place-error")}`}
            onChange={(e) => {
              edit(slot, { query: e.target.value, place: null });
              setOpen({ slot, active: -1 });
            }}
            onKeyDown={(e) => {
              if (!expanded || !open) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setOpen({ slot, active: Math.max(0, Math.min(list.length - 1, open.active + (e.key === "ArrowDown" ? 1 : -1))) });
              } else if (e.key === "Enter" && list[open.active]) {
                e.preventDefault();
                choose(list[open.active]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(null);
              }
            }}
            onBlur={() => setOpen(null)}
          />
          <ul id={id("places")} role="listbox" aria-labelledby={id("place")} className={s.placeList} hidden={!expanded || list.length === 0}>
            {list.map((row, i) => (
              <li
                key={row[0]}
                id={id(`place-${row[0]}`)}
                role="option"
                aria-selected={open?.active === i}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(row);
                }}
              >
                {placeName(places, row[0])}
              </li>
            ))}
          </ul>
          <p className={s.small} role="status">
            {expanded && places && list.length === 0 && <T k="zodiac.noPlaces" />}
          </p>
          <p id={id("place-hint")} className={s.small}>
            <T k="zodiac.placeHint" />
          </p>
          {error("place")}
        </div>
        <div className={s.field}>
          <label htmlFor={id("time")}>
            <T k="zodiac.time" />
          </label>
          <input id={id("time")} type="time" className={s.input} value={d.time} disabled={saving} aria-invalid={!!errors.time || undefined} aria-describedby={`${id("time-hint")} ${id("time-error")}`} onChange={(e) => edit(slot, { time: e.target.value })} />
          <p id={id("time-hint")} className={s.small}>
            <T k="zodiac.timeHint" />
          </p>
          {error("time")}
        </div>
        <div>
          <div className={s.check}>
            <input id={id("details")} type="checkbox" checked={d.details} disabled={saving} aria-describedby={id("details-risk")} onChange={(e) => edit(slot, { details: e.target.checked })} />
            <label htmlFor={id("details")}>
              <T k="zodiac.details" />
            </label>
          </div>
          <p id={id("details-risk")} className={s.small}>
            {/* The sky's wording only where a sky exists or can be calculated (a readable record, or a date typed). */}
            <T k={p.birth_sky || p.birth || d.date ? "zodiac.sky.detailsRisk" : "zodiac.detailsRisk"} />
          </p>
          <div className={s.check}>
            <input id={id("hide")} type="checkbox" checked={d.hide} disabled={saving} onChange={(e) => edit(slot, { hide: e.target.checked })} />
            <label htmlFor={id("hide")}>
              <T k="zodiac.hideToggle" />
            </label>
          </div>
        </div>
        <p id={id("status")} role="status" className={QUIET.includes(note) ? s.small : s.error}>
          {note && <T k={note} />}
        </p>
        <div className={s.actions}>
          <button id={id("save")} type="submit" className={s.primary} disabled={offline} aria-disabled={saving || busy || undefined}>
            <L k="zodiac.save" />
          </button>
          {note === "zodiac.conflict" && (
            <button id={id("reload")} type="button" className={s.secondary} disabled={offline} onClick={() => void reload(slot)}>
              <L k="visibility.reload" />
            </button>
          )}
          {hasChart && (
            <button
              id={id("remove")}
              type="button"
              className={`${s.secondary} ${s.danger}`}
              disabled={offline || saving}
              onClick={() => {
                opener.current = id("remove");
                setDialog({ kind: "remove", slot });
              }}
            >
              <L k="zodiac.remove" />
            </button>
          )}
        </div>
        <h3>
          <T k="zodiac.results" />
        </h3>
        {hasChart ? (
          results(p)
        ) : (
          <p className={s.small}>
            <T k="zodiac.empty" />
          </p>
        )}
      </form>
    );
  };

  const narrowOk = dialog?.kind === "narrow" && dialog.partners.every((p) => dialog.choice[p.slot]);
  return (
    <div className={`${s.page} ${s.wide}`}>
      <header className={s.usageTop}>
        <button id="zodiac-back" type="button" className={s.secondary} onClick={onBack}>
          <L k="dashboard.overview" />
        </button>
      </header>
      <main aria-labelledby="zodiac-title">
        <div className={s.usageHeading}>
          <h1 id="zodiac-title" tabIndex={-1} ref={heading}>
            <T k="zodiac.title" />
          </h1>
          <p className={s.small}>
            <T k="zodiac.intro" />
          </p>
        </div>
        <Announcers status={said} />
        {offline && (
          <div id="zodiac-offline" className={s.notice} role="status">
            <p>
              <T k="common.offline" />
            </p>
          </div>
        )}
        {screen === "ready" && snap && slots ? (
          <div className={s.usageBody}>
            {panel(1)}
            {panel(2)}
            <section className={s.panel} aria-labelledby="zodiac-publication-title">
              <h2 id="zodiac-publication-title">
                <T k="zodiac.publication" />
              </h2>
              <div className={s.field}>
                <label htmlFor="zodiac-system">
                  <T k="zodiac.first" />
                </label>
                <select
                  id="zodiac-system"
                  className={s.input}
                  value={snap.default_system}
                  disabled={offline || system === "save.busy"}
                  aria-describedby="zodiac-system-help zodiac-system-status"
                  onChange={(e) => void chooseSystem(e.target.value as "western" | "vietnamese")}
                >
                  <option value="western">Western / Cung Hoàng Đạo</option>
                  <option value="vietnamese">Vietnamese / Con Giáp</option>
                </select>
                <p id="zodiac-system-help" className={s.small}>
                  <T k="zodiac.firstHelp" />
                </p>
                <p id="zodiac-system-status" role="status" className={system === "zodiac.failed" ? s.error : s.small}>
                  {system && <T k={system} />}
                </p>
              </div>
              <p className={s.badge}>{snap.published_at ? <T k="zodiac.publishedAt" vars={{ time: when(snap.published_at) }} /> : <T k="zodiac.unpublished" />}</p>
              {anyChanged && (
                <p className={s.badge}>
                  <T k="zodiac.draft" />
                </p>
              )}
              <p className={s.small}>
                <T k="zodiac.publishHelp" />
              </p>
              <p id="zodiac-publish-status" role="status" className={pub && pub !== "zodiac.publishing" && pub !== "zodiac.unpublishing" ? s.error : s.small}>
                {pub ? <T k={pub} /> : anyDirty && <T k="zodiac.unsaved" />}
              </p>
              <div className={s.actions}>
                <button
                  id="zodiac-publish"
                  type="button"
                  className={s.primary}
                  disabled={offline}
                  aria-disabled={waiting || anyDirty || undefined}
                  aria-describedby="zodiac-publish-status"
                  onClick={() => !waiting && !anyDirty && void publish({ 1: snap.partners[0].version, 2: snap.partners[1].version }, [])}
                >
                  <L k="content.publish" />
                </button>
                {pub === "zodiac.conflict" && (
                  <button id="zodiac-publish-reload" type="button" className={s.secondary} disabled={offline} onClick={() => void reloadAll()}>
                    <L k="visibility.reload" />
                  </button>
                )}
                {snap.published_at && (
                  <button
                    id="zodiac-unpublish"
                    type="button"
                    className={s.secondary}
                    disabled={offline || busy}
                    onClick={() => {
                      opener.current = "zodiac-unpublish";
                      setDialog({ kind: "unpublish" });
                    }}
                  >
                    <L k="content.unpublish" />
                  </button>
                )}
              </div>
              <div className={s.notice}>
                <p>
                  <T k="zodiac.yearRisk" />
                </p>
              </div>
              <p className={s.small}>
                <T k="zodiac.privacy" />
              </p>
              <p className={s.small}>
                <T k="zodiac.credit" />{" "}
                <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">
                  GeoNames
                </a>
                {", "}
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
                  CC BY 4.0
                </a>
              </p>
            </section>
          </div>
        ) : screen === "loading" ? (
          <p role="status">
            <T k="common.loading" />
          </p>
        ) : (
          <div className={s.notice}>
            <p id="zodiac-error">
              <T k={screen === "401" ? "zodiac.signedOut" : screen === "403" ? "common.accessLost" : screen === "setup" ? "visibility.setup" : "common.readError"} />
            </p>
            <div className={s.usageActions}>
              {screen === "401" && (
                <a id="zodiac-signin" className={s.secondary} href="/login?next=%2Fapp" target="_blank" rel="noopener">
                  <L k="content.signin" />
                </a>
              )}
              {screen === "setup" && (
                <button id="zodiac-setup" type="button" className={s.secondary} onClick={onSetup}>
                  <L k="visibility.setupLink" />
                </button>
              )}
              {(screen === "error" || screen === "401") && (
                <button
                  id="zodiac-retry"
                  type="button"
                  className={s.secondary}
                  disabled={offline}
                  onClick={() => {
                    setScreen("loading");
                    void load();
                  }}
                >
                  <L k="common.tryAgain" />
                </button>
              )}
            </div>
          </div>
        )}
      </main>
      <dialog
        ref={dialogRef}
        id="zodiac-dialog"
        className={s.dialog}
        aria-labelledby="zodiac-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
      >
        {dialog?.kind === "remove" && (
          <>
            <h2 id="zodiac-dialog-title">
              <T k="zodiac.removeConfirm" vars={{ partner: snap?.partners[dialog.slot - 1].label ?? "" }} />
            </h2>
            <p>
              <T k="zodiac.removeBody" />
            </p>
            <div className={s.actions}>
              <button type="button" className={s.secondary} onClick={closeDialog}>
                <L k="content.cancel" />
              </button>
              <button id="zodiac-confirm-remove" type="button" className={`${s.secondary} ${s.danger}`} onClick={() => void remove(dialog.slot)}>
                <L k="zodiac.remove" />
              </button>
            </div>
          </>
        )}
        {dialog?.kind === "unpublish" && (
          <>
            <h2 id="zodiac-dialog-title">
              <T k="zodiac.unpublishConfirm" />
            </h2>
            <p>
              <T k="zodiac.unpublishBody" />
            </p>
            <div className={s.actions}>
              <button type="button" className={s.secondary} onClick={closeDialog}>
                <L k="content.cancel" />
              </button>
              <button id="zodiac-confirm-unpublish" type="button" className={s.primary} onClick={() => void unpublish()}>
                <L k="content.unpublish" />
              </button>
            </div>
          </>
        )}
        {dialog?.kind === "narrow" && (
          <>
            <h2 id="zodiac-dialog-title">
              <T k="zodiac.narrowTitle" />
            </h2>
            {dialog.partners.some(({ slot }) => !snap!.partners[slot - 1].show_details) && (
              <p className={s.small}>
                <T k="zodiac.narrowBasis" />
              </p>
            )}
            {dialog.partners.map(({ slot, days }) => {
              const p = snap!.partners[slot - 1];
              // A published sky pins the date even with the animal hidden (T4.4), so hiding is no way out for it.
              const sky = !!p.show_details && !!p.birth_sky;
              return (
                <fieldset key={slot} className={s.fieldset}>
                  <legend>
                    <T k={sky ? "zodiac.sky.narrow" : p.show_details ? "zodiac.narrowDetails" : days === 1 ? "zodiac.narrowOne" : "zodiac.narrow"} vars={{ partner: p.label, days }} />
                  </legend>
                  {p.show_details && !sky && (
                    <p className={s.small}>
                      <T k="zodiac.detailsRisk" />
                    </p>
                  )}
                  {(sky ? (["consent"] as const) : (["consent", "hide"] as const)).map((c) => (
                    <div key={c} className={s.check}>
                      <input
                        id={`zodiac-choice-${slot}-${c}`}
                        type="radio"
                        name={`zodiac-choice-${slot}`}
                        checked={dialog.choice[slot] === c}
                        onChange={() => setDialog({ ...dialog, choice: { ...dialog.choice, [slot]: c } })}
                      />
                      <label htmlFor={`zodiac-choice-${slot}-${c}`}>
                        <T k={c === "consent" ? "zodiac.consent" : "zodiac.hide"} />
                      </label>
                    </div>
                  ))}
                </fieldset>
              );
            })}
            <div className={s.actions}>
              <button type="button" className={s.secondary} onClick={closeDialog}>
                <L k="content.cancel" />
              </button>
              <button id="zodiac-confirm-publish" type="button" className={s.primary} aria-disabled={!narrowOk} onClick={() => narrowOk && void confirmNarrow(dialog)}>
                <L k="content.publish" />
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
