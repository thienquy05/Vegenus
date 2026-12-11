import { expect, test } from "vitest";
import { damp, deepen, DIVE_MS, flightAt, fly, FLIGHT_MS, glowOf, layout, spin, swipeOf } from "./rail";

// T5.2 (design 5 §4.3, §4.3.1; guest motion §8.1): the World engine's pure parts, without a browser.

test("layout: one station per section on one curved rail, 26-32 units apart, never in one line of sight", () => {
  for (let n = 1; n <= 5; n++) {
    const points = layout(n);
    expect(points).toHaveLength(n);
    for (let i = 1; i < n; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      expect(d).toBeGreaterThanOrEqual(26);
      expect(d).toBeLessThanOrEqual(32);
    }
  }
  const [a, b, c] = layout(3);
  const turn = (b[0] - a[0]) * (c[2] - b[2]) - (b[2] - a[2]) * (c[0] - b[0]);
  expect(Math.abs(turn)).toBeGreaterThan(1); // the rail curves
});

test("flight: at most 1.2 s, from the current position to the station, eased, done at the end", () => {
  const f = fly(0, 3, 1000);
  expect(flightAt(f, 1000)).toMatchObject({ at: 0, done: false });
  const samples = [0, 0.25, 0.5, 0.75, 1].map((x) => flightAt(f, 1000 + x * FLIGHT_MS).at);
  for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeGreaterThan(samples[i - 1]);
  expect(flightAt(f, 1000 + FLIGHT_MS)).toMatchObject({ at: 3, done: true });
  expect(flightAt(f, 1000 + 10 * FLIGHT_MS)).toMatchObject({ at: 3, done: true });
  expect(FLIGHT_MS).toBeLessThanOrEqual(1200);
});

test("flight: the arc is one sweep (0 at both ends, 1 at the middle), however many stations it passes", () => {
  const f = fly(0, 4, 0);
  expect(flightAt(f, 0).arc).toBeCloseTo(0);
  expect(flightAt(f, FLIGHT_MS).arc).toBeCloseTo(0);
  const middle = flightAt(f, FLIGHT_MS / 2);
  expect(middle.arc).toBeCloseTo(1);
  expect(middle.at).toBeGreaterThan(0);
  expect(middle.at).toBeLessThan(4);
});

test("flight: a newer navigation retargets from where the camera is: no jump, and the latest one wins", () => {
  const first = fly(0, 1, 0);
  const now = FLIGHT_MS * 0.4;
  const here = flightAt(first, now).at;
  const second = fly(here, 4, now);
  expect(flightAt(second, now).at).toBeCloseTo(here);
  expect(flightAt(second, now + FLIGHT_MS)).toMatchObject({ at: 4, done: true });
});

test("flight: to the station already reached is done at once; a custom ease is used", () => {
  expect(flightAt(fly(2, 2, 0), 0)).toMatchObject({ at: 2, done: true });
  const linear = fly(0, 2, 0, (x) => x);
  expect(flightAt(linear, FLIGHT_MS / 4).at).toBeCloseTo(0.5);
});

test("damp: 85 ms exponential towards the target, snapping when close", () => {
  expect(damp(0, 1, 0.085)).toBeCloseTo(1 - Math.exp(-1));
  expect(damp(0.99995, 1, 0.016)).toBe(1);
  expect(damp(5, 5, 0.016)).toBe(5);
});

// Depth steps per frame towards the route's goal (0 outside, 1 holding in the doorway while a room loads, 2 inside), so
// a goal that changes part way (Back during the way in, a room that arrives while the glow holds) turns from where it is.
const walk = (depth: number, goal: number, ms: number) => {
  for (let t = 0; t < ms; t += 16) depth = deepen(depth, goal, 0.016);
  return depth;
};
test("deepen: in, two legs of 1.05 s from the station (0) through the doorway (1) inside (2)", () => {
  expect(walk(0, 2, DIVE_MS)).toBeCloseTo(1, 1);
  expect(walk(0, 2, 2 * DIVE_MS + 32)).toBe(2);
  expect(walk(0, 2, 500)).toBeGreaterThan(walk(0, 2, 250));
});

test("deepen: out runs the same legs in reverse, 1.6 times faster", () => {
  const total = (2 * DIVE_MS) / 1.6;
  expect(walk(2, 0, total / 2)).toBeCloseTo(1, 1);
  expect(walk(2, 0, total + 32)).toBe(0);
});

test("deepen: never overshoots its goal, holds at the doorway, and turns back from part way without a jump", () => {
  expect(walk(0, 1, 5000)).toBe(1); // a room still loading: the dive holds in the doorway glow
  expect(walk(1, 2, 5000)).toBe(2);
  expect(deepen(1.4, 0, 0)).toBe(1.4);
  expect(deepen(1.4, 0, 0.016)).toBeLessThan(1.4);
  expect(deepen(2, 2, 0.5)).toBe(2);
});

test("glow: rises over the last 45 % of the first leg, full at the doorway, clear halfway into the second", () => {
  expect(glowOf(0)).toBe(0);
  expect(glowOf(0.55)).toBe(0);
  expect(glowOf(0.8)).toBeGreaterThan(0);
  expect(glowOf(1)).toBe(1);
  expect(glowOf(1.25)).toBeGreaterThan(0);
  expect(glowOf(1.25)).toBeLessThan(1);
  expect(glowOf(1.5)).toBe(0);
  expect(glowOf(2)).toBe(0);
});

test("swipe: a quick horizontal stroke moves one station; a vertical, short or slow one does not", () => {
  expect(swipeOf(-120, 10, 250)).toBe(1); // finger to the left: the next station
  expect(swipeOf(120, -10, 250)).toBe(-1);
  expect(swipeOf(30, 0, 150)).toBe(0); // too short
  expect(swipeOf(-120, 140, 250)).toBe(0); // mostly vertical
  expect(swipeOf(-120, 0, 1500)).toBe(0); // too slow: a drag, not a swipe
});

test("spin: a drag release keeps turning with inertia, slows down and stops", () => {
  let v = 3; // radians per second at release
  let angle = 0;
  const step = 1 / 60;
  let frames = 0;
  while (v !== 0 && frames < 600) {
    ({ angle, v } = spin(angle, v, step));
    frames++;
  }
  expect(v).toBe(0);
  expect(frames).toBeLessThan(600);
  expect(angle).toBeGreaterThan(0.3);
  expect(angle).toBeLessThan(3);
});
