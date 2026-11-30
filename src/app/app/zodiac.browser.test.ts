import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { ZodiacOwnerView } from "./zodiac-view";
import "../../../themes/neutral/tokens.css";

// T3.9b: Z1 in a real browser (.design/zodiac boards and CHECKS "Carried to build"; data model §3.10). fetch is a small
// fake of the Zodiac owner routes: per-partner versions, the computed values it is told, Publish with the 14-day stop.
// Placeholder data only.
type P = Record<string, unknown> & { slot: number; version: number | null; label: string };
const empty = (slot: number): P => ({ slot, label: `[PARTNER_${slot === 1 ? "A" : "B"}]`, version: null, birth: null, unavailable: false, lunar: null, changed: false });
const chart = { has_time: false, has_place: false, western_sign: 0, moon_sign: null, rising_sign: null, vn_year: 0, vn_month: 2, vn_day: 13, vn_hour: null, notes: ["cusp"], calc_version: 1, published_at: null };
type Reply = { status: number; body: unknown };
let srv: { partners: P[]; default_system: string; published_at: string | null; narrowing: Record<number, number>; answer: Record<string, (Reply | Promise<Reply>)[]> };
let sent: { url: string; body: Record<string, unknown> }[];
const view = () => ({ zodiac: { default_system: srv.default_system, published_at: srv.published_at, partners: srv.partners } });
function handle(url: string, body: Record<string, unknown>): Reply | Promise<Reply> {
  const queued = srv.answer[url]?.shift();
  if (queued) return queued;
  if (url === "/api/owner/zodiac/get") return { status: 200, body: view() };
  if (url === "/api/owner/zodiac") {
    const i = (body.slot as number) - 1;
    const p = srv.partners[i];
    if (p.version !== body.base_version) return { status: 409, body: { error: "conflict" } };
    const next: P = { ...p, label: body.label as string, show_details: body.show_details, hide_animal: body.hide_animal, version: (p.version ?? 0) + 1, changed: true };
    if (body.birth === null) Object.assign(next, empty(i + 1), { label: body.label, version: next.version, changed: false });
    else if (body.birth) Object.assign(next, chart, { birth: body.birth, lunar: { year: 1990, month: 2, day: 1, leap: false }, narrowing: srv.narrowing[i + 1] ?? 30 });
    srv.partners[i] = next;
    return { status: 200, body: view() };
  }
  if (url === "/api/owner/zodiac/system") {
    srv.default_system = body.default_system as string;
    return { status: 200, body: view() };
  }
  if (url === "/api/owner/zodiac/publish") {
    const versions = body.versions as Record<string, number | null>;
    if (srv.partners.some((p) => versions[p.slot] !== p.version)) return { status: 409, body: { error: "conflict" } };
    const days = (p: P) => (p.show_details ? 1 : (p.narrowing as number));
    const narrow = srv.partners.filter((p) => p.birth && days(p) < 14 && !p.hide_animal && !(body.consent as number[]).includes(p.slot));
    if (narrow.length) return { status: 409, body: { error: "narrowing", partners: narrow.map((p) => ({ slot: p.slot, days: days(p) })) } };
    srv.published_at = "2026-11-29T10:00:00.000Z";
    srv.partners = srv.partners.map((p) => ({ ...p, changed: false, published_at: p.birth ? srv.published_at : null }));
    return { status: 200, body: view() };
  }
  if (url === "/api/owner/zodiac/unpublish") {
    srv.published_at = null;
    srv.partners = srv.partners.map((p) => ({ ...p, changed: !!p.birth, published_at: null }));
    return { status: 200, body: view() };
  }
  return { status: 404, body: null };
}

let root: Root | null = null;
let host: HTMLElement;
const onBack = vi.fn();
function mount(partners: P[] = [empty(1), empty(2)]) {
  srv = { partners, default_system: "western", published_at: null, narrowing: {}, answer: {} };
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    sent.push({ url, body });
    const r = await handle(url, body);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(ZodiacOwnerView, { offline: false, onBack, onSetup: vi.fn() }));
}
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  onBack.mockReset();
});
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = () => host.textContent ?? "";
const has = (id: string) => !!document.getElementById(id);
const to = (url: string) => sent.filter((c) => c.url === url).map((c) => c.body);
const ready = () => expect.poll(() => byId("zodiac-1-date")).toBeTruthy();
// fill, not type: Chromium's date and time inputs take typed digits per segment in the locale's order.
const fill = (id: string, value: string) => userEvent.fill(byId(id), value);

