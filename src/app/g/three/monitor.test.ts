import { expect, test } from "vitest";
import { createSampler, WINDOW } from "./monitor";

// 3D approach §3.3, test 4 (the window part; the Stage decides which frames are samples): a decline is decided only on
// a full window of 120 frame times, when their 75th percentile is above 33 ms (below 30 FPS). Placeholder numbers.
const feed = (sampler: ReturnType<typeof createSampler>, ms: number[]) => ms.map((x) => sampler.add(x));

test("a slow scene declines on the frame that fills the window, not before", () => {
  const seen = feed(createSampler(), Array(WINDOW).fill(40));
  expect(seen.slice(0, -1)).not.toContain(true);
  expect(seen.at(-1)).toBe(true);
});

test("a healthy scene never declines", () => {
  expect(feed(createSampler(), Array(3 * WINDOW).fill(16))).not.toContain(true);
});

test("isolated stalls (5 frames of 200 ms among healthy frames) do not reach the 75th percentile", () => {
  const sampler = createSampler();
  const ms = Array(3 * WINDOW).fill(16);
  for (const at of [10, 50, 130, 200, 300]) ms[at] = 200;
  expect(feed(sampler, ms)).not.toContain(true);
});

test("ten slow 1.2 s animations add up: their samples fill the window across the rests between them", () => {
  const sampler = createSampler();
  const flights = Array.from({ length: 10 }, () => feed(sampler, Array(30).fill(40))); // 30 frames of 40 ms each
  expect(flights.flat()).toContain(true);
});

test("a browser capped at 30 Hz (battery saver: vsync frames of 33.3 ms, with jitter) is not a decline; clear starts a new window", () => {
  const sampler = createSampler();
  expect(feed(sampler, Array.from({ length: 2 * WINDOW }, (_, n) => (n % 4 === 0 ? 34.5 : 33.4)))).not.toContain(true);
  sampler.clear();
  expect(feed(sampler, Array(WINDOW).fill(37)).at(-1)).toBe(true); // below 27 FPS is
  sampler.clear();
  feed(sampler, Array(WINDOW - 1).fill(40));
  sampler.clear();
  expect(feed(sampler, Array(WINDOW - 1).fill(40))).not.toContain(true);
});
