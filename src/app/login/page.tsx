import type { Metadata } from "next";
import { safeNext } from "@/lib/routes";
import { LanguageSwitch, OwnerLanguageRoot } from "../app/language";
import { T } from "../app/parts";
import { LoginForm } from "./login-form";
import styles from "./login.module.css";

// O1 Log in. No sign-up link: registration is closed (Q30). Google comes in its own unit.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

type Props = { searchParams: Promise<{ error?: string | string[]; next?: string | string[] }> };

export default async function Login({ searchParams }: Props) {
  const { error, next } = await searchParams;
  return (
    <OwnerLanguageRoot>
      <div className={styles.shell}>
        <header className={styles.header}><LanguageSwitch /></header>
        <main className={styles.main}>
          <div className={styles.wordmark}>Vegenus</div>
          <section className={styles.card} aria-labelledby="login-title">
            <h1 id="login-title"><T k="login.title" /></h1>
            <LoginForm next={safeNext(typeof next === "string" ? next : undefined)} failed={error !== undefined} />
          </section>
        </main>
      </div>
    </OwnerLanguageRoot>
  );
}
