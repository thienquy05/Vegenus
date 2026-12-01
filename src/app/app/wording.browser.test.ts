import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { checkWording, wordingLength } from "@/lib/wording";
import { useOnline } from "./parts";
import { WordingView } from "./wording";
import "../../../themes/neutral/tokens.css"; // loaded by the root layout in the app

// O18 Wording in a real browser (editable wording §4; `.design/wording/` boards, CHECKS "Carried to build"). fetch is a
// small fake of the three copy routes, holding drafts, published text, versions and revisions the way owner_copy_save and
// owner_copy_publish do, so each test can check what was sent and what the server holds after the queue drains.
// Seven of the 27 keys with their seeded examples; placeholder names only.
type Lang = "en" | "vi";
const KEYS = [
  { key: "home.greeting", group: "home", max: 120, allowed: ["partner_a", "partner_b"], required: [], example: { en: "Welcome to our little corner of the world.", vi: "Chào mừng bạn đến góc nhỏ của chúng mình." } },
  { key: "home.days", group: "home", max: 120, allowed: ["days"], required: ["days"], example: { en: "Together for {days} days and counting.", vi: "Bên nhau {days} ngày và còn tiếp." } },
  { key: "home.scrollCue", group: "home", max: 120, allowed: [], required: [], example: { en: "Scroll to read our note.", vi: "Cuộn xuống để đọc lời nhắn." } },
  { key: "together.search", group: "together", max: 60, allowed: [], required: [], example: { en: "Find one of our places", vi: "Tìm một nơi của mình" } },
  { key: "wishes.button", group: "wishes", max: 24, allowed: [], required: [], example: { en: "Write to us", vi: "Viết cho tụi mình" } },
  { key: "tour.1.title", group: "tour", max: 60, allowed: ["partner_a", "partner_b"], required: [], example: { en: "Hi, we're {partner_a} and {partner_b}.", vi: "Chào bạn, tụi mình là {partner_a} và {partner_b}." } },
  { key: "page.title", group: "page", max: 60, allowed: ["partner_a", "partner_b"], required: [], example: { en: "{partner_a} & {partner_b}, our story", vi: "{partner_a} & {partner_b}, câu chuyện của tụi mình" } },
];
const LANGS: Lang[] = ["en", "vi"];
const IDS = KEYS.flatMap((k) => LANGS.map((l) => `${k.key}-${l}`));
const rowOf = (id: string) => KEYS.find((k) => id === `${k.key}-${id.slice(-2)}`)!;
const example = (id: string) => rowOf(id).example[id.slice(-2) as Lang];
const GREETING = "home.greeting-en";
const DAYS = "home.days-en";
const CUE_VI = "home.scrollCue-vi";

type Srv = { draft: Record<string, string | null>; published: Record<string, string | null>; versions: Record<string, number>; rev: number; publishedRev: number; defaultLang: Lang };
let srv: Srv;
const stored = (text: string) => text.normalize("NFC").trim() || null;
const complete = (map: Record<string, string | null>, lang: Lang) => IDS.filter((id) => id.endsWith(`-${lang}`)).every((id) => map[id]);
// Another session's save: a new draft, its version and the draft revision move.
function elsewhere(id: string, text: string | null) {
  srv.draft[id] = text;
  srv.versions[id]++;
  srv.rev++;
}
function readCopy() {
  return {
    status: 200,
    body: {
      copy: {
        draft_rev: srv.rev, published_rev: srv.publishedRev, published_at: "2026-01-01T00:00:00Z", default_lang: srv.defaultLang,
        label_a: "[PARTNER_A]", label_b: "[PARTNER_B]", keys: KEYS,
        fields: Object.fromEntries(KEYS.map((k) => [k.key, Object.fromEntries(LANGS.map((l) => {
          const id = `${k.key}-${l}`;
          return [l, { draft: srv.draft[id], published: srv.published[id], version: srv.versions[id] }];
        }))])),
      },
    },
  };
}
type Change = { key: string; lang: Lang; text: string; version: number };
function saveCopy({ changes }: { changes: Change[] }) {
  const conflicts = [];
  for (const { key, lang, text, version } of changes) {
    const id = `${key}-${lang}`;
    const rule = checkWording(text, rowOf(id));
    if (rule) return { status: 400, body: { error: "invalid", key, lang, rule } };
    if (version !== srv.versions[id] && stored(text) !== srv.draft[id]) conflicts.push({ key, lang, draft: srv.draft[id], version: srv.versions[id] });
  }
  if (conflicts.length) return { status: 409, body: { error: "conflict", rows: conflicts } };
  const base_rev = srv.rev;
  let changed = false;
  const rows = changes.map(({ key, lang, text }) => {
    const id = `${key}-${lang}`;
    if (stored(text) !== srv.draft[id]) {
      srv.draft[id] = stored(text);
      srv.versions[id]++;
      changed = true;
    }
    return { key, lang, draft: srv.draft[id], version: srv.versions[id] };
  });
  if (changed) srv.rev++;
  return { status: 200, body: { saved: { base_rev, draft_rev: srv.rev, rows } } };
}
function publishCopy({ expected_draft_rev }: { expected_draft_rev: number }) {
  if (expected_draft_rev !== srv.rev) return { status: 409, body: { error: "conflict" } };
  if (srv.publishedRev !== srv.rev) {
    if (!complete(srv.draft, srv.defaultLang)) return { status: 409, body: { error: "default_incomplete" } };
    srv.published = { ...srv.draft };
    srv.publishedRev = srv.rev;
  }
  return { status: 200, body: { published: { published_rev: srv.publishedRev, published_at: "2026-01-02T00:00:00Z", languages: LANGS.filter((l) => complete(srv.published, l)) } } };
}

