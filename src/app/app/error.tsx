"use client";
import { T } from "./parts";
import s from "./owner.module.css";
import { MIN_TARGET_PX } from "@/lib/ui";

// Read-failure state of the common contract (owner UI §3) for every owner page, e.g. an Auth outage
// thrown by requireOwner. retry() re-fetches the page from the server; reset() would only re-render it.
export default function OwnerError({ retry }: { error: unknown; reset: () => void; retry: () => void }) {
  return (
    <main className={s.page}>
      <p role="alert" className={s.error}><T k="common.readError" /></p>
      <button type="button" className={s.secondary} style={{ minHeight: MIN_TARGET_PX, minWidth: MIN_TARGET_PX }} onClick={() => retry()}>
        <T k="common.tryAgain" />
      </button>
    </main>
  );
}
