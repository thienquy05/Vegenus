import { expect, test } from "vitest";
import { currentSettingsPanel } from "./settings-navigation";

const panels = [
  { id: "theme-panel", top: -60, bottom: 40 },
  { id: "wording-panel", top: 40, bottom: 120 },
  { id: "email-panel", top: 120, bottom: 200 },
  { id: "members-panel", top: 200, bottom: 280 },
];

test("selects the first panel below the sticky offset as the owner scrolls", () => {
  expect(currentSettingsPanel(panels, 900, false, "")).toBe("theme-panel");
  expect(currentSettingsPanel(panels.slice(1), 900, false, "#theme-panel")).toBe("wording-panel");
});

test("at the bottom, keeps a visible anchor target current or selects the last visible panel", () => {
  expect(currentSettingsPanel(panels, 900, true, "#email-panel")).toBe("email-panel");
  expect(currentSettingsPanel(panels, 900, true, "")).toBe("members-panel");
  expect(currentSettingsPanel(panels, 200, true, "#members-panel")).toBe("email-panel");
});