type Reply = { status: number; body?: unknown } | "network";
let sent: { url: string; body: Record<string, unknown> }[] = [];
let overrides: Record<string, Reply[]> = {};
let gates: Record<string, Promise<void>[]> = {};
// Fresh after setup: every example published; drafts may differ (null: empty).
function serve(drafts: Record<string, string | null> = {}, defaultLang: Lang = "en") {
  const published = Object.fromEntries(IDS.map((id) => [id, example(id)]));
  const changed = Object.keys(drafts).length;
  srv = { draft: { ...published, ...drafts }, published, versions: Object.fromEntries(IDS.map((id) => [id, id in drafts ? 2 : 1])), rev: 1 + changed, publishedRev: 1, defaultLang };
  sent = [];
  overrides = {};
  gates = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      const gate = gates[url]?.shift();
      if (gate) await gate;
      const reply =
        overrides[url]?.shift() ??
        (url === "/api/owner/copy/get" ? readCopy() : url === "/api/owner/copy" ? saveCopy(body) : url === "/api/owner/copy/publish" ? publishCopy(body) : undefined);
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(JSON.stringify(reply.body ?? null), { status: reply.status });
    }),
  );
}
const answer = (url: string, ...replies: Reply[]) => (overrides[url] = [...(overrides[url] ?? []), ...replies]);
function hold(url: string) {
  let release!: () => void;
  (gates[url] ??= []).push(new Promise<void>((resolve) => (release = resolve)));
  return release;
}
const to = (url: string) => sent.filter((c) => c.url === url);
const saves = () => to("/api/owner/copy").map((c) => c.body.changes);

