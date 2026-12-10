import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GuestSummary } from "@/lib/guest";
import type { BirthSky } from "@/lib/zodiac/sky";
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
function mount(zodiac: GuestSummary["zodiac"], section: "zodiac" | "home" = "zodiac", mode: "page" | "static" = "static", theme = "b_cosmic") {
  localStorage.setItem("vegenus_prefs", JSON.stringify({ theme, mode, motion: "full" }));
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
  for (const key of ["theme", "motion", "mode", "scene"]) delete document.documentElement.dataset[key];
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
  // the chosen option is visible, not only announced (the approved board fills it with the accent)
  const fill = (id: string) => getComputedStyle(byId(id)).backgroundColor;
  expect(fill("z2-vietnamese")).not.toBe(fill("z2-western"));
  expect(tiles()[0].textContent).toContain("[PARTNER_A] · Rat");
  expect(tiles()[3].textContent).toContain("Mệnh together");
  await userEvent.click(byId("z2-western"));
  expect(byId("z2-western").getAttribute("aria-pressed")).toBe("true");
  expect(tiles()[0].textContent).toContain("[PARTNER_A] · Aries");
  expect(tiles()[2].textContent).toContain("On the wheel");
  // the sign art is decorative here: the names are in the text
  // T4.7: counted in the page body; the menu button's logo picture is the theme's, not the zodiac's
  expect(host.querySelectorAll("main img[alt='']").length).toBe(2);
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
  expect(host.querySelector("main img")).toBeNull();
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

// T4.4: the sky at birth (design 5 §5.2-§5.3, tests 8-10; .design/zodiac/sky). Sample skies, not personal data.
const lons: [BirthSky["bodies"][number]["body"], number, boolean?][] = [
  ["sun", 10], ["moon", 70], ["mercury", 352], ["venus", 40], ["mars", 100, false], ["jupiter", 200], ["saturn", 250.5], ["uranus", 45], ["neptune", 330],
];
const SKY_A: BirthSky = {
  approximate: false,
  moon: { phase: 1, illumination: 25, waxing: true, supermoon: false },
  bodies: lons.map(([body, lon, above]) => ({ body, lon, sign: Math.floor(lon / 30), above: above ?? true })),
  events: [{ kind: "solar_eclipse", type: "partial", days: -5 }],
};
const SKY_B: BirthSky = {
  approximate: true,
  moon: { phase: 5, illumination: 80, waxing: false, supermoon: false },
  bodies: lons.map(([body, lon]) => ({ body, lon: (lon + 90) % 360, sign: Math.floor(((lon + 90) % 360) / 30), above: false })), // never dimmed without a time
  events: [{ kind: "meteor_shower", shower: "perseids", peak: true }],
};
const details = (birth_sky?: BirthSky) => ({ moon_sign: 2, rising_sign: null, vn_month: null, vn_day: null, vn_hour: null, ...(birth_sky && { birth_sky }) });
const sky = () => byId("z2-sky");
const items = () => [...sky().querySelectorAll("li")].map((li) => li.textContent);
const working3d = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind as "webgl2", kind === "webgl2" ? { ...options, failIfMajorPerformanceCaveat: false } : options);
  } as never);
};
// The Moon disc rasterised: the lit share of its pixels and whether they sit right of the centre.
async function lit(svg: SVGSVGElement) {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  await img.decode();
  const c = Object.assign(document.createElement("canvas"), { width: 200, height: 200 });
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, 200, 200);
  const px = g.getImageData(0, 0, 200, 200).data;
  let light = 0, dark = 0, x = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 250) continue;
    if (px[i] > 180) { light++; x += (i / 4) % 200; } else if (px[i] < 70) dark++;
  }
  return { fraction: (100 * light) / (light + dark), right: x / light > 100 };
}

test("test 8: no partner with a published sky shows no sky section and no planets", async () => {
  mount({ default_system: "western", partners: [{ ...A, details: details() }, B] });
  await expect.poll(() => tiles().length).toBe(6);
  expect(sky()).toBeNull();
  expect(host.querySelector("[data-body]")).toBeNull();
});

