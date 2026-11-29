import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { LoginForm } from "./login-form";

// O1 "Keep me signed in" (T3.6b; privacy design §4.3; .design/member-signup O1 delta): an unticked box with its help
// between the password controls and Sign in, posted as keep; Show password becomes a pressed button; offline keeps
// every input, the box too.
let root: Root | null = null;
let host: HTMLElement;
function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(LoginForm, { next: "/app", failed: false }));
}
afterEach(() => {
  root?.unmount();
  host.remove();
  delete (navigator as { onLine?: boolean }).onLine;
});
const form = () => host.querySelector("form")!;
const keep = () => host.querySelector<HTMLInputElement>("input[name=keep]")!;

test("O1: Keep me signed in is unticked, described by its help, between the password controls and Sign in", async () => {
  mount();
  await expect.poll(() => keep()).toBeTruthy();
  expect(keep().type).toBe("checkbox");
  expect(keep().checked).toBe(false);
  expect(keep().closest("label")?.textContent).toBe("Keep me signed in / Duy trì đăng nhập");
  const help = document.getElementById(keep().getAttribute("aria-describedby")!)!;
  expect(help.textContent).toBe("Stays signed in on this device for 30 days. / Giữ đăng nhập trên thiết bị này trong 30 ngày.");
  const password = host.querySelector("input[name=password]")!;
  const submit = host.querySelector("button[type=submit]")!;
  expect(password.compareDocumentPosition(keep()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(keep().compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(submit.textContent).toBe("Sign in / Đăng nhập");
  await userEvent.click(keep());
  expect(new FormData(form()).get("keep")).toBe("on");
});

test("O1: Show password is a button with a pressed state, no longer a checkbox", async () => {
  mount();
  await expect.poll(() => host.querySelector("form")).toBeTruthy();
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Show password / Hiện mật khẩu")!;
  expect(button.type).toBe("button");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(host.querySelectorAll("input[type=checkbox]")).toHaveLength(1); // only Keep me signed in
  await userEvent.click(button);
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector<HTMLInputElement>("input[name=password]")!.type).toBe("text");
});

test("O1 offline: nothing is posted and the typed fields and the ticked box stay", async () => {
  mount();
  await expect.poll(() => keep()).toBeTruthy();
  await userEvent.fill(host.querySelector<HTMLInputElement>("input[name=email]")!, "owner@example.test");
  await userEvent.fill(host.querySelector<HTMLInputElement>("input[name=password]")!, "[PASSWORD]");
  await userEvent.click(keep());
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  let posted = false;
  // After React's own handler (on the root); a post that got through is stopped here so the test page stays.
  const watch = (event: Event) => {
    posted = !event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener("submit", watch, { once: true });
  await userEvent.click(host.querySelector("button[type=submit]")!);
  expect(posted).toBe(false);
  await expect.poll(() => host.querySelector("[role=alert]")?.textContent).toContain("You’re offline.");
  expect(keep().checked).toBe(true);
  expect(host.querySelector<HTMLInputElement>("input[name=password]")!.value).toBe("[PASSWORD]");
});
