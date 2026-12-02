"use client";
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import type { Row } from "@/lib/content";
import { canSave, options, recover, SLOTS, tierSize, type Pin, type SlotOption } from "@/lib/map";
import { COPY, type CopyKey } from "./copy";
import { L, T, post } from "./parts";
import s from "./owner.module.css";

// O4 map pins (T4.5; `.design/together/MAP.md` "O4 editor and transaction behavior"; boards O4Map*): each Together
// row says where it stands on the map, and a published pin moves to a free slot through a small dialog. The server
// decides; after any conflict, failed write or reconnect, Save waits for a fresh read of the map.
export type Anchors = number[][];

const pinOf = (r: Row): Pin => ({ id: r.id, status: r.status, version: r.version, map_slot: r.map_slot ?? null });
export const movable = (r: Row) => r.status === "published" && r.map_slot != null;
export const isFull = (rows: Row[]) => rows.filter((r) => r.map_slot != null).length >= SLOTS;
// A native option holds plain text only: both languages on one line, as the other O4 pickers do.
const option = (k: CopyKey, n: number) => `${COPY[k][0]} / ${COPY[k][1]}`.replaceAll("{n}", String(n));
const OPTION: Record<SlotOption["state"], CopyKey> = {
  current: "together.map.current",
  free: "together.map.free",
  occupied: "together.map.occupied",
};

export function MapStatus({ row }: { row: Row }) {
  const slot = row.map_slot ?? null;
  const k: CopyKey =
    row.status === "published"
      ? slot === null ? "together.map.listOnly" : "together.map.slot"
      : slot === null ? "together.map.draft" : "together.map.reserved";
  return (
    <p className={s.small}>
      <T k={k} vars={slot === null ? undefined : { n: slot + 1 }} />
    </p>
  );
}

