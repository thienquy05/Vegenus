import { expect, test } from "vitest";
import { canSave, options, recover, tierSize, type Pin } from "./map";

// O4's Move pin rules (T4.5; `.design/together/MAP.md` "O4 editor and transaction behavior"). Slots are 0-39 in data
// and 1-40 on screen; the picker shows tier 4, 12 or 40.
const pin = (id: string, slot: number | null, status: Pin["status"] = "published", version = 1): Pin => ({
  id, status, version, map_slot: slot,
});

test("the tier covers the highest occupied slot and the next free one", () => {
  expect(tierSize(new Set())).toBe(4);
  expect(tierSize(new Set([0, 1, 2]))).toBe(4);
  expect(tierSize(new Set([0, 1, 2, 3]))).toBe(12); // full tier: the next one opens
  expect(tierSize(new Set([0, 13]))).toBe(40);
  expect(tierSize(new Set(Array.from({ length: 40 }, (_, i) => i)))).toBe(40);
  expect(tierSize(new Set([0]), 9)).toBe(12); // a kept destination stays visible
});

test("options: the item's slot is current, other held slots (drafts too) are occupied, the rest free", () => {
  const rows = [pin("a", 0), pin("b", 1, "draft"), pin("c", null, "draft")];
  expect(options(rows, "a", 0)).toEqual([
    { slot: 0, state: "current" },
    { slot: 1, state: "occupied" },
    { slot: 2, state: "free" },
    { slot: 3, state: "free" },
  ]);
});

test("options keep a pending destination beyond the occupancy tier", () => {
  expect(options([pin("a", 0)], "a", 13).map((o) => o.slot)).toHaveLength(40);
});

test("Save needs a fresh read and a free destination other than the current slot", () => {
  const rows = [pin("a", 0), pin("b", 1)];
  expect(canSave(rows, "a", 2, true)).toBe(true);
  expect(canSave(rows, "a", 0, true)).toBe(false); // the current slot
  expect(canSave(rows, "a", 1, true)).toBe(false); // occupied
  expect(canSave(rows, "a", 2, false)).toBe(false); // no authoritative read since a conflict or reconnect
  expect(canSave(rows, "a", 40, true)).toBe(false); // no such slot, so not in the picker
});

test("recovery: a gone, unpublished or slotless item closes the dialog", () => {
  expect(recover([], "a", 3, 1)).toEqual({ kind: "gone" });
  expect(recover([pin("a", 0, "draft")], "a", 3, 1)).toEqual({ kind: "gone" });
  expect(recover([pin("a", null)], "a", 3, 1)).toEqual({ kind: "gone" });
});

test("recovery keeps the pending destination only at the same version and while it is free", () => {
  expect(recover([pin("a", 0, "published", 1)], "a", 3, 1)).toEqual({ kind: "keep", pending: 3 });
  expect(recover([pin("a", 0, "published", 2)], "a", 3, 1)).toEqual({ kind: "reset", pending: 0 }); // changed version
  expect(recover([pin("a", 0), pin("b", 3)], "a", 3, 1)).toEqual({ kind: "reset", pending: 0 }); // taken meanwhile
  expect(recover([pin("a", 5)], "a", 5, 1)).toEqual({ kind: "reset", pending: 5 }); // moved there elsewhere
});