test("empty start: both partners named from the page, the fixed notes, the GeoNames credit, nothing published", async () => {
  mount();
  await ready();
  expect(document.activeElement?.id).toBe("zodiac-title");
  expect(byId<HTMLInputElement>("zodiac-1-label").value).toBe("[PARTNER_A]");
  expect(byId<HTMLInputElement>("zodiac-2-label").value).toBe("[PARTNER_B]");
  expect(text()).toContain("Save a birth date to see the computed signs.");
  expect(text()).toContain("Guests can work out the birth year from the animal and element.");
  expect(text()).toContain("Dates, times and places of birth are encrypted and never shown to guests.");
  expect(text()).toContain("Nothing published yet");
  expect(host.querySelector<HTMLAnchorElement>("a[href='https://creativecommons.org/licenses/by/4.0/']")).toBeTruthy();
});

test("save: the record is sent only when it changed; the computed values and caveats show", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => text()).toContain("Aries");
  const [first] = to("/api/owner/zodiac");
  expect(first).toMatchObject({ slot: 1, base_version: null, label: "[PARTNER_A]", show_details: false, hide_animal: false, birth: { date: "1990-03-21" } });
  expect(first.request_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(text()).toContain("Giáp Tý"); // year pillar 0
  expect(text()).toContain("The Sun changes signs during this day");
  expect(text()).toContain("Changes not published");
  await fill("zodiac-1-label", "[PARTNER_Z]");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(2);
  expect(to("/api/owner/zodiac")[1]).not.toHaveProperty("birth");
  expect(to("/api/owner/zodiac")[1]).toMatchObject({ base_version: 1, label: "[PARTNER_Z]" });
});

test("validation before sending: a future date, a time without a place; the first invalid field takes focus", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "2999-01-01");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => document.activeElement?.id).toBe("zodiac-1-date");
  expect(byId("zodiac-1-date").getAttribute("aria-describedby")).toContain("zodiac-1-date-error");
  expect(text()).toContain("Enter a real date from 1920 through today.");
  await fill("zodiac-1-date", "1990-03-21");
  await fill("zodiac-1-time", "08:30");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => text()).toContain("Choose a birthplace before saving a birth time.");
  expect(to("/api/owner/zodiac")).toEqual([]);
});

test("the place picker: accent- and space-insensitive search, keyboard choice, the place id is sent", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.type(byId("zodiac-1-place"), "ha noi");
  await expect.poll(() => byId("zodiac-1-place").getAttribute("aria-expanded")).toBe("true");
  await userEvent.keyboard("{ArrowDown}");
  expect(byId("zodiac-1-place").getAttribute("aria-activedescendant")).toBeTruthy();
  await userEvent.keyboard("{Enter}");
  expect(byId<HTMLInputElement>("zodiac-1-place").value).toContain("Hanoi");
  await fill("zodiac-1-time", "08:30");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(1);
  expect(to("/api/owner/zodiac")[0].birth).toEqual({ date: "1990-03-21", place: 1581130, time: "08:30" });
});

test("Publish under 14 dates: a choice for each partner; hiding saves first, then publishes on the versions that warned", async () => {
  mount();
  await ready();
  srv.narrowing = { 2: 9 };
  for (const slot of [1, 2]) {
    await fill(`zodiac-${slot}-date`, "1990-02-01");
    await userEvent.click(byId(`zodiac-${slot}-save`));
    await expect.poll(() => srv.partners[slot - 1].version).toBe(1);
  }
  await userEvent.click(byId("zodiac-publish"));
  const dialog = byId<HTMLDialogElement>("zodiac-dialog");
  await expect.poll(() => dialog.open).toBe(true);
  expect(dialog.textContent).toContain("Guests could narrow [PARTNER_B]’s birthday to 9 days");
  expect(byId("zodiac-confirm-publish").getAttribute("aria-disabled")).toBe("true");
  await userEvent.click(byId("zodiac-choice-2-hide"));
  expect(byId("zodiac-confirm-publish").getAttribute("aria-disabled")).toBe("false");
  await userEvent.click(byId("zodiac-confirm-publish"));
  await expect.poll(() => text()).toContain("Zodiac published.");
  expect(to("/api/owner/zodiac").at(-1)).toMatchObject({ slot: 2, base_version: 1, hide_animal: true });
  expect(to("/api/owner/zodiac").at(-1)).not.toHaveProperty("birth");
  expect(to("/api/owner/zodiac/publish").at(-1)).toMatchObject({ versions: { 1: 1, 2: 2 }, consent: [] });
});

