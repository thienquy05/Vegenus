import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import { GuestApp } from "./guest-app";

// T3.9c: Z2, the guest Zodiac view (.design/zodiac boards and REFERENCE.md; data model §3.10-§3.11; E57). Guests see only
// the published snapshot from the page summary; the six tiles are composed from it. Placeholder data only.
const A = { slot: 1, label: "[PARTNER_A]", calc_version: 1, western_sign: 0, vn_year: 0, details: null }; // Aries; Giáp Tý
const B = { slot: 2, label: "[PARTNER_B]", calc_version: 1, western_sign: 4, vn_year: 4, details: null }; // Leo; Mậu Thìn
const summary = (zodiac: GuestSummary["zodiac"]): GuestSummary => ({
  theme: "b_cosmic", default_lang: "en", sections: ["home", "zodiac"], names: ["[PARTNER_A]", "[PARTNER_B]"], timezone: "UTC",
  languages_ready: ["en", "vi"], copy: {}, home: null, zodiac,
});

let root: Root | null = null;
let host: HTMLElement;
function mount(zodiac: GuestSummary["zodiac"], section: "zodiac" | "home" = "zodiac") {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme: "b_cosmic" }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ urls: {} }), { status: 200 })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(GuestApp, { summary: summary(zodiac), section }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const tiles = () => [...host.querySelectorAll<HTMLButtonElement>("[data-tile]")];
const text = () => host.textContent ?? "";

test("two partners: heading, for-fun label, the owner's first system, six tiles from the reading", async () => {
  mount({ default_system: "vietnamese", partners: [A, B] });
  await expect.poll(() => tiles().length).toBe(6);
  expect(host.querySelector("h1")?.textContent).toBe("Zodiac");
  expect(text()).toContain("For fun");
  expect(byId("z2-vietnamese").getAttribute("aria-pressed")).toBe("true");
  expect(tiles()[0].textContent).toContain("[PARTNER_A] · Rat");
  expect(tiles()[3].textContent).toContain("Mệnh together");
  await userEvent.click(byId("z2-western"));
  expect(byId("z2-western").getAttribute("aria-pressed")).toBe("true");
  expect(tiles()[0].textContent).toContain("[PARTNER_A] · Aries");
  expect(tiles()[2].textContent).toContain("On the wheel");
  // the sign art is decorative here: the names are in the text
  expect(host.querySelectorAll("img[alt='']").length).toBe(2);
});

test("a tile opens the message; Next turns it and announces title and position; Esc returns focus to the tile", async () => {
  mount({ default_system: "western", partners: [A, B] });
  await expect.poll(() => tiles().length).toBe(6);
  await userEvent.click(tiles()[1]);
  const dialog = byId<HTMLDialogElement>("z2-message");
  await expect.poll(() => dialog.open).toBe(true);
  expect(dialog.textContent).toContain("[PARTNER_B] · Leo");
  expect(dialog.textContent).toContain("Leo evokes warm generosity");
  await userEvent.click(byId("z2-next"));
  expect(dialog.textContent).toContain("On the wheel");
  expect(byId("z2-position").textContent).toBe("On the wheel · 3 of 6");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => dialog.open).toBe(false);
  await expect.poll(() => document.activeElement).toBe(tiles()[1]);
});

test("E57: enabled with nothing published shows one short message, no switch, no tiles, no art", async () => {
  mount({ default_system: "western", partners: [] });
  await expect.poll(() => text()).toContain("No Zodiac signs have been shared yet.");
  expect(tiles()).toHaveLength(0);
  expect(byId("z2-western")).toBeNull();
  expect(host.querySelector("img")).toBeNull();
});

test("one partner: their tiles and the pair-reading note", async () => {
  mount({ default_system: "western", partners: [A] });
  await expect.poll(() => tiles().length).toBe(2);
  expect(text()).toContain("Pair readings appear when both partners have shared signs.");
});

test("a hidden animal makes the reading Western, without the switch, and says so", async () => {
  mount({ default_system: "vietnamese", partners: [A, { ...B, vn_year: null }] });
  await expect.poll(() => tiles().length).toBe(6);
  expect(byId("z2-vietnamese")).toBeNull();
  expect(text()).toContain("This reading uses Western signs.");
  expect(tiles()[0].textContent).toContain("Aries");
});

test("published details are listed per partner; absent ones are omitted", async () => {
  mount({ default_system: "western", partners: [{ ...A, details: { moon_sign: 11, rising_sign: null, vn_month: 2, vn_day: 13, vn_hour: null } }, B] });
  await expect.poll(() => tiles().length).toBe(6);
  expect(text()).toContain("Moon sign");
  expect(text()).toContain("Pisces");
  expect(text()).not.toContain("Rising sign");
  await userEvent.click(byId("z2-vietnamese"));
  expect(text()).toContain("Month pillar");
  expect(text()).toContain("Bính Dần");
});

test("the menu lists Zodiac when the section is on", async () => {
  mount({ default_system: "western", partners: [] }, "home");
  await expect.poll(() => host.querySelector("#guest-menu")?.getAttribute("aria-label")).toBe("Open menu");
  await userEvent.click(host.querySelector<HTMLButtonElement>("#guest-menu")!);
  await expect.poll(() => byId("guest-nav")?.textContent ?? "").toContain("Zodiac");
});

test("two partners with the same name: every tile still renders once, without a duplicate-key warning", async () => {
  const warn = vi.spyOn(console, "error").mockImplementation(() => {});
  mount({ default_system: "western", partners: [A, { ...B, label: A.label }] });
  await expect.poll(() => tiles().length).toBe(6);
  expect(warn.mock.calls.flat().join(" ")).not.toMatch(/same key/);
  warn.mockRestore();
});
