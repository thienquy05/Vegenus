import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { boundsOf, brushes, compose, posesOf, projectBounds, railFor, WORLDS, zodiac, type SectionId, type Size } from ".";
import { group } from "./kit";

// T5.3 step 1: the theme worlds ported from the approved round-4 boards (`.design/world/`, design 5 §4.3.1). The board's
// geometry check (`check-world.cjs`) on the build's modules: at every station, size and along the whole rail, no landmark
// crosses the near plane or covers more than a third of the view, the current station is the hero (phone 60-75 %,
// tablet 50-60 %, laptop 40-50 % of the width), the next one is in frame, and Memories grows ahead during the flight.
// Test 7 (scene tokens): the worlds name only tokens every theme defines and hold no colour value.
const SIZES: Record<Size, { width: number; height: number }> = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, laptop: { width: 1440, height: 900 } };
const HERO: Record<Size, [number, number]> = { phone: [0.6, 0.75], tablet: [0.5, 0.6], laptop: [0.4, 0.5] };
const ALL: SectionId[] = ["home", "memories", "together", "guestbook", "zodiac"];
const THEMES = Object.keys(WORLDS) as (keyof typeof WORLDS)[];
const DIR = join("src", "app", "g", "three", "worlds");
const tokens = (id: string) => readFileSync(join("themes", id, "tokens.css"), "utf8");