test("Publish with consent sends the consented slot; another session's save in between is a conflict, not a publish", async () => {
  mount();
  await ready();
  srv.narrowing = { 1: 3 };
  await fill("zodiac-1-date", "1990-02-01");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => srv.partners[0].version).toBe(1);
  await userEvent.click(byId("zodiac-publish"));
  await expect.poll(() => byId<HTMLDialogElement>("zodiac-dialog").open).toBe(true);
  expect(byId("zodiac-dialog").textContent).toContain("from the basic signs");
  await userEvent.click(byId("zodiac-choice-1-consent"));
  srv.partners[1] = { ...srv.partners[1], version: 5 }; // saved elsewhere meanwhile
  await userEvent.click(byId("zodiac-confirm-publish"));
  await expect.poll(() => text()).toContain("Saved elsewhere.");
  expect(to("/api/owner/zodiac/publish").at(-1)).toMatchObject({ versions: { 1: 1, 2: null }, consent: [1] });
  expect(srv.published_at).toBeNull();
});

test("Remove asks first; Esc returns focus to Remove; confirming clears the record", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => byId("zodiac-1-remove")).toBeTruthy();
  await userEvent.click(byId("zodiac-1-remove"));
  await expect.poll(() => byId<HTMLDialogElement>("zodiac-dialog").open).toBe(true);
  expect(byId("zodiac-dialog").textContent).toContain("Remove birth data for [PARTNER_A]?");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement?.id).toBe("zodiac-1-remove");
  await userEvent.click(byId("zodiac-1-remove"));
  await userEvent.click(byId("zodiac-confirm-remove"));
  await expect.poll(() => text()).toContain("Birth data removed.");
  expect(to("/api/owner/zodiac").at(-1)).toMatchObject({ slot: 1, base_version: 1, birth: null });
});

test("the first system saves at once; a missing key answers with its own message and keeps the draft", async () => {
  mount();
  await ready();
  await userEvent.selectOptions(byId("zodiac-system"), "vietnamese");
  await expect.poll(() => to("/api/owner/zodiac/system")).toEqual([expect.objectContaining({ default_system: "vietnamese" })]);
  srv.answer["/api/owner/zodiac"] = [{ status: 503, body: { error: "birth_key_missing" } }];
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => text()).toContain("The date can't be saved right now");
  expect(byId<HTMLInputElement>("zodiac-1-date").value).toBe("1990-03-21");
});

test("an unreadable record: Date unavailable, the stored signs stay, a label save keeps the record", async () => {
  mount([{ ...empty(1), ...chart, version: 3, unavailable: true, birth: null }, empty(2)]);
  await ready();
  expect(text()).toContain("Date unavailable");
  expect(text()).toContain("Aries");
  await fill("zodiac-1-label", "[PARTNER_Y]");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(1);
  expect(to("/api/owner/zodiac")[0]).not.toHaveProperty("birth");
});

test("an unanswered save is retried with its request id; an edit after it gets a new one", async () => {
  mount();
  await ready();
  srv.answer["/api/owner/zodiac"] = [{ status: 503, body: null }, { status: 503, body: null }];
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => text()).toContain("Not saved. Your changes are still here.");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(2);
  await userEvent.click(byId("zodiac-1-details"));
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(3);
  const [a, b, c] = to("/api/owner/zodiac").map((x) => x.request_id);
  expect(b).toBe(a);
  expect(c).not.toBe(a);
});

