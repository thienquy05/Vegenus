import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { LanguageProvider, LanguageSwitch, OwnerLanguageRoot } from "../app/language";
import { LoginForm } from "./login-form";

test("switching to Vietnamese updates the form and persists without losing input", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    root.render(createElement(LanguageProvider, { initial: "en" },
      createElement(OwnerLanguageRoot, null,
        createElement(LanguageSwitch),
        createElement(LoginForm, { next: "/app", failed: false }),
      ),
    ));
    await expect.poll(() => host.querySelector("input[name=email]")).toBeTruthy();
    const email = host.querySelector<HTMLInputElement>("input[name=email]")!;
    await userEvent.fill(email, "owner@example.test");
    // WCAG 2.5.3 (axe label-content-name-mismatch, review T4.8): each name contains the visible code.
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("[role=group] button")];
    expect(buttons.map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([["EN", "EN, English"], ["VI", "VI, Tiếng Việt"]]);
    await userEvent.click(buttons[1]);
    await expect.poll(() => host.querySelector("button[type=submit]")?.textContent).toBe("Đăng nhập");
    expect(document.documentElement.lang).toBe("vi");
    expect(host.querySelector("[data-owner-ui]")?.getAttribute("lang")).toBe("vi");
    expect(email.value).toBe("owner@example.test");
    expect(document.cookie).toContain("vegenus_owner_language=vi");
  } finally {
    root.unmount();
    host.remove();
    document.cookie = "vegenus_owner_language=; Path=/; Max-Age=0";
  }
});
