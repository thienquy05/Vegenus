import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { Row } from "@/lib/content";
import { Content } from "./content";

// O4 Move pin (T4.5; `.design/together/MAP.md` "O4 editor and transaction behavior"; COPY.md together.map.*). The
// Together list says where each place stands on the map; a published pin moves to a free slot through a small dialog.
// fetch is replaced: each route answers from a queue, and every request is kept. Placeholder data only.
const P = "00000000-0000-0000-0000-0000000000c1";
const Q = "00000000-0000-0000-0000-0000000000c2";
const D = "00000000-0000-0000-0000-0000000000c3";
const N = "00000000-0000-0000-0000-0000000000c4";
const L = "00000000-0000-0000-0000-0000000000c5";
const ANCHORS = Array.from({ length: 40 }, (_, i) => [1000 + i * 200, 2000 + i * 100]);
const row = (id: string, title: string, status: Row["status"], slot: number | null, version = 1): Row => ({
  id, kind: "milestone", status, lang: "en", title, event_date: "2020-01-01", date_precision: "day", unpublished_changes: false,
  version, map_slot: slot, map_x: slot === null ? null : ANCHORS[slot][0], map_y: slot === null ? null : ANCHORS[slot][1],
});
const ROWS: Row[] = [
  row(P, "Place one", "published", 0, 3),
  row(Q, "Place two", "published", 1),
  row(D, "Place three", "draft", 2),
  row(N, "Place four", "draft", null),
  row(L, "Place five", "published", null),
];
const list = (rows: Row[]) => ({ status: 200, body: { items: rows, anchors: ANCHORS } });

