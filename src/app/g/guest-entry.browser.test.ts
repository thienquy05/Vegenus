import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { GuestEntry } from "./guest-entry";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// T3.5 entry screens in a real browser (.design/entry-dropped boards, CHECKS.md "Carried to build"; Q167): G-E1, G-E2
// and the retry screen in the neutral look. In a recognized in-app browser every no-access result shows G-E2 (no
// token and a refused one alike); elsewhere G-E1. Placeholder data only; the user agents are representative shapes.
const ZALO_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/1.0";
const FB_ANDROID = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/1.0;]";
const ZALO_OTHER = "Mozilla/5.0 (X11; Linux x86_64) Zalo/1.0";
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

const ORIGINAL = location.href; // the runner's own address, restored after each test
let root: Root | null = null;
let host: HTMLElement;
const as = (userAgent: string, ...languages: string[]) => {
  Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => userAgent });
  if (languages.length) Object.defineProperty(navigator, "languages", { configurable: true, get: () => languages });
};
// The session route answers from `reply`: a status, "network" (a failed fetch) or a promise the test settles.
function session(reply: () => number | "network" | Promise<number | "network">) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url !== "/api/guest/session") throw new TypeError(`unexpected ${url}`);
      const r = await reply();
      if (r === "network") throw new TypeError("offline");
      return new Response("null", { status: r });
    }),
  );
}
function mount(hash = "") {
  history.replaceState(null, "", `/g${hash}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestEntry));
}
afterEach(async () => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  delete (navigator as { userAgent?: string }).userAgent;
  delete (navigator as { languages?: readonly string[] }).languages;
  document.documentElement.style.fontSize = "";
  document.body.style.margin = "";
  document.querySelector("#elsewhere")?.remove();
  await page.viewport(414, 896);
  history.replaceState(null, "", ORIGINAL);
});
const heading = () => host.querySelector("h1")?.textContent;
const steps = () => [...host.querySelectorAll("main ol > li")].map((li) => li.textContent);
const privacy = () => host.querySelector<HTMLAnchorElement>("footer a");

test("G-E1 outside an in-app browser: heading, text and the privacy link; no steps", async () => {
  as(CHROME, "en-US");
  mount();
  await expect.poll(heading).toBe("Open the page");
  expect(host.querySelector("main p")?.textContent).toBe("Tap the tag or scan the QR code to see this page.");
  expect(steps()).toEqual([]);
  expect(privacy()?.getAttribute("href")).toBe("/privacy");
  expect(privacy()?.textContent).toBe("Privacy & cookies");
  expect(host.querySelector("main")?.getAttribute("lang")).toBe("en");
});

// T3.6b re-review 8: a Member with no token who signs out lands here; the line left for the next page is said here.
test("G-E1 and G-E2 say “You’re signed out.” once after a sign-out, in a status region that is there only then", async () => {
  as(CHROME, "en-US");
  sessionStorage.setItem("vegenus_said", "out");
  mount();
  await expect.poll(heading).toBe("Open the page");
  const said = () => host.querySelector<HTMLElement>("#guest-said");
  await expect.poll(() => said()?.textContent).toBe("You’re signed out.");
  expect(said()!.getAttribute("role")).toBe("status");
  expect(sessionStorage.getItem("vegenus_said")).toBeNull();
  root!.unmount();
  host.remove();
  as(ZALO_IPHONE, "vi");
  sessionStorage.setItem("vegenus_said", "out");
  mount();
  await expect.poll(() => said()?.textContent).toBe("Bạn đã đăng xuất.");
  root!.unmount();
  host.remove();
  mount(); // only once
  await expect.poll(heading).toBeTruthy();
  expect(said()).toBeNull();
});

test("G-E2 in an in-app browser, the same for no token and for a refused one", async () => {
  as(ZALO_IPHONE, "en-US");
  session(() => 404);
  mount();
  await expect.poll(heading).toBe("Open the page on your phone");
  expect(host.querySelector("main p")?.textContent).toBe("The app may have opened an incomplete link. Start again with either of these options.");
  expect(steps()).toEqual([
    "Open Camera on your iPhone, scan the QR code on the card or sign, then tap the link if it appears.",
    "Hold your phone near the tag and open the link if your phone asks.",
  ]);
  const none = host.querySelector("main")!.outerHTML;
  location.hash = "#refused-token";
  await expect.poll(() => location.hash).toBe(""); // the refused token's fragment is dropped
  await expect.poll(heading).toBe("Open the page on your phone");
  expect(host.querySelector("main")!.outerHTML).toBe(none);
});

test("G-E2 in Vietnamese with the Android step, and the general step on another device", async () => {
  as(FB_ANDROID, "vi-VN");
  mount();
  await expect.poll(heading).toBe("Mở trang bằng điện thoại");
  expect(steps()[0]).toBe("Mở ứng dụng máy ảnh trên điện thoại Android, quét mã QR trên tấm thiệp hoặc bảng. Nếu thấy liên kết hiện ra, hãy chạm vào đó.");
  expect(steps()[1]).toBe("Đưa điện thoại lại gần thẻ và mở liên kết nếu điện thoại yêu cầu.");
  expect(privacy()?.textContent).toBe("Quyền riêng tư & cookie");
  expect(host.querySelector("main")?.getAttribute("lang")).toBe("vi");
  root!.unmount();
  host.remove();
  as(ZALO_OTHER, "vi-VN");
  mount();
  await expect.poll(heading).toBe("Mở trang bằng điện thoại");
  expect(steps()[0]).toBe("Mở ứng dụng máy ảnh trên điện thoại, quét mã QR trên tấm thiệp hoặc bảng. Nếu thấy liên kết hiện ra, hãy chạm vào đó.");
});

test("loading is an empty shell: no heading, no text, no footer", async () => {
  as(CHROME, "en-US");
  session(() => new Promise(() => {})); // never answers
  mount("#some-token");
  await expect.poll(() => host.querySelector("main")?.getAttribute("aria-busy")).toBe("true");
  expect(heading()).toBeUndefined();
  expect(host.textContent).toBe("");
  expect(privacy()).toBeNull();
  expect(host.querySelector("main [role=alert]")?.textContent).toBe(""); // mounted now, so a failure is announced
});

test("the entry screen fits the viewport at the three sizes: the privacy link is on screen, nothing scrolls", async () => {
  as(CHROME, "en-US");
  document.body.style.margin = "0"; // the app's body has no margin around the shell
  mount();
  await expect.poll(heading).toBe("Open the page");
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) {
    await page.viewport(w, h);
    await expect.poll(() => host.firstElementChild!.getBoundingClientRect().height, { message: `${w}` }).toBeLessThanOrEqual(h);
    expect(privacy()!.getBoundingClientRect().bottom, `${w}`).toBeLessThanOrEqual(h);
  }
});

// One failure on the retry screen; `answer` settles the next exchange.
async function failOnce() {
  let answer: (r: number | "network") => void = () => {};
  session(() => new Promise((resolve) => (answer = resolve)));
  mount("#some-token");
  await expect.poll(() => host.querySelector("[role=alert]")).toBeTruthy();
  answer("network");
  await expect.poll(heading).toBe("Try opening the page again");
  return { answer: (r: number | "network") => answer(r) };
}

test("Try again leaves focus where the guest moved it while it reads", async () => {
  as(CHROME, "en-US");
  const { answer } = await failOnce();
  await userEvent.click(host.querySelector<HTMLButtonElement>("#retry")!);
  const elsewhere = Object.assign(document.createElement("button"), { id: "elsewhere", textContent: "elsewhere" });
  document.body.append(elsewhere);
  elsewhere.focus();
  answer("network");
  await expect.poll(heading).toBe("Try opening the page again");
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  expect(document.activeElement?.id).toBe("elsewhere");
});

test("a Try again that ends without a failure does not pull focus on a later, unprompted failure", async () => {
  as(CHROME, "en-US");
  const { answer } = await failOnce();
  await userEvent.click(host.querySelector<HTMLButtonElement>("#retry")!);
  answer(404); // the token is refused: G-E1, and the fragment is dropped
  await expect.poll(heading).toBe("Open the page");
  (document.activeElement as HTMLElement | null)?.blur();
  location.hash = "#another-token"; // a re-tap in the same tab, no button pressed
  await expect.poll(() => host.querySelector("main")?.getAttribute("aria-busy")).toBe("true");
  answer("network");
  await expect.poll(heading).toBe("Try opening the page again");
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  expect(document.activeElement?.id).not.toBe("retry");
});

test("retry: the alert region is mounted empty before the failure text, and the same region announces each failure", async () => {
  as(CHROME, "en-US");
  let answer: (r: "network") => void = () => {};
  session(() => new Promise((resolve) => (answer = resolve)));
  mount("#some-token");
  await expect.poll(() => host.querySelector("[role=alert]")).toBeTruthy();
  const region = host.querySelector("[role=alert]")!;
  expect(region.textContent).toBe("");
  answer("network");
  await expect.poll(heading).toBe("Try opening the page again");
  expect(host.querySelector("[role=alert]")).toBe(region);
  expect(region.textContent).toBe("Couldn’t open the page. Check your connection.");
  await userEvent.click(host.querySelector<HTMLButtonElement>("#retry")!);
  await expect.poll(() => region.textContent).toBe("");
  expect(host.querySelector("[role=alert]")).toBe(region);
  answer("network");
  await expect.poll(() => region.textContent).toBe("Couldn’t open the page. Check your connection.");
  expect(host.querySelector("[role=alert]")).toBe(region);
});

test("retry at 320 px with 200 % text: Try again gets focus back, scrolled into view; targets keep 44 px and 8 px apart", async () => {
  as(CHROME, "en-US");
  await page.viewport(320, 400);
  document.documentElement.style.fontSize = "200%";
  let answer: (r: "network") => void = () => {};
  session(() => new Promise((resolve) => (answer = resolve)));
  mount("#some-token");
  await expect.poll(() => host.querySelector("[role=alert]")).toBeTruthy();
  answer("network");
  await expect.poll(heading).toBe("Try opening the page again");
  const button = () => host.querySelector<HTMLButtonElement>("#retry")!;
  // Measured together, after the failure text is in the alert region.
  const [b, p] = [button().getBoundingClientRect(), privacy()!.getBoundingClientRect()];
  expect(b.height).toBeGreaterThanOrEqual(44);
  expect(p.height).toBeGreaterThanOrEqual(44);
  expect(p.top - b.bottom).toBeGreaterThanOrEqual(8);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  button().scrollIntoView();
  await userEvent.click(button());
  answer("network");
  await expect.poll(() => document.activeElement?.id).toBe("retry");
  const r = button().getBoundingClientRect();
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.bottom).toBeLessThanOrEqual(innerHeight);
});