let root: Root | null = null;
let host: HTMLElement;
afterEach(async () => {
  root?.unmount();
  root = null;
  host?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { onLine?: boolean }).onLine;
  document.documentElement.style.fontSize = "";
  await page.viewport(414, 896);
});
function mount(lang?: Lang) {
  const onBack = vi.fn();
  const onSetup = vi.fn();
  function Harness() {
    const online = useOnline();
    return createElement(WordingView, { offline: !online, lang, onBack, onSetup });
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Harness));
  return { onBack, onSetup };
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`#${CSS.escape(id)}`)!;
const has = (id: string) => !!host.querySelector(`#${CSS.escape(id)}`);
const shown = (id: string) => expect.poll(() => has(id)).toBe(true);
const focused = (id: string) => expect.poll(() => document.activeElement?.id).toBe(id);
const value = (id: string) => byId<HTMLInputElement>(id).value;
const text = (id: string) => byId(id)?.textContent ?? "";
const disabled = (id: string) => byId(id).getAttribute("aria-disabled") === "true" || byId<HTMLButtonElement>(id).disabled;
const described = (id: string) =>
  (byId(id).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((d) => byId(d)?.textContent ?? "").join(" ");
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
async function ready(lang?: Lang) {
  const props = mount(lang);
  await shown("wording-publish");
  return props;
}
async function edit(id: string, words: string) {
  await userEvent.fill(byId(id), words);
}
async function enter(id: string, words: string) {
  await edit(id, words);
  await userEvent.keyboard("{Enter}");
}
const openGroup = (group: string) => userEvent.click(byId(`wording-group-${group}-summary`));
const settled = () => expect.poll(() => text("wording-edit-status")).toContain("No unsaved edits");

test("O18 draws every key from one read: groups in editor order, both languages per row, examples as placeholders, counters and the strip; Publish waits with its reason", async () => {
  serve();
  await ready();
  await focused("wording-title");
  expect(sent).toEqual([{ url: "/api/owner/copy/get", body: {} }]);
  expect([...host.querySelectorAll("details[id^='wording-group-']")].map((d) => d.id)).toEqual(
    ["home", "together", "wishes", "tour", "page"].map((g) => `wording-group-${g}`),
  );
  expect(byId<HTMLDetailsElement>("wording-group-home").open).toBe(true);
  expect(value(GREETING)).toBe(example(GREETING));
  expect(byId(GREETING).getAttribute("placeholder")).toBe(example(GREETING));
  expect(byId("home.greeting-vi").getAttribute("lang")).toBe("vi");
  expect(text(`${DAYS}-count`)).toContain(`${wordingLength(example(DAYS))} of 120 characters`);
  expect(described(DAYS)).toContain(`${wordingLength(example(DAYS))} of 120 characters`);
  expect(text("wording-group-home")).toContain("Required token: {days}");
  expect(text("wording-progress-en")).toContain("7 of 7 saved");
  expect(text("wording-progress-en")).toContain("Available to guests");
  expect(text("wording-progress-en")).toContain("Default language");
  expect(text("wording-progress-vi")).not.toContain("Default language");
  expect(text("wording-edit-status")).toContain("No unsaved edits");
  expect(text("wording-draft-status")).toContain("No saved drafts to publish");
  expect(disabled("wording-publish")).toBe(true);
  expect(described("wording-publish")).toContain("Guests already have the latest wording.");
  expect(host.textContent).toContain("Guests can see this wording after you publish it.");
  expect(text("wording-sample")).toContain("[PARTNER_A] & [PARTNER_B]");
});

test("typing shows the count, the unsaved status and each rule's plain message on the field; an invalid field is never sent", async () => {
  serve();
  await ready();
  const cases: [string, string][] = [
    ["Together for many days", "Add {days} to this text."],
    ["Visit www.example.invalid", "Remove angle brackets or links."],
    ["Together for {{days}} days", "Fix or remove the misplaced braces."],
    ["Together for {day} days", "Remove the code this field doesn’t allow."],
    ["Together for {days} days. ".repeat(6), "Use 120 characters or fewer."],
    [`Together for {days}${String.fromCharCode(0x2028)}days`, "Remove line breaks, tabs or hidden control characters."],
  ];
  for (const [words, message] of cases) {
    await edit(DAYS, words);
    expect(byId(DAYS).getAttribute("aria-invalid")).toBe("true");
    expect(described(DAYS)).toContain(message);
  }
  expect(text(`${DAYS}-count`)).toContain(`${wordingLength(cases[5][0])} of 120 characters`);
  await edit(DAYS, cases[4][0]);
  expect(text(`${DAYS}-count`)).toContain(`${wordingLength(cases[4][0])} of 120 characters`);
  expect(text(`${DAYS}-status`)).toContain("Edit not saved");
  expect(text("wording-edit-status")).toContain("Unsaved edits");
  expect(described("wording-publish")).toContain("Save or resolve your edits before publishing.");
  await userEvent.keyboard("{Enter}");
  await userEvent.click(byId("wording-title"));
  expect(saves()).toEqual([]);
  // A pasted line break is kept so its error shows, instead of the browser dropping it silently.
  const data = new DataTransfer();
  data.setData("text/plain", `Hello${String.fromCharCode(10)}friends`);
  byId<HTMLInputElement>(GREETING).focus();
  byId<HTMLInputElement>(GREETING).select();
  byId(GREETING).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  await expect.poll(() => described(GREETING)).toContain("Remove line breaks, tabs or hidden control characters.");
  // A refusal from the server shows on the field it names while the field still holds the refused text.
  await edit(GREETING, "Hello there");
  answer("/api/owner/copy", { status: 400, body: { error: "invalid", key: "home.greeting", lang: "en", rule: "markup" } });
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => described(GREETING)).toContain("Remove angle brackets or links.");
  expect(srv.draft[GREETING]).toBe(example(GREETING));
});

test("Enter saves the field with the version it was read at; the strip then shows a saved draft to publish and the preview the new text", async () => {
  serve();
  await ready();
  const words = "Come in, {partner_a} and {partner_b} are glad you are here.";
  await enter(GREETING, words);
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Draft saved");
  expect(saves()).toEqual([[{ key: "home.greeting", lang: "en", text: words, version: 1 }]]);
  expect(srv.draft[GREETING]).toBe(words);
  expect(text("wording-edit-status")).toContain("No unsaved edits");
  expect(text("wording-draft-status")).toContain("Saved drafts to publish");
  expect(disabled("wording-publish")).toBe(false);
  expect(text("wording-sample")).toContain("Come in, [PARTNER_A] and [PARTNER_B] are glad you are here.");
  // The same text again is not sent.
  await userEvent.keyboard("{Enter}");
  await userEvent.click(byId("wording-title"));
  expect(saves()).toHaveLength(1);
});

test("leaving a field saves it once focus passes its own token chips, Use example and Clear", async () => {
  serve();
  await ready();
  await edit(GREETING, "Hello from both of us");
  for (const id of [`${GREETING}-token-partner_a`, `${GREETING}-token-partner_b`, `${GREETING}-example`, `${GREETING}-clear`]) {
    await userEvent.tab();
    await focused(id);
  }
  expect(saves()).toEqual([]);
  await userEvent.tab();
  await focused("home.greeting-vi");
  await expect.poll(() => saves()).toEqual([[{ key: "home.greeting", lang: "en", text: "Hello from both of us", version: 1 }]]);
  // A chip inserts its token at the caret and keeps focus in the field.
  await edit(GREETING, "Hi ");
  await userEvent.click(byId(`${GREETING}-token-partner_a`));
  await focused(GREETING);
  expect(value(GREETING)).toBe("Hi {partner_a}");
});

