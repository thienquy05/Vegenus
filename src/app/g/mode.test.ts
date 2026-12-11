import { expect, test } from "vitest";
import { chooseMode } from "./mode";

// T3.4, 3D approach §3.2 test 1: the mode rules as a pure function, first match wins. `world` is the release state of
// World (T5.2): offered in G8 from Phase 5, the rule-7 default only once the owner keeps it at the go/no-go. `locked`
// names a hard rule: G8 shows World and Page disabled with that reason. `capped`: the remembered lower mode (§3.3).
const yes = { webgl: true, reduce: false };
const offered = { ...yes, world: "offered" } as const;
const kept = { ...yes, world: "kept" } as const;
test.each([
  ["1: no WebGL 2 is Static and locked, even with a pick", { webgl: false, reduce: false, pick: "page" }, { mode: "static", locked: "no3d" }],
  ["1: no WebGL 2 is Static and locked, even with a World pick", { webgl: false, reduce: false, pick: "world", world: "kept" }, { mode: "static", locked: "no3d" }],
  ["2: Reduce motion is Static and locked, even with a pick", { webgl: true, reduce: true, pick: "page" }, { mode: "static", locked: "reduce" }],
  ["2: Reduce motion is Static and locked, even with a World pick", { webgl: true, reduce: true, pick: "world", world: "kept" }, { mode: "static", locked: "reduce" }],
  ["1 before 2", { webgl: false, reduce: true }, { mode: "static", locked: "no3d" }],
  ["3: a G8 pick of Static", { ...yes, pick: "static" }, { mode: "static" }],
  ["3: a G8 pick of Page beats saveData", { ...yes, pick: "page", saveData: true }, { mode: "page" }],
  ["3: a G8 pick of Page beats low memory", { ...yes, pick: "page", deviceMemory: 1 }, { mode: "page" }],
  ["3: a G8 pick of World where World is offered", { ...offered, pick: "world" }, { mode: "world" }],
  ["3: a G8 pick of World beats an in-app browser and low memory", { ...offered, pick: "world", inApp: true, deviceMemory: 1 }, { mode: "world" }],
  ["3: a stored World pick counts as Page where World is not offered", { ...yes, pick: "world" }, { mode: "page" }],
  ["4: saveData", { ...yes, saveData: true }, { mode: "static" }],
  ["5: deviceMemory below 2", { ...yes, deviceMemory: 1 }, { mode: "static" }],
  ["6: deviceMemory 2 is Page", { ...yes, deviceMemory: 2 }, { mode: "page" }],
  ["6: deviceMemory below 4 is Page where World is kept", { ...kept, deviceMemory: 2 }, { mode: "page" }],
  ["6: an in-app browser is Page where World is kept", { ...kept, inApp: true }, { mode: "page" }],
  ["7: otherwise Page (World not offered)", yes, { mode: "page" }],
  ["7: otherwise Page (World offered, not kept)", offered, { mode: "page" }],
  ["7: otherwise World where World is kept", { ...kept, deviceMemory: 4 }, { mode: "world" }],
  // The cap (§3.2, T4.3): 3D failed on this device after the last G8 pick (a newer pick clears it, in storage).
  ["cap: Static caps a G8 pick of Page", { ...yes, pick: "page", capped: "static" }, { mode: "static" }],
  ["cap: Static caps rule 7", { ...kept, capped: "static" }, { mode: "static" }],
  ["cap: Page caps a G8 pick of World", { ...offered, pick: "world", capped: "page" }, { mode: "page" }],
  ["cap: Page caps rule 7's World", { ...kept, capped: "page" }, { mode: "page" }],
  ["cap: Page leaves a lower result as it is", { ...yes, saveData: true, capped: "page" }, { mode: "static" }],
  ["cap: the hard rules still name their reason", { webgl: false, reduce: false, capped: "static" }, { mode: "static", locked: "no3d" }],
] as const)("%s", (_, signals, expected) => {
  expect(chooseMode(signals)).toEqual(expected);
});
