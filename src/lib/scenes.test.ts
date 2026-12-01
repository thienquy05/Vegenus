import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Theme scene presets (3D approach §4.4, test 7; theme system §3, test 3; T4.2). A scene names colour tokens from the
// contract, never a colour value; every other field is a number or a known keyword.
const MOTIF: Record<string, [string, string, string]> = {
  a_dreamy: ["glass_heart", "orbs", "float"],
  b_cosmic: ["twin_planets", "stars", "orbit"],
  c_cozy: ["toy_blocks", "circles", "bob"],
  d_elegant: ["wire_sphere", "none", "rotate"],
};
// The colour tokens of the contract (theme system §3: ground, surfaces, text, accent, lines and state).
const COLOURS = [
  "--bg", "--surface", "--surface-border", "--scrim", "--text", "--text-muted", "--text-on-accent",
  "--accent", "--accent-text", "--line", "--focus", "--danger", "--success",
];
const raw = (id: string) => readFileSync(join("themes", id, "scene.json"), "utf8");

test.each(Object.keys(MOTIF))("%s/scene.json follows the preset shape of §4.4 with the theme's motif", (id) => {
  const s = JSON.parse(raw(id));
  const [motif, particles, idle] = MOTIF[id];
  expect(Object.keys(s).sort()).toEqual(["ambient", "fog", "idle", "motif", "palette", "particles"]);
  expect(s.motif).toBe(motif);
  expect(s.particles.kind).toBe(particles);
  expect(s.idle.kind).toBe(idle);
  expect(s.palette.length).toBeGreaterThanOrEqual(3);
  expect(s.palette.length).toBeLessThanOrEqual(5);
  for (const n of [s.fog.density, s.ambient, s.particles.count, s.idle.speed]) expect(typeof n).toBe("number");
  if (particles === "none") expect(s.particles.count).toBe(0);
});

test.each(Object.keys(MOTIF))("%s/scene.json names only contract colour tokens and holds no colour value (test 7)", (id) => {
  const s = JSON.parse(raw(id));
  for (const token of [...s.palette, s.fog.token]) expect(COLOURS).toContain(token);
  expect(raw(id)).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\(/i);
});
