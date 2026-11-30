"use client";
import type { MouseEvent } from "react";
import { NOTICE, PRIVACY, type Pair } from "@/lib/privacy";
import s from "./privacy.module.css";

export type NoticeLang = "en" | "vi";

// The notice this tab shows (T3.7): the bundled one, until a newer one is read from the server (POST /api/privacy/notice)
// after a needs_consent answer, so P1 and the next consent show it without a reload that would lose a typed draft.
type Shown = { version: number; updated: string; notice: typeof NOTICE };
let shown: Shown = { version: PRIVACY.version, updated: PRIVACY.updated, notice: NOTICE };
export const noticeNow = () => shown;
// Adopts a server answer only when it is well formed and newer than the one shown; says whether it did.
export function adoptNotice(body: unknown): boolean {
  const b = body as Shown | null;
  const ok = !!b && Number.isInteger(b.version) && b.version > shown.version && typeof b.updated === "string" && !!b.updated
    && Array.isArray(b.notice?.sections) && b.notice.sections.length > 0 && Array.isArray(b.notice.table?.rows);
  if (ok) shown = { version: b.version, updated: b.updated, notice: b.notice };
  return ok;
}

// P1 Privacy & cookies (T3.2c; privacy design §3): the fixed text in one language, no switch on the page (Q67). The
// same body as a sheet in the page's theme (level 2, under the sheet's own row) and standalone at /privacy (level 1).
export function PrivacyNotice({ lang, level }: { lang: NoticeLang; level: 1 | 2 }) {
  const { notice, updated } = shown;
  const say = (pair: Pair) => pair[lang === "en" ? 0 : 1];
  const Title = level === 1 ? "h1" : "h2";
  const Heading = level === 1 ? "h2" : "h3";
  // Focus moves to the heading without touching the address: a guest link may sit in its fragment (token flow §4).
  const jump = (event: MouseEvent, n: number) => {
    event.preventDefault();
    const heading = document.getElementById(`privacy-${n}`);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  };
  const { caption, head, rows } = notice.table;
  return (
    <div className={s.notice} lang={lang}>
      <div className={s.top}>
        <Title id="privacy-title" tabIndex={-1}>
          {say(notice.title)}
        </Title>
        <p className={s.muted}>{say(notice.updated).replace("{date}", updated)}</p>
      </div>
      <nav className={s.contents} aria-labelledby="privacy-contents">
        <Heading id="privacy-contents">{say(notice.contents)}</Heading>
        <ol>
          {notice.sections.map((section, n) => (
            <li key={n}>
              <a href={`#privacy-${n + 1}`} onClick={(event) => jump(event, n + 1)}>
                {say(section.heading)}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className={s.text}>
        {notice.sections.map((section, n) => (
          <section key={n} aria-labelledby={`privacy-${n + 1}`}>
            <Heading id={`privacy-${n + 1}`} tabIndex={-1}>
              {n + 1}. {say(section.heading)}
            </Heading>
            {section.table && (
              <table className={s.table}>
                <caption>{say(caption)}</caption>
                <thead>
                  <tr>
                    {head.map((cell, k) => (
                      <th key={k} scope="col">
                        {say(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([name, ...cells], r) => (
                    <tr key={r}>
                      <th scope="row">{say(name)}</th>
                      {cells.map((cell, k) => (
                        // data-label names each value when the table becomes records on a phone
                        <td key={k} data-label={say(head[k + 1])}>
                          {say(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {section.blocks.map((block, k) => (
              <p key={k}>{say(block)}</p>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