// The theme fonts ship no italic body face (design 4 §8), so an italic note would be a slant the browser fakes.
test("an empty field shows in the themed preview as an upright, muted note (T4.1 review)", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${GREETING}-clear`));
  const note = () => [...byId("wording-sample").querySelectorAll<HTMLElement>("*")]
    .find((el) => el.children.length === 0 && el.textContent === "This field is empty.");
  await expect.poll(note).toBeTruthy();
  expect(getComputedStyle(note()!).fontStyle).toBe("normal");
  expect(getComputedStyle(note()!).color).not.toBe(getComputedStyle(byId("wording-sample")).color);
});

test("Use example and Clear save at once; Use all examples sends one call for the group's changed fields in that language", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${CUE_VI}-clear`));
  await expect.poll(() => srv.draft[CUE_VI]).toBe(null);
  expect(saves()).toEqual([[{ key: "home.scrollCue", lang: "vi", text: "", version: 1 }]]);
  expect(value(CUE_VI)).toBe("");
  await expect.poll(() => text("wording-progress-vi")).toContain("6 of 7 saved");
  await userEvent.click(byId("home.days-vi-clear"));
  await expect.poll(() => srv.draft["home.days-vi"]).toBe(null);
  await userEvent.click(byId("wording-examples-home-vi"));
  await expect.poll(() => saves()).toHaveLength(3);
  expect(saves()[2]).toEqual([
    { key: "home.days", lang: "vi", text: example("home.days-vi"), version: 2 },
    { key: "home.scrollCue", lang: "vi", text: example(CUE_VI), version: 2 },
  ]);
  await expect.poll(() => srv.draft[CUE_VI]).toBe(example(CUE_VI));
  await expect.poll(() => text("wording-progress-vi")).toContain("7 of 7 saved");
  await userEvent.click(byId(`${CUE_VI}-clear`));
  await userEvent.click(byId(`${CUE_VI}-example`));
  await expect.poll(() => srv.draft[CUE_VI]).toBe(example(CUE_VI));
  expect(text("wording-replace-help")).toContain("Using all examples replaces the text in that group or language.");
  // Each group's two shortcuts look alike, so each sits under its visible language name (the board's group header).
  for (const [l, name] of [["en", "English / Tiếng Anh"], ["vi", "Vietnamese / Tiếng Việt"]]) {
    const label = byId(`wording-bulk-home-${l}`).querySelector("strong");
    expect(label?.textContent).toBe(name);
    expect(label?.getBoundingClientRect().height).toBeGreaterThan(1);
    expect(byId(`wording-bulk-home-${l}`).contains(byId(`wording-examples-home-${l}`))).toBe(true);
  }
});

test("one save at a time: an edit made while a save runs is queued and sent after it, against the new version", async () => {
  serve();
  await ready();
  const release = hold("/api/owner/copy");
  await enter(GREETING, "First words");
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Saving…");
  await enter(GREETING, "Second words");
  await enter(DAYS, "Day {days} of us");
  expect(saves()).toHaveLength(1);
  release();
  await expect.poll(() => saves()).toHaveLength(3);
  expect(saves()[1]).toEqual([{ key: "home.greeting", lang: "en", text: "Second words", version: 2 }]);
  expect(saves()[2]).toEqual([{ key: "home.days", lang: "en", text: "Day {days} of us", version: 1 }]);
  await settled();
  expect(srv.draft[GREETING]).toBe("Second words");
  expect(srv.draft[DAYS]).toBe("Day {days} of us");
});

// CHECKS "Carried to build": a save runs, Clear is queued, then the save meets a conflict.
async function clearQueuedThenConflict() {
  serve();
  await ready();
  elsewhere(GREETING, "Saved in the other tab");
  const release = hold("/api/owner/copy");
  await enter(GREETING, "Mine");
  await userEvent.click(byId(`${GREETING}-clear`));
  expect(value(GREETING)).toBe(""); // the replacement shows at the click
  release();
  await expect.poll(() => byId<HTMLDialogElement>("wording-dialog").open).toBe(true);
  await focused("wording-dialog-title");
  expect(text("wording-dialog")).toContain("This wording changed in another session");
  expect(text(`${GREETING}-mine`)).toContain("Empty");
  expect(text(`${GREETING}-theirs`)).toContain("Saved in the other tab");
  expect(saves()).toEqual([[{ key: "home.greeting", lang: "en", text: "Mine", version: 1 }]]); // the queued Clear went with its batch
}

test("queued Clear, then a conflict: Use saved takes the other session's text and sends nothing more", async () => {
  await clearQueuedThenConflict();
  await userEvent.click(byId(`${GREETING}-use-saved`));
  await focused(GREETING);
  expect(byId<HTMLDialogElement>("wording-dialog").open).toBe(false);
  expect(value(GREETING)).toBe("Saved in the other tab");
  await userEvent.click(byId("wording-title"));
  expect(saves()).toHaveLength(1);
  expect(srv.draft[GREETING]).toBe("Saved in the other tab");
  // The other session's save is unseen until the drafts are read again.
  expect(described("wording-publish")).toContain("Reload the drafts to review them before publishing.");
});