type Answer = { status: number; body?: unknown } | "network";
type Reply = Answer | Promise<Answer>; // a promise holds the answer back until the test resolves it
let calls: { url: string; body: Record<string, unknown> | null }[] = [];
function serve(routes: Record<string, Reply[]>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      const reply = await routes[url]?.shift();
      if (!reply || reply === "network") throw new TypeError(`no answer for ${url}`);
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
    }),
  );
}

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  delete (navigator as { onLine?: boolean }).onLine;
});
async function open() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(Content, { initialSection: "together", onBack: vi.fn(), onOpen: vi.fn(), onSignedOut: vi.fn() }));
  await expect.poll(() => host.querySelectorAll("article").length).toBeGreaterThan(0);
}
function offline(on: boolean) {
  if (on) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  else delete (navigator as { onLine?: boolean }).onLine;
  dispatchEvent(new Event(on ? "offline" : "online"));
}
const article = (title: string) => [...host.querySelectorAll("article")].find((a) => a.textContent?.includes(title))!;
const dialog = () => host.querySelector<HTMLDialogElement>("dialog[open]");
const button = (label: string, scope: ParentNode = dialog() ?? host) =>
  [...scope.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const picker = () => dialog()!.querySelector("select")!;
const region = (role: string) => host.querySelector(`[role="${role}"]`)?.textContent ?? "";
const pinCalls = () => calls.filter((c) => c.url === "/api/owner/item/pin");
const itemReads = () => calls.filter((c) => c.url === "/api/owner/items").length;
async function choose(slot: number) {
  await userEvent.selectOptions(picker(), String(slot));
}
function later() {
  let resolve!: (a: Answer) => void;
  const promise = new Promise<Answer>((r) => (resolve = r));
  return { promise, resolve };
}
const plotNumbers = () => [...dialog()!.querySelectorAll("svg text")].map((t) => t.textContent);
async function retry() {
  await expect.poll(() => button("Try again")).toBeTruthy();
  await userEvent.click(button("Try again")!);
}

test("each Together row says where it stands on the map; only a placed, published pin can be moved", async () => {
  serve({ "/api/owner/items": [list(ROWS)] });
  await open();
  expect(host.querySelector("#map-title")?.textContent).toContain("Map pins");
  expect(article("Place one").textContent).toContain("Slot 1");
  expect(article("Place three").textContent).toContain("Slot 3 is kept for this item.");
  expect(article("Place four").textContent).toContain("A pin is assigned on first publish if a slot is free.");
  expect(article("Place five").textContent).toContain("Guest list only");
  expect(button("Move pin", article("Place one"))).toBeTruthy();
  expect(button("Move pin", article("Place two"))).toBeTruthy();
  for (const title of ["Place three", "Place four", "Place five"]) expect(button("Move pin", article(title))).toBeUndefined();
});

test("Move: occupied slots are disabled, Save waits for a different free slot, then the row and focus follow", async () => {
  serve({ "/api/owner/items": [list(ROWS)], "/api/owner/item/pin": [{ status: 200, body: { version: 4 } }] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  expect(document.activeElement).toBe(picker());
  const states = [...picker().options].map((o) => [o.value, o.disabled, o.textContent]);
  expect(states).toEqual([
    ["0", false, "Slot 1 · Current / Vị trí 1 · Hiện tại"],
    ["1", true, "Slot 2 · Reserved or occupied / Vị trí 2 · Đã giữ chỗ hoặc đã có ghim"],
    ["2", true, "Slot 3 · Reserved or occupied / Vị trí 3 · Đã giữ chỗ hoặc đã có ghim"],
    ["3", false, "Slot 4 · Available / Vị trí 4 · Còn trống"],
  ]);
  expect(button("Save")!.disabled).toBe(true);
  await choose(3);
  expect(dialog()!.textContent).toContain("Slot 1 · Current");
  expect(dialog()!.textContent).toContain("Slot 4 · Selected");
  expect(dialog()!.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  await userEvent.click(button("Save")!);
  await expect.poll(() => dialog()).toBeNull();
  expect(pinCalls()[0].body).toEqual({ id: P, expected_version: 3, slot: 3 });
  expect(article("Place one").textContent).toContain("Slot 4");
  expect(region("status")).toContain("Pin moved to slot 4.");
  expect(document.activeElement).toBe(button("Move pin", article("Place one")));
});

test("Escape and Cancel close the dialog, send nothing and return focus to the row's Move pin", async () => {
  serve({ "/api/owner/items": [list(ROWS)] });
  await open();
  await userEvent.click(button("Move pin", article("Place two"))!);
  await choose(3);
  await userEvent.keyboard("{Escape}");
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(button("Move pin", article("Place two")));
  await userEvent.click(button("Move pin", article("Place two"))!);
  expect(picker().value).toBe("1"); // a new opening starts from the current slot
  await userEvent.click(button("Cancel")!);
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(button("Move pin", article("Place two")));
  expect(pinCalls()).toHaveLength(0);
});

test("Taken: the map is read again, the slot shows as occupied and the choice starts again", async () => {
  const after = [...ROWS, row("00000000-0000-0000-0000-0000000000c6", "Place six", "published", 3)];
  serve({ "/api/owner/items": [list(ROWS), list(after)], "/api/owner/item/pin": [{ status: 409, body: { error: "taken" } }] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => dialog()!.textContent).toContain("That slot is taken. Choose an available slot.");
  expect(itemReads()).toBe(2);
  // The message shows at once; the choice resets when the second read has answered (CI, T4.5: a slow runner saw "3").
  await expect.poll(() => picker().value).toBe("0");
  expect([...picker().options].find((o) => o.value === "3")?.disabled).toBe(true);
  expect(button("Save")!.disabled).toBe(true);
  expect(document.activeElement).toBe(picker());
});

test("a conflict keeps the choice only when the item is unchanged and the slot still free", async () => {
  serve({
    "/api/owner/items": [list(ROWS), list(ROWS), list([row(P, "Place one", "published", 0, 5), ...ROWS.slice(1)])],
    "/api/owner/item/pin": [{ status: 409, body: { error: "changed_elsewhere" } }, { status: 409, body: { error: "changed_elsewhere" } }],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => itemReads()).toBe(2);
  await expect.poll(() => dialog()!.textContent).toContain("This item changed elsewhere");
  expect(dialog()!.textContent).not.toContain("Choose a slot again"); // the choice was kept, so nothing to choose again
  expect(picker().value).toBe("3"); // same version, still free: kept
  expect(button("Save")!.disabled).toBe(false);
  expect(document.activeElement).toBe(picker());
  await userEvent.click(button("Save")!);
  await expect.poll(() => itemReads()).toBe(3);
  await expect.poll(() => picker().value).toBe("0"); // the item moved on to version 5: start again
  expect(dialog()!.textContent).toContain("The map has been refreshed. Choose a slot again.");
  expect(button("Save")!.disabled).toBe(true);
  expect(pinCalls()[1].body).toEqual({ id: P, expected_version: 3, slot: 3 });
});

test.each([
  ["unpublished", [row(P, "Place one", "draft", 0, 4), ...ROWS.slice(1)]],
  ["deleted", ROWS.slice(1)],
])("an item that can no longer be moved (%s) closes the dialog and focuses Map pins", async (_, after) => {
  serve({
    "/api/owner/items": [list(ROWS), list(after)],
    "/api/owner/item/pin": [{ status: 409, body: { error: "changed_elsewhere" } }],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => dialog()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("#map-title"));
  const one = [...host.querySelectorAll("article")].find((a) => a.textContent?.includes("Place one"));
  expect(one ? button("Move pin", one) : undefined).toBeUndefined();
  expect(region("alert")).toContain("This item changed elsewhere. The list has been refreshed.");
});

test("a failed re-read leaves Save off until Retry reads the map again", async () => {
  serve({
    "/api/owner/items": [list(ROWS), { status: 503 }, list(ROWS)],
    "/api/owner/item/pin": [{ status: 409, body: { error: "changed_elsewhere" } }],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => document.activeElement).toBe(button("Try again"));
  expect(dialog()!.textContent).toContain("This item changed elsewhere");
  expect(button("Save")!.disabled).toBe(true);
  await userEvent.click(button("Try again")!);
  await expect.poll(() => button("Save")!.disabled).toBe(false);
  expect(picker().value).toBe("3");
  expect(dialog()!.textContent).not.toContain("This item changed elsewhere"); // the fresh read is the answer now
});

test("a lost answer to Save says Not saved and reads the map again before another Save", async () => {
  serve({ "/api/owner/items": [list(ROWS), list(ROWS)], "/api/owner/item/pin": ["network"] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => dialog()!.textContent).toContain("Not saved.");
  await expect.poll(() => itemReads()).toBe(2);
  await expect.poll(() => button("Save")!.disabled).toBe(false);
});

test("offline keeps the choice and blocks Save; back online, Retry reads the map before Save", async () => {
  serve({ "/api/owner/items": [list(ROWS), list(ROWS)] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  offline(true);
  await expect.poll(() => button("Save")!.disabled).toBe(true);
  expect(dialog()!.textContent).toContain("offline. Reconnect to continue."); // the page's own notice is inert behind the modal
  expect(picker().value).toBe("3");
  offline(false);
  await expect.poll(() => button("Try again")).toBeTruthy();
  expect(button("Save")!.disabled).toBe(true);
  await userEvent.click(button("Try again")!);
  await expect.poll(() => button("Save")!.disabled).toBe(false);
  expect(picker().value).toBe("3");
});

test("with every slot held the list says why Move is unavailable and offers no Move", async () => {
  const full = Array.from({ length: 40 }, (_, i) =>
    row(`00000000-0000-0000-0000-0000000010${String(i).padStart(2, "0")}`, `Place ${i + 1}`, "published", i));
  serve({ "/api/owner/items": [list(full)] });
  await open();
  const notice = [...host.querySelectorAll("p")].find((x) => x.textContent?.includes("Move is unavailable because all 40 positions"));
  expect(notice).toBeTruthy();
  expect(notice!.closest("section")?.querySelector("article")).toBeTruthy(); // on the timeline, beside the rows it explains
  expect(button("Move pin")).toBeUndefined();
});

test("publishing a Together item reads the list again, so its new slot shows", async () => {
  serve({
    "/api/owner/items": [list(ROWS), list([...ROWS.slice(0, 3), row(N, "Place four", "published", 3, 2), ROWS[4]])],
    "/api/owner/item/status": [{ status: 200, body: { version: 2 } }],
  });
  await open();
  await userEvent.click(button("Publish", article("Place four"))!);
  await expect.poll(() => article("Place four").textContent).toContain("Slot 4");
  expect(button("Move pin", article("Place four"))).toBeTruthy();
});

test("a Save answer that arrives after the dialog closed updates the row but leaves the open dialog and focus alone", async () => {
  const held = later();
  serve({ "/api/owner/items": [list(ROWS)], "/api/owner/item/pin": [held.promise] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await userEvent.selectOptions(picker(), "0"); // ignored while the Save is in flight
  expect(picker().value).toBe("3");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(button("Move pin", article("Place two"))!);
  held.resolve({ status: 200, body: { version: 4 } });
  await expect.poll(() => article("Place one").textContent).toContain("Slot 4");
  expect(dialog()?.textContent).toContain("Place two");
  expect(document.activeElement).toBe(picker());
});

test("a Save whose answer was lost but which did land is reported as moved", async () => {
  serve({
    "/api/owner/items": [list(ROWS), list([row(P, "Place one", "published", 3, 4), ...ROWS.slice(1)])],
    "/api/owner/item/pin": ["network"],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => dialog()).toBeNull();
  expect(article("Place one").textContent).toContain("Slot 4");
  expect(region("status")).toContain("Pin moved to slot 4.");
  expect(document.activeElement).toBe(button("Move pin", article("Place one")));
});

test("Retry after a lost Save says the map changed when the choice had to start again", async () => {
  serve({
    "/api/owner/items": [list(ROWS), { status: 503 }, list([row(P, "Place one", "published", 0, 5), ...ROWS.slice(1)])],
    "/api/owner/item/pin": ["network"],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => document.activeElement).toBe(button("Try again"));
  expect(dialog()!.textContent).toContain("Not saved.");
  await userEvent.click(button("Try again")!);
  await expect.poll(() => picker().value).toBe("0");
  expect(dialog()!.textContent).toContain("The map has been refreshed. Choose a slot again.");
  expect(dialog()!.textContent).not.toContain("Not saved.");
});

test.each([
  ["the destination was taken meanwhile", [...ROWS, row("00000000-0000-0000-0000-0000000000c6", "Place six", "published", 3)]],
  ["the item changed meanwhile", [row(P, "Place one", "published", 0, 4), ...ROWS.slice(1)]],
])("after reconnecting, the choice starts again when %s", async (_, after) => {
  serve({ "/api/owner/items": [list(ROWS), list(after)] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  offline(true);
  await expect.poll(() => button("Save")!.disabled).toBe(true);
  offline(false);
  await retry();
  await expect.poll(() => picker().value).toBe("0");
  expect(dialog()!.textContent).toContain("The map has been refreshed. Choose a slot again.");
  expect(button("Save")!.disabled).toBe(true);
});

test("a kept destination stays in the picker and on the plot when the map shrinks to a smaller tier", async () => {
  const X = "00000000-0000-0000-0000-0000000000c7";
  const before = [row(P, "Place one", "published", 0), row(X, "Place seven", "published", 5)];
  serve({ "/api/owner/items": [list(before), list(before.slice(0, 1))] });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(9);
  offline(true);
  await expect.poll(() => button("Save")!.disabled).toBe(true);
  offline(false);
  await retry();
  await expect.poll(() => button("Save")!.disabled).toBe(false);
  expect(picker().value).toBe("9");
  expect(picker().options).toHaveLength(12);
  expect(plotNumbers()).toContain("10");
});

test("a lost Save that landed is reported as moved even when only a later Retry can read the map", async () => {
  serve({
    "/api/owner/items": [list(ROWS), { status: 503 }, { status: 503 }, list([row(P, "Place one", "published", 3, 4), ...ROWS.slice(1)])],
    "/api/owner/item/pin": ["network"],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => document.activeElement).toBe(button("Try again"));
  await userEvent.click(button("Try again")!);
  await expect.poll(() => dialog()!.textContent).toContain("Couldn’t load this. Try again."); // a failed Retry still answers
  await userEvent.click(button("Try again")!);
  await expect.poll(() => dialog()).toBeNull();
  expect(region("status")).toContain("Pin moved to slot 4.");
  expect(document.activeElement).toBe(button("Move pin", article("Place one")));
});

test("a re-read that answers after the dialog closed and the section changed leaves the new list alone", async () => {
  const held = later();
  const memory: Row = { ...row("00000000-0000-0000-0000-0000000000c8", "Memory one", "published", null), kind: "memory" };
  serve({
    "/api/owner/items": [list(ROWS), held.promise, { status: 200, body: { items: [memory] } }],
    "/api/owner/item/pin": [{ status: 500 }],
  });
  await open();
  await userEvent.click(button("Move pin", article("Place one"))!);
  await choose(3);
  await userEvent.click(button("Save")!);
  await expect.poll(() => itemReads()).toBe(2);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(button("Memories")!);
  await expect.poll(() => host.textContent).toContain("Memory one");
  expect(itemReads()).toBe(3); // the Memories read answered first; the held Together re-read is still out
  held.resolve(list(ROWS));
  await held.promise;
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); // let React commit anything it would
  expect(host.textContent).not.toContain("Place one");
});