test("two skies: a partner switch, each sky's line, list and midday note; Static draws no wheel", async () => {
  mount({ default_system: "vietnamese", partners: [{ ...A, details: details(SKY_A) }, { ...B, details: details(SKY_B) }] });
  await expect.poll(() => sky()).toBeTruthy();
  expect(sky().querySelector("h2")?.textContent).toBe("Sky at birth");
  expect(byId("z2-sky-1").getAttribute("aria-pressed")).toBe("true");
  expect(getComputedStyle(byId("z2-sky-1")).backgroundColor).not.toBe(getComputedStyle(byId("z2-sky-2")).backgroundColor);
  // and not by colour alone: on the night panel a page accent such as D's is close to the surface
  expect(getComputedStyle(byId("z2-sky-1")).boxShadow).not.toBe("none");
  expect(getComputedStyle(byId("z2-sky-2")).boxShadow).toBe("none");
  expect(sky().textContent).toContain("For fun");
  expect(sky().textContent).toContain("Moon phase: Waxing crescent. There was a partial solar eclipse 5 days before.");
  expect(items()).toHaveLength(9);
  expect(items()).toContain("Mars in Cancer · below the horizon");
  expect(sky().textContent).not.toContain("estimated for midday");
  expect(sky().querySelector("[data-wheel]")).toBeNull();
  await userEvent.click(byId("z2-sky-2"));
  expect(byId("z2-sky-2").getAttribute("aria-pressed")).toBe("true");
  expect(byId("z2-sky-profile").textContent).toBe("Sky for [PARTNER_B]");
  expect(byId("z2-sky-profile").getAttribute("role")).toBe("status"); // the switch is announced, not only "pressed"
  expect(sky().textContent).toContain("Moon phase: Waning gibbous. The Perseids meteor shower was near its peak that day.");
  expect(sky().textContent).toContain("These positions are estimated for midday.");
  expect(sky().textContent).not.toContain("horizon");
  expect(byId("z2-vietnamese").getAttribute("aria-pressed")).toBe("true"); // the reading switch is separate
});

test("one sky: no partner switch, the partner's name instead", async () => {
  mount({ default_system: "western", partners: [{ ...A, details: details(SKY_A) }, B] });
  await expect.poll(() => sky()).toBeTruthy();
  expect(byId("z2-sky-1")).toBeNull();
  expect(sky().textContent).toContain("[PARTNER_A]");
  expect(sky().textContent).not.toContain("[PARTNER_B]");
});

test("test 9: the Moon disc's lit share matches the illumination (±5), lit right when waxing, left when waning", async () => {
  mount({ default_system: "western", partners: [{ ...A, details: details(SKY_A) }, { ...B, details: details(SKY_B) }] });
  await expect.poll(() => sky()).toBeTruthy();
  const a = await lit(sky().querySelector<SVGSVGElement>("svg[data-moon]")!);
  expect(Math.abs(a.fraction - 25)).toBeLessThanOrEqual(5);
  expect(a.right).toBe(true);
  await userEvent.click(byId("z2-sky-2"));
  const b = await lit(sky().querySelector<SVGSVGElement>("svg[data-moon]")!);
  expect(Math.abs(b.fraction - 80)).toBeLessThanOrEqual(5);
  expect(b.right).toBe(false);
});

