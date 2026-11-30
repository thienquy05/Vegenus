"use client";
import { useEffect, useRef, useState } from "react";
import type { ZodiacShown } from "@/lib/guest";
import { canChi, menh } from "@/lib/zodiac/names";
import { ANIMALS, ELEMENT, MENH, SIGNS, reading, type System } from "@/lib/zodiac/reference";
import type { CopyKey, Lang } from "./copy";
import { VIETNAMESE_ART, WESTERN_ART } from "./zodiac-art";
import s from "./guest.module.css";

type Say = (key: CopyKey, vars?: Record<string, string | number>) => string;

// Z2 (T3.9c; .design/zodiac boards, REFERENCE.md; data model §3.10-§3.11; E57). Everything here comes from the published
// snapshot in the page summary: no date, note or count ever reaches it. A hidden animal makes the reading Western.
// ponytail: Previous and Next turn the message; the approved swipe gesture comes with the scene work.
export function ZodiacView({ zodiac, lang, t }: { zodiac: { default_system: System; partners: ZodiacShown[] } | undefined; lang: Lang; t: Say }) {
  const partners = zodiac?.partners ?? [];
  const westernOnly = partners.some((p) => p.vn_year === null);
  const [chosen, setChosen] = useState<System>(zodiac?.default_system ?? "western");
  const system = westernOnly ? "western" : chosen;
  const tiles = reading(partners, system, lang);
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (open !== null && d && !d.open) d.showModal();
    if (open === null && d?.open) d.close();
  }, [open]);
  const close = () => {
    setOpen(null);
    const i = opener.current;
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>("[data-tile]")[i ?? 0]?.focus());
  };
  const tile = open === null ? null : tiles[open];

  return (
    <div className={`${s.section} ${s.zodiac}`}>
      <header>
        <h1 tabIndex={-1}>{t("nav.zodiac")}</h1>
        <p className={s.small}>{t("z2.fun")}</p>
      </header>
      {partners.length === 0 ? (
        <p>{t("z2.empty")}</p>
      ) : (
        <>
          {westernOnly ? (
            <p className={s.small}>{t("z2.westernOnly")}</p>
          ) : (
            <div role="group" aria-label={t("z2.system")} className={s.actions}>
              {(["western", "vietnamese"] as const).map((x) => (
                <button key={x} id={`z2-${x}`} type="button" className={s.secondary} aria-pressed={system === x} onClick={() => setChosen(x)}>
                  {t(`z2.${x}`)}
                </button>
              ))}
            </div>
          )}
          <ul className={s.zodiacPartners}>
            {partners.map((p) => {
              const sign = SIGNS[p.western_sign];
              const animal = p.vn_year === null ? null : ANIMALS[p.vn_year % 12];
              const western = system === "western" || !animal;
              const d = p.details;
              const rows: [CopyKey, string][] = !d
                ? []
                : western
                  ? [["z2.moon", d.moon_sign], ["z2.rising", d.rising_sign]].flatMap(([k, v]) => (v === null ? [] : [[k as CopyKey, SIGNS[v as number][lang]]]))
                  : [["z2.month", d.vn_month], ["z2.day", d.vn_day], ["z2.hour", d.vn_hour]].flatMap(([k, v]) => (v === null ? [] : [[k as CopyKey, canChi(v as number)]]));
              return (
                <li key={p.slot} className={s.zodiacPartner}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a fixed static file; the optimizer adds nothing for SVG */}
                  <img src={western ? WESTERN_ART[p.western_sign] : VIETNAMESE_ART[p.vn_year! % 12]} alt="" width={160} height={160} />
                  <h2>{p.label}</h2>
                  <p>{western ? `${sign[lang]} · ${ELEMENT[sign.element][lang]}` : `${animal![lang]} · ${MENH[menh(p.vn_year!)][lang]}`}</p>
                  {rows.length > 0 && (
                    <dl aria-label={t("z2.details")}>
                      {rows.map(([k, v]) => (
                        <div key={k}>
                          <dt>{t(k)}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
          <h2>{t("z2.reading")}</h2>
          <ul ref={list} className={s.zodiacTiles}>
            {tiles.map((x, i) => (
              <li key={i}>
                <button
                  type="button"
                  data-tile
                  className={s.zodiacTile}
                  onClick={() => {
                    opener.current = i;
                    setOpen(i);
                  }}
                >
                  {x.title}
                </button>
              </li>
            ))}
          </ul>
          {partners.length === 1 && <p className={s.small}>{t("z2.solo")}</p>}
          <dialog
            ref={dialog}
            id="z2-message"
            className={s.sheet}
            aria-labelledby="z2-message-title"
            onCancel={(event) => {
              event.preventDefault();
              close();
            }}
          >
            {tile && (
              <>
                <div className={s.sheetHead}>
                  <h2 id="z2-message-title">{tile.title}</h2>
                  <button type="button" className={s.secondary} onClick={close}>
                    {t("settings.close")}
                  </button>
                </div>
                <p>{tile.body}</p>
                <p className={s.small}>{t("z2.fun")}</p>
                {tiles.length > 1 && (
                  <div className={s.actions}>
                    <button id="z2-prev" type="button" className={s.secondary} onClick={() => setOpen((open! + tiles.length - 1) % tiles.length)}>
                      {t("z2.prev")}
                    </button>
                    <button id="z2-next" type="button" className={s.secondary} onClick={() => setOpen((open! + 1) % tiles.length)}>
                      {t("z2.next")}
                    </button>
                  </div>
                )}
                {/* the new title with its place, so a turn is announced while focus stays on the button */}
                <p id="z2-position" role="status" className={s.small}>
                  {t("z2.position", { title: tile.title, index: open! + 1, total: tiles.length })}
                </p>
              </>
            )}
          </dialog>
        </>
      )}
    </div>
  );
}
