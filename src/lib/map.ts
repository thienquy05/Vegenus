// O4's Move pin rules (T4.5; `.design/together/MAP.md` "O4 editor and transaction behavior"). The database decides;
// these only shape the picker and the recovery after a conflict. Slots are 0-39 here, shown as 1-40.
export const SLOTS = 40;
export type Pin = { id: string; status: "draft" | "published"; version: number; map_slot: number | null };
export type SlotOption = { slot: number; state: "current" | "free" | "occupied" };

const lowestFree = (taken: Set<number>) => Array.from({ length: SLOTS }, (_, i) => i).find((i) => !taken.has(i)) ?? null;

// Tier 4, 12 or 40: covers the highest held slot, the next free one and any destination the owner keeps.
export function tierSize(taken: Set<number>, keep = 0): number {
  const highest = Math.max(lowestFree(taken) ?? 0, keep, ...taken);
  return [4, 12, SLOTS].find((size) => size > highest) ?? SLOTS;
}

// Every slot of the tier for one item's picker. A draft's reserved slot counts as occupied.
export function options(rows: Pin[], id: string, pending: number): SlotOption[] {
  const current = rows.find((r) => r.id === id)?.map_slot ?? null;
  const held = new Set(rows.filter((r) => r.id !== id && r.map_slot !== null).map((r) => r.map_slot!));
  const taken = current === null ? held : new Set([...held, current]);
  return Array.from({ length: tierSize(taken, Math.max(pending, current ?? 0)) }, (_, slot) => ({
    slot,
    state: slot === current ? "current" : held.has(slot) ? "occupied" : "free",
  }));
}

// fresh: the last read is authoritative (no conflict, reconnect or failed write since).
export const canSave = (rows: Pin[], id: string, pending: number, fresh: boolean) =>
  fresh && options(rows, id, pending).some((o) => o.slot === pending && o.state === "free");

// After a re-read: close when the item can no longer be moved; keep the pending destination only if the item is at
// the version it was chosen against and the slot is still free; otherwise start again from the current slot.
export function recover(rows: Pin[], id: string, pending: number, basis: number):
  { kind: "gone" } | { kind: "keep" | "reset"; pending: number } {
  const item = rows.find((r) => r.id === id);
  if (!item || item.status !== "published" || item.map_slot === null) return { kind: "gone" };
  const free = pending !== item.map_slot && !rows.some((r) => r.id !== id && r.map_slot === pending);
  return item.version === basis && free ? { kind: "keep", pending } : { kind: "reset", pending: item.map_slot };
}
