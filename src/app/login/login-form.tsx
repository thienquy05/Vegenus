"use client";

import { useState, type FormEvent } from "react";
import { COPY, type CopyKey } from "../app/copy";
import styles from "./login.module.css";

// O1 (owner UI): a plain form post to /api/owner/login, so it also works before scripts load.
// Offline, the submit is held so the typed fields stay and nothing claims success.
// T3.6b (privacy design §4.3): "Keep me signed in", unticked, between the password controls and Sign in, posted as keep.
const both = (key: CopyKey) => COPY[key].join(" / ");

export function LoginForm({ next, failed }: { next: string; failed: boolean }) {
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
          Couldn’t sign in. Check your details. / Chưa đăng nhập được. Kiểm tra thông tin.
        </p>
      )}
      {offline && (
        <p role="alert" className={styles.alert}>
          You’re offline. Please try again when you’re connected. / Bạn đang ngoại tuyến. Vui lòng hãy thử lại khi có mạng.
        </p>
      )}
      <input type="hidden" name="next" value={next} />
      <label className={styles.field}>
        Email
        <input name="email" type="email" autoComplete="username" required className={styles.input} />
      </label>
      <label className={styles.field}>
        Password
        <input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className={styles.input} />
      </label>
      <button type="button" className={styles.show} aria-pressed={show} aria-controls="password" onClick={() => setShow(!show)}>
        {both("login.show")}
      </button>
      <div>
        <label className={styles.check}>
          <input type="checkbox" name="keep" aria-describedby="keep-help" />
          {both("login.keep")}
        </label>
        <p id="keep-help" className={styles.help}>
          {both("login.keepHelp")}
        </p>
      </div>
      <button type="submit" className={styles.button}>
        Sign in / Đăng nhập
      </button>
    </form>
  );
}
