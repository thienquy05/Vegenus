"use client";
import { useSyncExternalStore, type ReactNode } from "react";
import { SECTIONS } from "@/lib/setup";
import { COPY, type CopyKey } from "./copy";
import s from "./owner.module.css";
import { requestSignal } from "@/lib/ui";

import { useOwnerLanguage } from "./language";

export const LANG_NAMES: Record<string, ReactNode> = { en: <span lang="en">English</span>, vi: <span lang="vi">Tiếng Việt</span> };

export type Vars = Record<string, string | number | readonly [string, string]>;

export function useCopy() {
  const index = useOwnerLanguage() === "en" ? 0 : 1;
  return (key: CopyKey, vars?: Vars) => {
    const text = COPY[key][index];
    return vars ? text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = vars[name];
      return String(Array.isArray(value) ? value[index] : value);
    }) : text;
  };
}

export function T({ k, vars }: { k: CopyKey; vars?: Vars }) {
  return useCopy()(k, vars);
}

export function L({ k }: { k: CopyKey }) {
  return <span className={s.pair}><T k={k} /></span>;
}

// The persistent live regions: they stay in the tree, so a message is announced once when it appears.
// children: a status built from several strings (O10 and the O2 Usage card, "Usage updated" with an attention change).
export function Announcers({ status, alert, vars, children }: { status?: CopyKey | null; alert?: CopyKey | null; vars?: Vars; children?: ReactNode }) {
  return (
    <>
      <p className={s.announcer} role="status" aria-live="polite" aria-atomic="true">
        {status && <T k={status} vars={vars} />}
        {children}
      </p>
      <p className={s.announcer} role="alert" aria-atomic="true">
        {alert && <T k={alert} />}
      </p>
    </>
  );
}

// Home always first, then the enabled sections in their fixed order; guestbook reads "Wishes".
export function SectionList({ sections }: { sections: readonly string[] }) {
  return (
    <ul className={s.list}>
      {["home", ...[...SECTIONS, "zodiac"].filter((section) => sections.includes(section))].map((section) => (
        <li key={section}>
          <T k={`sections.${section}` as CopyKey} />
        </li>
      ))}
    </ul>
  );
}

export function LogOut() {
  return (
    <form method="post" action="/api/owner/logout" className={s.logout}>
      <button type="submit" className={s.quiet}>
        <L k="dashboard.logout" />
      </button>
    </form>
  );
}

const subscribe = (change: () => void) => {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
};
// navigator.onLine, kept current (design ruling R4); the server render assumes online.
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

// POST JSON to an owner route: its status and parsed body (null when there is none); status 0 when the network failed
// or no answer came within `ms` (Q161).
export async function post<T>(url: string, body: object, ms?: number): Promise<{ status: number; body: T | null }> {
  try {
    const res = await fetch(url, { method: "POST", signal: requestSignal(ms), headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}
