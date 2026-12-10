"use client";

import { useState, type FormEvent } from "react";
import { T, useCopy } from "../app/parts";
import styles from "./login.module.css";

// O1 (owner UI): a plain form post to /api/owner/login, so it also works before scripts load.
// Offline, the submit is held so the typed fields stay and nothing claims success.
// T3.6b (privacy design §4.3): "Keep me signed in", unticked, between the password controls and Sign in, posted as keep.

export function LoginForm({ next, failed }: { next: string; failed: boolean }) {
  const copy = useCopy();
  const [show, setShow] = useState(false);
  const [offline, setOffline] = useState(false);

  function onSubmit(event: FormEvent) {
    if (navigator.onLine) return;
    event.preventDefault();
    setOffline(true);
  }

  return (
    <form method="post" action="/api/owner/login" className={styles.form} onSubmit={onSubmit}>
      {failed && !offline && (
        <p role="alert" className={styles.alert}>
          <T k="login.failed" />
        </p>
      )}
      {offline && (
        <p role="alert" className={styles.alert}>
          <T k="login.offline" />
        </p>
      )}
      <input type="hidden" name="next" value={next} />
      <label className={styles.field}>
        <T k="login.email" />
        <input name="email" type="email" autoComplete="username" required className={styles.input} />
      </label>
      <div className={styles.field}>
        <label htmlFor="password"><T k="login.password" /></label>
        <div className={styles.password}>
          <input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className={styles.input} />
          <button type="button" className={styles.show} aria-label={copy("login.show")} aria-pressed={show} aria-controls="password" onClick={() => setShow(!show)}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
              <circle cx="12" cy="12" r="2.5" />
              {show && <path d="M4 4l16 16" />}
            </svg>
          </button>
        </div>
      </div>
      <div>
        <label className={styles.check}>
          <input type="checkbox" role="switch" name="keep" aria-describedby="keep-help" />
          <T k="login.keep" />
        </label>
        <p id="keep-help" className={styles.help}>
          <T k="login.keepHelp" />
        </p>
      </div>
      <button type="submit" className={styles.button}>
        <T k="login.title" />
      </button>
    </form>
  );
}