// The numbered drawing (480 × 560 units; anchors are basis points). Decorative: every slot is also named in text.
function Plot({ anchors, slots, current = null, candidate = null }: { anchors: Anchors; slots: SlotOption[]; current?: number | null; candidate?: number | null }) {
  return (
    <svg className={s.plot} viewBox="0 0 480 560" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="478" height="558" rx="24" className={s.plotLand} />
      {slots.map(({ slot, state }) => {
        const a = anchors[slot];
        if (!a) return null;
        const mark = slot === candidate ? s.plotCandidate : slot === current ? s.plotCurrent : state === "free" ? s.plotFree : s.plotHeld;
        return (
          <g key={slot} className={mark}>
            <circle cx={a[0] * 0.048} cy={a[1] * 0.056} r={slot === candidate || slot === current ? 19 : 15} />
            <text x={a[0] * 0.048} y={a[1] * 0.056} dy="0.35em" textAnchor="middle">
              {slot + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function MapPanel({ rows, anchors, heading }: { rows: Row[]; anchors: Anchors; heading: Ref<HTMLHeadingElement> }) {
  const taken = new Set(rows.filter((r) => r.map_slot != null).map((r) => r.map_slot!));
  const slots: SlotOption[] = Array.from({ length: tierSize(taken) }, (_, slot) => ({ slot, state: taken.has(slot) ? "occupied" : "free" }));
  return (
    <section className={`${s.surface} ${s.stack}`} aria-labelledby="map-title">
      <h2 id="map-title" tabIndex={-1} ref={heading}>
        <T k="together.map.heading" />
      </h2>
      <Plot anchors={anchors} slots={slots} />
    </section>
  );
}

type DialogProps = {
  row: Row;
  rows: Row[];
  anchors: Anchors;
  online: boolean;
  onRows: (rows: Row[], anchors?: Anchors) => void;
  onSaved: (id: string, slot: number, version: number, open: boolean) => void; // open: the dialog is still showing
  onClose: () => void;
  onGone: () => void;
  onSignedOut: () => void;
  onAccessLost: () => void;
};

export function MoveDialog({ row, rows, anchors, online, onRows, onSaved, onClose, onGone, onSignedOut, onAccessLost }: DialogProps) {
  const id = row.id;
  const item = rows.find((r) => r.id === id) ?? row;
  const current = item.map_slot ?? 0;
  const [pending, setPending] = useState(current);
  const [basis, setBasis] = useState(item.version); // the version the pending choice was made against
  const [fresh, setFresh] = useState(true); // the last read of the map is authoritative
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<CopyKey[] | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const lost = useRef<number | null>(null); // the destination of a Save whose answer never came, until a read settles it
  const live = useRef(true); // false once the dialog has closed: a late answer then touches only the rows
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    picker.current?.focus();
  }, []);
  // Offline keeps the choice in memory; whatever happened meanwhile, Save waits for a fresh read.
  const [wasOnline, setWasOnline] = useState(online);
  if (online !== wasOnline) {
    setWasOnline(online);
    if (!online) setFresh(false);
  }

  const pins = rows.map(pinOf);
  const slots = options(pins, id, pending);

  // Reads the map again after a failed Save, a reconnect or Retry. `reason` is why (null for Retry). After a Save
  // whose answer was lost, any later successful read that shows the move landed reports it as moved.
  async function reread(reason: CopyKey | null) {
    setBusy(true);
    const r = await post<{ items: Row[]; anchors?: Anchors }>("/api/owner/items", { section: "together" });
    setBusy(false);
    if (!live.current) return; // closed: the parent may show another section by now
    const ok = r.status === 200 && Array.isArray(r.body?.items);
    if (ok) onRows(r.body!.items, r.body!.anchors);
    if (r.status === 401) return onSignedOut();
    if (r.status === 403) return onAccessLost();
    if (!ok) {
      flushSync(() => {
        setFresh(false);
        setSaid([reason ?? "common.readError"]);
      }); // Retry must exist before it can take focus
      retry.current?.focus();
      return;
    }
    const next = r.body!.items;
    const now = next.find((x) => x.id === id);
    const sent = lost.current;
    lost.current = null;
    if (sent !== null && now?.status === "published" && now.map_slot === sent && now.version !== basis) {
      return onSaved(id, sent, now.version, true);
    }
    const result = recover(next.map(pinOf), id, pending, basis);
    if (result.kind === "gone") return onGone();
    setPending(result.pending);
    setBasis(now!.version);
    setFresh(true);
    // Taken already says to choose again; otherwise add "choose again" only when the choice was reset.
    const told: CopyKey[] =
      reason === "together.map.taken" ? [reason] : [...(reason ? [reason] : []), ...(result.kind === "reset" ? (["together.map.conflict"] as const) : [])];
    setSaid(told.length ? told : null);
    picker.current?.focus();
  }

  async function save() {
    setBusy(true);
    setSaid(null);
    const r = await post<{ version?: number; error?: string }>("/api/owner/item/pin", { id, expected_version: basis, slot: pending });
    if (r.status === 200 && r.body?.version) return onSaved(id, pending, r.body.version, live.current);
    setBusy(false);
    if (!live.current) return;
    if (r.status === 401) return onSignedOut();
    if (r.status === 403) return onAccessLost();
    setFresh(false);
    const reason: CopyKey =
      r.status === 409 && r.body?.error === "taken" ? "together.map.taken" : r.status === 409 ? "content.conflict" : "state.write";
    setSaid([reason]);
    lost.current = reason === "state.write" ? pending : null;
    await reread(reason);
  }

  const savable = online && !busy && canSave(pins, id, pending, fresh);
  // The page's own offline notice sits inert behind the modal, so the dialog says it too.
  const shown: CopyKey[] | null = online ? said : ["common.offline"];
  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby="move-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className={s.stack}>
        <h2 id="move-title">
          <T k="together.map.move" />
        </h2>
        <p lang={row.lang}>{row.title}</p>
        <p role="alert" className={shown ? s.notice : undefined}>
          {shown?.map((k, i) => (
            <span key={k}>
              {i > 0 && ". "}
              <T k={k} />
            </span>
          ))}
        </p>
        <Plot anchors={anchors} slots={slots} current={current} candidate={pending === current ? null : pending} />
        <p className={s.small}>
          <T k="together.map.current" vars={{ n: current + 1 }} />
          {pending !== current && (
            <>
              <br />
              <T k="together.map.candidate" vars={{ n: pending + 1 }} />
            </>
          )}
        </p>
        <div className={s.field}>
          <label htmlFor="move-destination">
            <L k="together.map.destination" />
          </label>
          <select
            id="move-destination"
            className={s.input}
            ref={picker}
            value={pending}
            onChange={(event) => {
              if (busy) return; // a Save in flight answers for the choice it sent
              setPending(Number(event.target.value));
              setBasis(item.version);
            }}
          >
            {slots.map((o) => (
              <option key={o.slot} value={o.slot} disabled={o.state === "occupied"}>
                {option(OPTION[o.state], o.slot + 1)}
              </option>
            ))}
          </select>
        </div>
        {!fresh && online && (
          <button type="button" ref={retry} className={s.secondary} onClick={() => !busy && void reread(null)}>
            <L k="common.tryAgain" />
          </button>
        )}
        <button type="button" className={s.secondary} onClick={onClose}>
          <L k="content.cancel" />
        </button>
        <button type="button" className={s.primary} disabled={!savable} onClick={() => void save()}>
          <L k="visibility.save" />
        </button>
      </div>
    </dialog>
  );
}
