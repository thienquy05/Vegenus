import { expect, test } from "vitest";
import { ascendant, moonSign, risingSign, sunSign } from "./western";

// T3.9a: Western signs from the library (design 3 §3.10; research §1, §7). Signs are 0 Aries … 11 Pisces.
const utc = (s: string) => new Date(`${s}Z`);

test("the Sun enters Pisces at the library's minute (research §7: 2010-02-18 18:35, 2020-02-19 04:57, 2024-02-19 04:13 UTC)", () => {
  for (const [before, after] of [
    ["2010-02-18T18:30", "2010-02-18T18:40"],
    ["2020-02-19T04:52", "2020-02-19T05:02"],
    ["2024-02-19T04:08", "2024-02-19T04:18"],
  ]) {
    expect([sunSign(utc(before)), sunSign(utc(after))]).toEqual([10, 11]);
  }
});

test("every sign entry falls inside research §7's 1920-2030 range: 19 Feb is Aquarius or Pisces, never another sign", () => {
  for (let year = 1920; year <= 2030; year += 1) {
    expect(sunSign(utc(`${year}-02-18T09:00`))).toBe(10);
    expect(sunSign(utc(`${year}-02-19T22:30`))).toBe(11);
    expect(sunSign(utc(`${year}-12-21T08:15`))).toBe(8);
    expect(sunSign(utc(`${year}-12-22T21:00`))).toBe(9);
  }
});

test("the Moon changes sign about every 2.5 days: at most two signs in a day, all twelve in a month", () => {
  const seen = new Set<number>();
  for (let h = 0; h < 30 * 24; h += 6) seen.add(moonSign(new Date(Date.UTC(2000, 0, 1) + h * 3600_000)));
  expect(seen.size).toBe(12);
  for (let d = 1; d <= 30; d += 1) {
    const step = (moonSign(new Date(Date.UTC(2000, 0, d + 1))) - moonSign(new Date(Date.UTC(2000, 0, d))) + 12) % 12;
    expect([0, 1]).toContain(step);
  }
});

test("ascendant: with the vernal point culminating on the equator, Cancer rises; six sidereal hours later, Libra", () => {
  expect(ascendant(0, 0, 23.44)).toBeCloseTo(90, 6);
  expect(ascendant(90, 0, 23.44)).toBeCloseTo(180, 6);
  expect(ascendant(270, 0, 23.44)).toBeCloseTo(0, 6);
  // Away from the equator the latitude term moves it: atan2(1, ∓tan 45° sin ε)
  expect(ascendant(0, 45, 23.44)).toBeCloseTo(111.69, 1);
  expect(ascendant(0, -45, 23.44)).toBeCloseTo(68.31, 1);
});

test("rising sign: every sign rises once a day; none above the polar circles", () => {
  const signs = new Set<number | null>();
  for (let m = 0; m < 24 * 60; m += 20) signs.add(risingSign(new Date(Date.UTC(2000, 5, 1) + m * 60_000), 21.02, 105.84));
  expect(signs.size).toBe(12);
  expect(risingSign(utc("2000-06-01T12:00"), 78.22, 15.65)).toBeNull();
});