test("queued Clear, then a conflict: Keep mine sends the reviewed empty text against the returned version", async () => {
  await clearQueuedThenConflict();
  await userEvent.click(byId(`${GREETING}-keep`));
  await expect.poll(() => saves()).toHaveLength(2);
  expect(saves()[1]).toEqual([{ key: "home.greeting", lang: "en", text: "", version: 2 }]);
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Draft saved");
  expect(srv.draft[GREETING]).toBe(null);
  expect(value(GREETING)).toBe("");
  expect(disabled("wording-publish")).toBe(true);
  await userEvent.click(byId("wording-reload"));
  await expect.poll(() => described("wording-publish")).toContain("Fill every field in the default language before publishing.");
});

test("a conflict discards the whole queued batch that holds the field; its other edits stay unsaved for an explicit retry", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${DAYS}-clear`));
  await expect.poll(() => srv.draft[DAYS]).toBe(null);
  elsewhere(GREETING, "Saved in the other tab");
  const release = hold("/api/owner/copy");
  await enter(GREETING, "Mine");
  await userEvent.click(byId("wording-examples-home-en"));
  expect(value(DAYS)).toBe(example(DAYS));
  release();
  await expect.poll(() => byId<HTMLDialogElement>("wording-dialog").open).toBe(true);
  expect(saves()).toHaveLength(2);
  await userEvent.click(byId(`${GREETING}-use-saved`));
  expect(value(DAYS)).toBe(example(DAYS));
  expect(text(`${DAYS}-status`)).toContain("Edit not saved");
  expect(srv.draft[DAYS]).toBe(null);
  expect(text("wording-edit-status")).toContain("Unsaved edits");
  byId<HTMLInputElement>(DAYS).focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => srv.draft[DAYS]).toBe(example(DAYS));
  expect(saves()[2]).toEqual([{ key: "home.days", lang: "en", text: example(DAYS), version: 2 }]);
});

test("a failed save keeps the edit with Try again, which repeats it; offline keeps editing but holds saves and Publish", async () => {
  serve();
  await ready();
  answer("/api/owner/copy", { status: 503 }, "network");
  await enter(GREETING, "Kept words");
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Not saved. Your changes are still here.");
  await userEvent.click(byId(`${GREETING}-retry`));
  await expect.poll(() => saves()).toHaveLength(2);
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Not saved. Your changes are still here.");
  await userEvent.click(byId(`${GREETING}-retry`));
  await expect.poll(() => srv.draft[GREETING]).toBe("Kept words");
  expect(saves()[2]).toEqual([{ key: "home.greeting", lang: "en", text: "Kept words", version: 1 }]);

  offline(true);
  await expect.poll(() => host.textContent).toContain("Your edits are still here. Reconnect to save or publish.");
  await enter(DAYS, "Day {days} offline");
  expect(value(DAYS)).toBe("Day {days} offline");
  byId(`${CUE_VI}-clear`).click(); // aria-disabled: Playwright would refuse to click it
  expect(value(CUE_VI)).toBe(example(CUE_VI));
  expect(disabled(`${CUE_VI}-clear`)).toBe(true);
  expect(disabled("wording-publish")).toBe(true);
  expect(described("wording-publish")).toContain("Reconnect to save or publish.");
  expect(saves()).toHaveLength(3);
  expect(text(`${DAYS}-status`)).toContain("Not saved. Your changes are still here.");
  expect(disabled(`${DAYS}-retry`)).toBe(true);
  offline(false);
  await expect.poll(() => disabled(`${DAYS}-retry`)).toBe(false);
  await userEvent.click(byId(`${DAYS}-retry`));
  await expect.poll(() => srv.draft[DAYS]).toBe("Day {days} offline");
});

test("a save whose base_rev is not the revision this screen read locks Publish until Reload drafts reads again", async () => {
  serve();
  await ready();
  elsewhere(CUE_VI, "Cuộn xuống nhé.");
  await enter(GREETING, "Our words");
  await expect.poll(() => text(`${GREETING}-status`)).toContain("Draft saved");
  expect(disabled("wording-publish")).toBe(true);
  expect(described("wording-publish")).toContain("Another session saved wording. Reload the drafts to review them before publishing.");
  expect(value(CUE_VI)).toBe(example(CUE_VI));
  await userEvent.click(byId("wording-reload"));
  await expect.poll(() => value(CUE_VI)).toBe("Cuộn xuống nhé.");
  await focused("wording-title");
  expect(has("wording-reload")).toBe(false);
  expect(disabled("wording-publish")).toBe(false);
  expect(value(GREETING)).toBe("Our words");
  expect(to("/api/owner/copy/get")).toHaveLength(2);
});

test("Publish asks first when the other language is incomplete, names the drafts it reviewed, then reads again", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${CUE_VI}-clear`));
  await expect.poll(() => srv.draft[CUE_VI]).toBe(null);
  await userEvent.click(byId("wording-publish"));
  await focused("wording-dialog-cancel");
  expect(text("wording-dialog")).toContain("Publish with missing translations?");
  expect(text("wording-dialog")).toContain("Vietnamese will be unavailable to guests. Guests who chose Vietnamese will see English.");
  await userEvent.keyboard("{Escape}");
  await focused("wording-publish");
  expect(to("/api/owner/copy/publish")).toEqual([]);
  await userEvent.click(byId("wording-publish"));
  await userEvent.click(byId("wording-dialog-act"));
  await expect.poll(() => text("wording-feedback")).toContain("Wording published.");
  expect(to("/api/owner/copy/publish").map((c) => c.body)).toEqual([{ expected_draft_rev: 2 }]);
  expect(srv.published[CUE_VI]).toBe(null);
  await expect.poll(() => to("/api/owner/copy/get")).toHaveLength(2);
  await expect.poll(() => text("wording-progress-vi")).toContain("Unavailable to guests");
  expect(text("wording-draft-status")).toContain("No saved drafts to publish");
  await focused("wording-title");
  // The re-read took the versions publishing moved, so the next save is not a conflict.
  await enter(GREETING, "After publishing");
  await expect.poll(() => srv.draft[GREETING]).toBe("After publishing");
  expect(text("wording-feedback")).not.toContain("Wording published.");
});