// Geometry never reads pixels: the canvas calls of the placeholder textures are stubbed, and every token is checked to
// exist as a solid colour (a slot gradient carries one) and drawn as one grey.
beforeAll(() => {
  const gradient = { addColorStop() {} };
  const context = {
    createRadialGradient: () => gradient, createLinearGradient: () => gradient, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, closePath() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
  };
  (globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => context }) };
});
afterAll(() => delete (globalThis as { document?: unknown }).document);
const colorOf = (css: string) => (name: string) => {
  const value = [...css.matchAll(new RegExp(`--${name}:\\s*([^;]+)`, "g"))].at(-1)?.[1];
  expect(value && (!value.includes("gradient(") || (/^slot-\d$/.test(name) && /#[0-9a-f]{6}/i.test(value))), `a solid colour token --${name}`).toBeTruthy();
  return new THREE.Color(0xb9b9b9);
};

function build(theme: (typeof THEMES)[number], ids: SectionId[]) {
  const def = WORLDS[theme];
  const preset = JSON.parse(readFileSync(join("themes", theme, "scene.json"), "utf8"));
  const scene = new THREE.Scene();
  const n = ids.length;
  const rail = railFor(def, n);
  const stations = ids.map((id, i) => ({ id, group: group(scene, ...def.stops[i]) }));
  const color = colorOf(tokens(theme));
  const night = colorOf(tokens("b_cosmic"));
  const brush = brushes(color, []);
  def.build({ scene, stations, rail, color, night, brush, preset })(0);
  const last = stations.at(-1)!;
  if (last.id === "zodiac") zodiac(group(last.group), night, brush, null)(0, new THREE.PerspectiveCamera(), 0);
  return { def, rail, bounds: stations.map((s) => boundsOf(s.group)), n };
}

describe.each(THEMES)("%s", (theme) => {
  test.each(Object.keys(SIZES) as Size[])("the board's composition at every station and along the rail, %s", (size) => {
    const { def, rail, bounds, n } = build(theme, ALL);
    const { width, height } = SIZES[size];
    const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 240);
    const poses = posesOf(def.framing, size).slice(0, n);
    const check = (time: number, arrived: boolean) => {
      compose(camera, rail, time, size, 0, width / height, poses);
      const projected = bounds.map((b) => projectBounds(b, camera, width, height));
      const where = `${size} rail ${time.toFixed(4)}`;
      expect(projected.some((b) => b.crossesNear), `${where}: a landmark crosses the near plane`).toBe(false);
      projected.forEach((b, i) => {
        if (!b.front || b.right < 0 || b.left > width || b.bottom < 0 || b.top > height) return;
        const w = Math.min(b.right, width) - Math.max(b.left, 0);
        const h = Math.min(b.bottom, height) - Math.max(b.top, 0);
        expect(w * h, `${where}: station ${i} covers more than a third`).toBeLessThanOrEqual((width * height) / 3);
      });
      if (!arrived) return;
      const k = Math.round(time * (n - 1));
      const [current, next] = [projected[k], projected[k + 1]];
      expect(current.front, `${where}: the current station is in front`).toBe(true);
      if (!current.front) return;
      const share = (current.right - current.left) / width;
      expect(share, `${where}: the hero's width`).toBeGreaterThanOrEqual(HERO[size][0]);
      expect(share, `${where}: the hero's width`).toBeLessThanOrEqual(HERO[size][1]);
      if (next?.front) expect(next.left >= 0 && next.right <= width && next.top >= 0 && next.bottom <= height, `${where}: the next station in frame`).toBe(true);
      else if (next) expect.fail(`${where}: the next station is behind the camera`);
    };
    for (let sample = 0; sample <= 320; sample++) check(sample / 320, sample % 80 === 0);
    const nextWidth = (time: number) => {
      compose(camera, rail, time, size, 0, width / height, poses);
      const b = projectBounds(bounds[1], camera, width, height);
      return b.front ? b.right - b.left : 0;
    };
    expect(nextWidth(0.125), "Memories grows ahead during the flight").toBeGreaterThan(nextWidth(0));
  });

  test("any subset builds: one to four stations, Home first, Zodiac last, on the first stops 26-32 units apart along the rail", () => {
    for (const ids of [["home"], ["home", "zodiac"], ["home", "together", "guestbook"], ["home", "memories", "together", "guestbook"]] as SectionId[][]) {
      const { def, rail, bounds, n } = build(theme, ids);
      expect(bounds).toHaveLength(n);
      for (let i = 1; i < n; i++) {
        const gap = new THREE.Vector3(...def.stops[i]).distanceTo(new THREE.Vector3(...def.stops[i - 1]));
        expect(gap, `stops ${i - 1}-${i}`).toBeGreaterThanOrEqual(26);
        expect(gap, `stops ${i - 1}-${i}`).toBeLessThanOrEqual(32);
        expect(rail.getPoint(i / (n - 1)).distanceTo(new THREE.Vector3(...def.stops[i])), `station ${i} on the rail`).toBeLessThan(1e-6);
      }
    }
  });
});

test("test 7: the world modules hold no colour value; colours come from tokens only", () => {
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const source = readFileSync(join(DIR, file), "utf8");
    expect(source, file).not.toMatch(/#[0-9a-f]{3,8}\b|\b(hsla?|oklch|oklab|lab|lch|hwb)\(|\brgba?\((?!\$\{)/i);
    expect(source, file).not.toMatch(/new THREE\.Color\(\s*0x/);
  }
});

// T5.3 step 2 (design 5 §5.1, Q179, Q185): the wheel lights the signs it is given (the published partners'), one glow
// per partner on its sector, and joins two different signs with the constellation line. Nothing is lit before `system`.
test("the Zodiac wheel lights the given signs and draws the line only between two different signs", () => {
  const dome = new THREE.Group();
  const sky = zodiac(dome, colorOf(tokens("b_cosmic")), brushes(colorOf(tokens("b_cosmic")), []), null);
  const lit = () => {
    const found: number[] = [];
    dome.traverse((o) => o.name.startsWith("sign:") && o.visible && found.push(Number(o.name.slice(5))));
    return found;
  };
  const bond = () => dome.getObjectByName("bond")!.visible;
  const frame = () => sky(0, new THREE.PerspectiveCamera(), Infinity);
  frame();
  expect([lit(), bond()]).toEqual([[], false]);
  for (const [slots, line] of [[[4, 9], true], [[2, 7], true], [[4], false], [[4, 4], false], [[], false]] as const) {
    sky.system("western", [...slots]);
    frame();
    expect([lit(), bond()], `signs ${slots}`).toEqual([[...slots], line]);
    dome.traverse((o) => expect(Number.isFinite(o.rotation.z), `${o.name || o.type} turns to a number`).toBe(true)); // no sign: no NaN turn
  }
});