test("tests 9-10: Page mode draws the inert wheel, each body at its longitude, below-horizon dimmed, no Sun-Moon overlap; the list stays", async () => {
  working3d();
  mount({ default_system: "western", partners: [{ ...A, details: details(SKY_A) }, { ...B, details: details(SKY_B) }] }, "zodiac", "page");
  await expect.poll(() => document.documentElement.dataset.mode, { timeout: 3000 }).toBe("page");
  const wheel = () => sky().querySelector<SVGSVGElement>("[data-wheel]")!;
  await expect.poll(() => wheel()).toBeTruthy();
  expect(wheel().closest("[aria-hidden=true]")).toBeTruthy();
  const at = (body: string) => {
    const g = wheel().querySelector<SVGGElement>(`[data-body=${body}]`)!;
    const [x, y] = g.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
    return { g, x: x - 120, y: 120 - y };
  };
  for (const [body, lon] of lons) {
    const { x, y } = at(body);
    const angle = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    expect(Math.abs(angle - lon), body).toBeLessThanOrEqual(0.5);
    expect(Number(at(body).g.getAttribute("opacity") ?? 1) < 1, body).toBe(body === "mars");
  }
  const sun = at("sun"), moon = at("moon");
  expect(Math.hypot(sun.x - moon.x, sun.y - moon.y)).toBeGreaterThan(14); // the two discs' radii
  // The ring's own marks only: two circles and twelve ticks outside the bodies, nothing else (no horizon line).
  const marks = [...wheel().querySelectorAll("*")].filter((el) => !el.closest("[data-body]") && el.tagName !== "g");
  expect(marks.map((el) => el.tagName).sort()).toEqual([...Array(2).fill("circle"), ...Array(12).fill("path")]);
  // One streak per view: the meteor of the other sky is kept hidden, never started again by a switch.
  const meteor = sky().querySelector<HTMLElement>("[data-meteor]");
  expect(meteor?.hidden).toBe(true);
  expect(getComputedStyle(meteor!).animationPlayState).toBe("paused"); // it plays the first time a shower sky shows
  expect(items()).toHaveLength(9);
  // On a phone the wheel sits above the facts; from tablet width beside them (sky boards).
  const wheelBox = () => sky().querySelector("[data-sky-box]")!.getBoundingClientRect();
  const factsBox = () => sky().querySelector("[data-summary]")!.getBoundingClientRect();
  expect(wheelBox().bottom <= factsBox().top).toBe(true);
  await page.viewport(820, 1180);
  await expect.poll(() => wheelBox().right <= factsBox().left).toBe(true);
  await page.viewport(414, 896);
  await userEvent.click(byId("z2-sky-2"));
  expect(sky().querySelector("[data-meteor]")).toBe(meteor);
  expect(meteor!.hidden).toBe(false);
  expect(getComputedStyle(meteor!).animationPlayState).toBe("running");
  await userEvent.click(byId("z2-sky-1"));
  await userEvent.click(byId("z2-sky-2"));
  expect(sky().querySelector("[data-meteor]")).toBe(meteor);
  // It lasts long enough to be seen in every theme (D's --dur-slow alone is 0.6 s).
  document.documentElement.dataset.theme = "d_elegant";
  expect(parseFloat(getComputedStyle(meteor!).animationDuration)).toBeGreaterThanOrEqual(2);
  expect([...wheel().querySelectorAll("[data-body]")].every((g) => (g.getAttribute("opacity") ?? "1") === "1")).toBe(true);
});

test("theme test 9: the Zodiac page is a night panel in every theme, with the approved WebP art and backdrop; the menu button stays the theme's", async () => {
  await page.viewport(390, 844);
  for (const theme of ["a_dreamy", "b_cosmic", "c_cozy", "d_elegant"]) {
    mount({ default_system: "western", partners: [A, B] }, "zodiac", "static", theme);
    await expect.poll(() => tiles().length).toBe(6);
    await expect.poll(() => document.documentElement.dataset.theme).toBe(theme); // set in an effect
    const shell = host.firstElementChild as HTMLElement;
    const own = getComputedStyle(shell), themeStyle = getComputedStyle(document.documentElement);
    expect(shell.dataset.surface, theme).toBe("night");
    expect(own.getPropertyValue("--bg").trim(), theme).toBe("#0a0e2e");
    expect(own.getPropertyValue("--text").trim(), theme).toBe("#eef0ff");
    if (theme !== "b_cosmic") expect(themeStyle.getPropertyValue("--bg").trim(), theme).not.toBe("#0a0e2e"); // the theme around it
    expect(own.getPropertyValue("--menu-button-bg"), theme).toBe(themeStyle.getPropertyValue("--menu-button-bg"));
    expect(own.getPropertyValue("--accent"), theme).toBe(themeStyle.getPropertyValue("--accent"));
    const night = shell.querySelector("[data-night-ground]")!;
    expect(getComputedStyle(night).opacity, theme).toBe("1");
    expect(getComputedStyle(night).backgroundImage, theme).toMatch(/sky-tall\.webp.*radial-gradient/);
    await page.viewport(1440, 900);
    expect(getComputedStyle(night).backgroundImage, theme).toMatch(/sky-wide\.webp.*radial-gradient/);
    await page.viewport(390, 844);
    const art = [...host.querySelectorAll<HTMLImageElement>("main img[alt='']")].map((img) => img.getAttribute("src"));
    expect(art).toHaveLength(2);
    expect(art.every((src) => /\.webp/.test(src!))).toBe(true);
    root!.unmount();
    root = null;
    host.remove();
    localStorage.clear();
  }
  mount({ default_system: "western", partners: [A, B] }, "home", "static", "a_dreamy");
  await expect.poll(() => host.querySelector("main h1")).toBeTruthy();
  expect((host.firstElementChild as HTMLElement).dataset.surface).toBeUndefined();
});