test("both languages complete: Publish sends at once, with no question", async () => {
  serve();
  await ready();
  await enter(GREETING, "Fresh words");
  await expect.poll(() => disabled("wording-publish")).toBe(false);
  await userEvent.click(byId("wording-publish"));
  await expect.poll(() => text("wording-feedback")).toContain("Wording published.");
  expect(srv.published[GREETING]).toBe("Fresh words");
  expect(byId<HTMLDialogElement>("wording-dialog").open).toBe(false);
});

test("Publish refusals keep the published text: a conflict offers Reload drafts, a failure says the drafts are kept", async () => {
  serve();
  await ready();
  await enter(GREETING, "Fresh words");
  await expect.poll(() => disabled("wording-publish")).toBe(false);
  srv.rev++; // another session saved since
  await userEvent.click(byId("wording-publish"));
  await focused("wording-reload");
  expect(described("wording-publish")).toContain("Another session saved wording. Reload the drafts to review them before publishing.");
  expect(srv.published[GREETING]).toBe(example(GREETING));
  expect(text("wording-progress-en")).toContain("Available to guests");
  await userEvent.click(byId("wording-reload"));
  await expect.poll(() => disabled("wording-publish")).toBe(false);
  answer("/api/owner/copy/publish", { status: 503 });
  await userEvent.click(byId("wording-publish"));
  await expect.poll(() => text("wording-feedback")).toContain("Wording could not be published. Your drafts are still saved.");
  expect(srv.published[GREETING]).toBe(example(GREETING));
  expect(value(GREETING)).toBe("Fresh words");
});

test("a default_incomplete refusal reads again and focuses the first empty field in the page's default language", async () => {
  serve({ [CUE_VI]: null, "together.search-vi": null });
  await ready();
  srv.defaultLang = "vi"; // the page language changed without a copy save
  await userEvent.click(byId("wording-publish"));
  await userEvent.click(byId("wording-dialog-act"));
  await focused(CUE_VI);
  expect(srv.published[CUE_VI]).toBe(example(CUE_VI));
  expect(byId("wording-filter").getAttribute("aria-pressed")).toBe("true");
  expect(byId<HTMLDetailsElement>("wording-group-together").open).toBe(true);
  expect(text("wording-progress-vi")).toContain("Default language");
  await expect.poll(() => described("wording-publish")).toContain("Fill every field in the default language before publishing.");
});

