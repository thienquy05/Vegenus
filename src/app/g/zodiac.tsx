"use client";
import dynamic from "next/dynamic";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ZodiacShown } from "@/lib/guest";
import { canChi, menh } from "@/lib/zodiac/names";
import { ANIMALS, ELEMENT, MENH, SIGNS, reading, type System } from "@/lib/zodiac/reference";
import type { CopyKey, Lang } from "./copy";
import type { Intro } from "./landing";
import { msOf } from "./mode";
import { Signature } from "./signature";
import { NoLive, Scene } from "./motif";
import { SkyFacts, SkyWheel } from "./sky";
import { VIETNAMESE_ART, WESTERN_ART } from "./zodiac-art";
import s from "./guest.module.css";

type Say = (key: CopyKey, vars?: Record<string, string | number>) => string;
const LiveSky = dynamic(() => import("./three/sky"), { ssr: false });

// Z2 (T3.9c; .design/zodiac boards, REFERENCE.md; data model §3.10-§3.11; E57). Everything here comes from the published
// snapshot in the page summary: no date, note or count ever reaches it. A hidden animal makes the reading Western.
// ponytail: Previous and Next turn the message; the approved swipe gesture comes with the scene work.
// The signs as the sheet shows them (World's wheel too, T5.3): each partner's Western sign or Vietnamese animal, and the
// wheel's target label for it ("[PARTNER] · Leo").
export function signsOf(partners: ZodiacShown[], chosen: System, lang: Lang) {
  const system: System = partners.some((p) => p.vn_year === null) ? "western" : chosen;
  const slots = partners.map((p) => (system === "western" ? p.western_sign : p.vn_year! % 12));
  const names = slots.map((k) => (system === "western" ? SIGNS : ANIMALS)[k][lang]);
  return { system, slots, names, labels: partners.map((p, i) => `${p.label} · ${names[i]}`) };
}

// The system is the guest app's, so World's wheel follows the choice made here.
export function ZodiacView({ zodiac, chosen, onChoose, lang, t, intro, onIntro }: { zodiac: { default_system: System; partners: ZodiacShown[] } | undefined; chosen: System; onChoose: (system: System) => void; lang: Lang; t: Say; intro?: Intro | null; onIntro?: () => void }) {
  const partners = zodiac?.partners ?? [];
  const westernOnly = partners.some((p) => p.vn_year === null);
  const { system } = signsOf(partners, chosen, lang);
  const tiles = reading(partners, system, lang);
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // Guest motion §4 Z2 (T4.6 step 3): Western ↔ Vietnamese changes the signs and the reading together with a short
  // opacity change only (no spin, no recolouring); the sky keeps its phase. None in Static or Reduce motion.
  const section = useRef<HTMLDivElement>(null);
  const shown = useRef(system);
  useLayoutEffect(() => {
    if (shown.current === system) return;
    shown.current = system;
    if (document.documentElement.dataset.mode !== "page") return;
    for (const group of section.current?.querySelectorAll(":scope > ul") ?? [] /* not the sky's facts */) group.animate([{ opacity: 0 }, { opacity: 1 }], { duration: msOf("--dur-reveal"), easing: "ease-out" });
  }, [system]);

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
    <div className={`${s.section} ${s.zodiac}`} ref={section}>
      <header>
        <div className={s.sectionTitle}>
          <p className={s.kicker} data-kicker="" aria-hidden="true">
            {t("brand")}
          </p>
          <h1 tabIndex={-1}>{t("nav.zodiac")}</h1>
        </div>
        <p className={s.small}>{t("z2.fun")}</p>
        <Signature family="zodiac" intro={intro} onIntro={onIntro} />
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
                <button key={x} id={`z2-${x}`} type="button" className={s.secondary} aria-pressed={system === x} onClick={() => onChoose(x)}>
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
                  <div className={s.dial} aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element -- an approved, already sized static file (Q91); no optimizer pass */}
                    <img src={western ? WESTERN_ART[p.western_sign] : VIETNAMESE_ART[p.vn_year! % 12]} alt="" width={240} height={240} />
                  </div>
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
                  <span aria-hidden="true" className={s.ordinal}>{String(i + 1).padStart(2, "0")}</span>
                  <strong>{x.title}</strong>
                  <span className={s.excerpt} aria-hidden="true">{x.body}</span>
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
                <div className={s.phaseTrack} aria-hidden="true">
                  {tiles.map((_, i) => <i key={i} data-current={i === open || undefined} />)}
                </div>
                <p className={s.readingBody}>{tile.body}</p>
                <p className={s.reflection}>
                  {t(tile.kind === "animal" || tile.kind === "sign" ? "z2.recall" : tile.kind === "element" || tile.kind === "menh" ? "z2.element" : "z2.pair")}
                </p>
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
          <GuestSky partners={partners} lang={lang} t={t} />
        </>
      )}
    </div>
  );
}

// The sky at birth (T4.4; design 5 §5.2-§5.3): only partners whose published details carry a sky, one at a time. The
// ring is decor drawn in Page mode only (Static and reduced motion keep the Moon and every fact); the list is its DOM
// equivalent. A meteor shower on the date adds one faint streak per view, under 5 s (WCAG 2.2.2), never in Static.
function GuestSky({ partners, lang, t }: { partners: ZodiacShown[]; lang: Lang; t: Say }) {
  const skies = partners.filter((p) => p.details?.birth_sky);
  const [slot, setSlot] = useState<number | null>(null);
  const { mode } = useContext(Scene);
  const box = useRef<HTMLDivElement>(null);
  const p = skies.find((x) => x.slot === slot) ?? skies[0];
  if (!p) return null;
  const sky = p.details!.birth_sky!;
  return (
    <section id="z2-sky" className={s.sky} aria-labelledby="z2-sky-title">
      <header className={s.skyHead}>
        <h2 id="z2-sky-title">{t("z2.sky.title")}</h2>
        {skies.length > 1 ? (
          <div role="group" aria-label={t("z2.sky.partner")} className={s.actions}>
            {skies.map((q) => (
              <button key={q.slot} id={`z2-sky-${q.slot}`} type="button" className={s.secondary} aria-pressed={q === p} aria-controls="z2-sky-panel" onClick={() => setSlot(q.slot)}>
                {q.label}
              </button>
            ))}
          </div>
        ) : (
          <p>{p.label}</p>
        )}
      </header>
      <div id="z2-sky-panel" className={s.skyPanel} aria-labelledby="z2-sky-profile">
        <p id="z2-sky-profile" role="status" className={s.visuallyHidden}>
          {t("z2.sky.profile", { partner: p.label })}
        </p>
        {mode === "page" && (
          // The 2D wheel stays until the View has drawn (data-drawn), as the motif boxes do; a chunk that fails keeps it.
          <div ref={box} className={s.skyView} data-sky-box aria-hidden="true">
            <SkyWheel sky={sky} />
            <NoLive key={p.slot}>
              <LiveSky sky={sky} box={box} />
            </NoLive>
            {/* One streak per view (at most one every 2 s, design 5 §5.2): kept mounted and only hidden on a sky without a
                shower, so a switch never starts it again. */}
            {skies.some((q) => q.details!.birth_sky!.events.some((e) => e.kind === "meteor_shower")) && (
              <i data-meteor className={s.skyMeteor} hidden={!sky.events.some((e) => e.kind === "meteor_shower")} />
            )}
          </div>
        )}
        <SkyFacts sky={sky} lang={lang} fun={t("z2.fun")} positions={t("z2.sky.positions")} className={s.skyFacts} />
      </div>
    </section>
  );
}