test("a Publish conflict offers Reload in the publication panel; after it Publish goes through", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => srv.partners[0].version).toBe(1);
  srv.partners[1] = { ...srv.partners[1], version: 4 }; // saved elsewhere
  await userEvent.click(byId("zodiac-publish"));
  await expect.poll(() => text()).toContain("Saved elsewhere.");
  srv.partners[0] = { ...srv.partners[0], label: "[PARTNER_S]" }; // saved elsewhere too
  await fill("zodiac-2-label", "[PARTNER_D]"); // an unsaved edit
  await userEvent.click(byId("zodiac-publish-reload"));
  await expect.poll(() => has("zodiac-publish-reload")).toBe(false);
  expect(byId<HTMLInputElement>("zodiac-1-label").value).toBe("[PARTNER_S]"); // no edit: the saved value
  expect(byId<HTMLInputElement>("zodiac-2-label").value).toBe("[PARTNER_D]"); // the draft stays
  await fill("zodiac-2-label", "[PARTNER_B]");
  await userEvent.click(byId("zodiac-publish"));
  await expect.poll(() => text()).toContain("Zodiac published.");
  expect(to("/api/owner/zodiac/publish").at(-1)).toMatchObject({ versions: { 1: 1, 2: 4 } });
});

test("details shown with the animal warn as an exact birthday, and say it comes from the details", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-details"));
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => srv.partners[0].version).toBe(1);
  await userEvent.click(byId("zodiac-publish"));
  await expect.poll(() => byId<HTMLDialogElement>("zodiac-dialog").open).toBe(true);
  expect(byId("zodiac-dialog").textContent).toContain("Guests could work out [PARTNER_A]’s exact birthday from the details shown.");
});

test("the place list: 44 px options, and the active one is visibly marked", async () => {
  mount();
  await ready();
  await userEvent.type(byId("zodiac-1-place"), "ha");
  await expect.poll(() => byId("zodiac-1-place").getAttribute("aria-expanded")).toBe("true");
  await userEvent.keyboard("{ArrowDown}");
  const options = [...host.querySelectorAll<HTMLElement>("[role=option]")];
  expect(options.length).toBeGreaterThan(1);
  for (const o of options) expect(o.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  const look = (o: HTMLElement) => { const c = getComputedStyle(o); return `${c.backgroundColor} ${c.outlineStyle} ${c.color}`; };
  expect(look(options[0])).not.toBe(look(options[1]));
  expect(getComputedStyle(byId("zodiac-1-places")).listStyleType).toBe("none");
});

test("while a Publish is in flight, Save waits", async () => {
  mount();
  await ready();
  await fill("zodiac-1-date", "1990-03-21");
  await userEvent.click(byId("zodiac-1-save"));
  await expect.poll(() => srv.partners[0].version).toBe(1);
  let release!: (r: Reply) => void;
  srv.answer["/api/owner/zodiac/publish"] = [new Promise<Reply>((r) => (release = r))];
  await userEvent.click(byId("zodiac-publish"));
  await fill("zodiac-1-label", "[PARTNER_Q]");
  expect(byId("zodiac-1-save").getAttribute("aria-disabled")).toBe("true");
  await userEvent.keyboard("{Enter}"); // submit from the field: the form still reaches save()
  expect(to("/api/owner/zodiac")).toHaveLength(1);
  release({ status: 200, body: view() });
  await expect.poll(() => byId("zodiac-1-save").getAttribute("aria-disabled")).toBe(null);
});

test("while a save is in flight, Publish waits; a search with no match shows the status, not an empty list", async () => {
  mount();
  await ready();
  let release!: (r: Reply) => void;
  srv.answer["/api/owner/zodiac"] = [new Promise<Reply>((r) => (release = r))];
  await userEvent.click(byId("zodiac-1-save")); // an unchanged draft: still a save, and nothing reads as unsaved
  await expect.poll(() => to("/api/owner/zodiac").length).toBe(1);
  expect(byId("zodiac-publish").getAttribute("aria-disabled")).toBe("true");
  release({ status: 409, body: { error: "conflict" } });
  await userEvent.type(byId("zodiac-2-place"), "qqqq");
  await expect.poll(() => text()).toContain("No matching places.");
  expect(byId("zodiac-2-places").hidden).toBe(true);
});