test("Publish waits while the default language has an empty field", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${GREETING}-clear`));
  await expect.poll(() => srv.draft[GREETING]).toBe(null);
  expect(disabled("wording-publish")).toBe(true);
  await expect.poll(() => described("wording-publish")).toContain("Fill every field in the default language before publishing.");
  byId("wording-publish").click(); // aria-disabled: Playwright would refuse to click it
  expect(to("/api/owner/copy/publish")).toEqual([]);
});

test("401 offers Sign in again in a new tab and Try again, which reads again and keeps the edits", async () => {
  serve();
  answer("/api/owner/copy/get", { status: 401 });
  mount();
  await shown("wording-signin");
  expect(text("wording-error")).toContain("Your session expired.");
  expect(byId("wording-signin").getAttribute("href")).toBe("/login?next=%2Fapp");
  expect(byId("wording-signin").getAttribute("target")).toBe("_blank");
  await userEvent.click(byId("wording-retry"));
  await shown(GREETING);
  answer("/api/owner/copy", { status: 401 });
  await enter(GREETING, "Kept through sign-in");
  await shown("wording-signin");
  expect(has(GREETING)).toBe(false);
  await userEvent.click(byId("wording-retry"));
  await shown(GREETING);
  expect(value(GREETING)).toBe("Kept through sign-in");
  expect(text(`${GREETING}-status`)).toContain("Not saved. Your changes are still here.");
  expect(has(`${GREETING}-retry`)).toBe(true);
});

test("403 removes the editor and offers Log out; setup_not_finished offers Open setup, on read, save and publish", async () => {
  serve();
  answer("/api/owner/copy/get", { status: 403 });
  mount();
  await shown("wording-logout");
  expect(text("wording-error")).toContain("Access is no longer available.");
  expect(byId("wording-logout").closest("form")?.getAttribute("action")).toBe("/api/owner/logout");
  expect(has(GREETING)).toBe(false);
  root?.unmount();
  host.remove();

  serve();
  answer("/api/owner/copy/get", { status: 409, body: { error: "setup_not_finished" } });
  let { onSetup } = mount();
  await shown("wording-setup");
  expect(host.textContent).toContain("Finish setup first.");
  await userEvent.click(byId("wording-setup"));
  expect(onSetup).toHaveBeenCalledOnce();
  root?.unmount();
  host.remove();

  serve();
  ({ onSetup } = await ready());
  answer("/api/owner/copy", { status: 409, body: { error: "setup_not_finished" } });
  await enter(GREETING, "Too soon");
  await shown("wording-setup");
  root?.unmount();
  host.remove();

  serve();
  await ready();
  await enter(GREETING, "Fresh words");
  await expect.poll(() => disabled("wording-publish")).toBe(false);
  answer("/api/owner/copy/publish", { status: 403 });
  await userEvent.click(byId("wording-publish"));
  await shown("wording-logout");
});

test("?lang=vi opens the groups with empty Vietnamese fields, shows only those and focuses the first; the preview starts in Vietnamese", async () => {
  serve({ [CUE_VI]: null, "together.search-vi": null });
  await ready("vi");
  await focused(CUE_VI);
  expect(byId("wording-filter").getAttribute("aria-pressed")).toBe("true");
  expect(byId<HTMLDetailsElement>("wording-group-together").open).toBe(true);
  expect(byId("home.scrollCue-en").closest("[data-field]")?.hasAttribute("hidden")).toBe(true);
  expect(has(GREETING)).toBe(false);
  expect(byId("wording-lang-vi").getAttribute("aria-pressed")).toBe("true");
  // Show empty fields only, off: every field again.
  await userEvent.click(byId("wording-filter"));
  await shown(GREETING);
  root?.unmount();
  host.remove();
  serve();
  await ready("en");
  await focused("wording-title");
  expect(byId("wording-filter").getAttribute("aria-pressed")).toBe("false");
  await userEvent.click(byId("wording-filter"));
  await expect.poll(() => host.textContent).toContain("Every field has text.");
});

test("Back asks first while edits are unsaved or a save runs (Stay focused, Escape returns to Back); with none it leaves at once", async () => {
  serve();
  const { onBack } = await ready();
  await edit(GREETING, "Not saved yet");
  await userEvent.click(byId("wording-back"));
  await focused("wording-dialog-cancel");
  expect(saves()).toEqual([]); // Back does not save the field it leaves
  expect(text("wording-dialog")).toContain("Leave the wording editor?");
  expect(text("wording-dialog")).toContain("Leaving discards your unsaved edits.");
  const leaving = new Event("beforeunload", { cancelable: true });
  dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  await userEvent.keyboard("{Escape}");
  await focused("wording-back");
  expect(value(GREETING)).toBe("Not saved yet");
  const release = hold("/api/owner/copy");
  byId<HTMLInputElement>(GREETING).focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(byId("wording-back"));
  await expect.poll(() => text("wording-dialog")).toContain("Unsaved edits will be lost. A request already sent may still take effect.");
  await userEvent.click(byId("wording-dialog-act"));
  expect(onBack).toHaveBeenCalledOnce();
  release();
  root?.unmount();
  host.remove();

  serve();
  const second = await ready();
  await userEvent.click(byId("wording-back"));
  expect(second.onBack).toHaveBeenCalledOnce();
  const calm = new Event("beforeunload", { cancelable: true });
  dispatchEvent(calm);
  expect(calm.defaultPrevented).toBe(false);
});

test("the compare panel closes with Escape back to its opener and blocks Keep mine offline", async () => {
  await clearQueuedThenConflict();
  await userEvent.keyboard("{Escape}");
  await focused("wording-compare");
  expect(byId(GREETING).hasAttribute("readonly")).toBe(true);
  expect(text(`${GREETING}-status`)).toContain("Compare this edit");
  await userEvent.click(byId(`${GREETING}-compare`));
  await focused("wording-dialog-title");
  offline(true);
  await expect.poll(() => disabled(`${GREETING}-keep`)).toBe(true);
  byId(`${GREETING}-keep`).click(); // aria-disabled: Playwright would refuse to click it
  expect(saves()).toHaveLength(1);
  await userEvent.click(byId("wording-dialog-close"));
  await focused(`${GREETING}-compare`);
});

test("the guest preview follows the focused field, its theme and language buttons, fills tokens and marks an empty field", async () => {
  serve({ "home.scrollCue-en": null });
  await ready();
  await userEvent.click(byId("wording-preview-summary")); // folded after the form on phones
  expect(byId("wording-sample").getAttribute("data-theme")).toBe("a_dreamy");
  await userEvent.click(byId("wording-theme-c_cozy"));
  expect(byId("wording-theme-c_cozy").getAttribute("aria-pressed")).toBe("true");
  expect(byId("wording-sample").getAttribute("data-theme")).toBe("c_cozy");
  byId<HTMLInputElement>("home.scrollCue-vi").focus();
  await expect.poll(() => byId<HTMLSelectElement>("wording-preview-spot").value).toBe("home.scrollCue");
  expect(text("wording-sample")).toContain("This field is empty.");
  await userEvent.click(byId("wording-lang-vi"));
  expect(byId("wording-sample").getAttribute("lang")).toBe("vi");
  expect(text("wording-sample")).toContain(example(CUE_VI));
  await openGroup("tour");
  await userEvent.click(byId("wording-spot-tour.1.title"));
  await focused("wording-preview-title");
  expect(text("wording-sample")).toContain("Chào bạn, tụi mình là [PARTNER_A] và [PARTNER_B].");
  expect(byId("wording-sample").querySelectorAll("[data-token]")).toHaveLength(2);
  expect(text(`${GREETING}-count`)).toContain(`${wordingLength(example(GREETING))} of 120 characters`);
});

test("long Vietnamese at 320 px with 200 % text: the echo shows it whole, nothing scrolls sideways and every target stays 44 px", async () => {
  serve();
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = "200%";
  await ready();
  const long = "Chào mừng bạn đã ghé thăm góc nhỏ lưu giữ những kỷ niệm mà chúng mình luôn muốn mang theo.";
  await edit("home.greeting-vi", long);
  expect(text("home.greeting-vi-echo")).toBe(long);
  expect(getComputedStyle(byId("home.greeting-vi-echo")).display).not.toBe("none");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  for (const el of host.querySelectorAll<HTMLElement>("main button, main a, main input, main select, main summary")) {
    const box = el.getBoundingClientRect();
    if (!box.width) continue;
    expect(box.height, el.id || el.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(44);
    expect(box.width, el.id || el.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(44);
    expect(box.right, el.id || el.outerHTML.slice(0, 60)).toBeLessThanOrEqual(320.5);
  }
});

// T3.8b review fixes.
test("a 401 during a save marks the sent and the queued fields Not saved, each with Try again, after signing in", async () => {
  serve();
  await ready();
  const release = hold("/api/owner/copy");
  answer("/api/owner/copy", { status: 401 });
  await enter(GREETING, "Sent before the 401");
  await enter(DAYS, "Queued {days} behind it");
  release();
  await shown("wording-signin");
  await userEvent.click(byId("wording-retry"));
  await shown(GREETING);
  for (const id of [GREETING, DAYS]) {
    expect(text(`${id}-status`)).toContain("Not saved. Your changes are still here.");
    expect(has(`${id}-retry`)).toBe(true);
  }
  await userEvent.click(byId(`${DAYS}-retry`));
  await expect.poll(() => srv.draft[DAYS]).toBe("Queued {days} behind it");
});

test("Use all examples leaves out a field with an open conflict and saves the rest", async () => {
  serve();
  await ready();
  await userEvent.click(byId(`${DAYS}-clear`));
  await expect.poll(() => srv.draft[DAYS]).toBe(null);
  elsewhere(GREETING, "Saved in the other tab");
  await enter(GREETING, "Mine");
  await expect.poll(() => byId<HTMLDialogElement>("wording-dialog").open).toBe(true);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(byId("wording-examples-home-en"));
  await expect.poll(() => srv.draft[DAYS]).toBe(example(DAYS));
  expect(saves().at(-1)).toEqual([{ key: "home.days", lang: "en", text: example(DAYS), version: 2 }]);
  expect(value(GREETING)).toBe("Mine");
});

test("the character counter is described by the field, not announced on every keystroke", async () => {
  serve();
  await ready();
  expect(byId(`${GREETING}-count`).hasAttribute("aria-live")).toBe(false);
  expect(byId(GREETING).getAttribute("aria-describedby")).toContain(`${GREETING}-count`);
});

test("leaving O18 opened at /app/wording puts the address back to /app, so a reload does not reopen it", async () => {
  const start = location.href;
  history.replaceState(null, "", "/app/wording?lang=vi");
  try {
    serve();
    const { onBack } = await ready();
    await userEvent.click(byId("wording-back"));
    expect(onBack).toHaveBeenCalledOnce();
    expect(location.pathname + location.search).toBe("/app");
  } finally {
    history.replaceState(null, "", start);
  }
});
