import { afterEach, expect, test, vi } from "vitest";
import { CAN, CHI } from "./lunar";
import { chart, narrowing, validBirth } from "./chart";
import { localToUtc, place, places } from "./places";

// T3.9a: the birthplace list, local birth time, the stored chart and the disclosure count (design 3 §3.10; research §4).
const HANOI = 1581130;
const SAIGON = 1566083;
const HUE = 1580240;
const PARIS = 2988507;
const LONGYEARBYEN = 2729907;
const name = (i: number | null) => (i === null ? null : `${CAN[i % 10]} ${CHI[i % 12]}`);

afterEach(() => vi.useRealTimers());

test("every place has a zone the runtime knows; Vietnam's zone follows the 17th parallel", () => {
  for (const { zone } of places()) expect(() => new Intl.DateTimeFormat("en", { timeZone: zone })).not.toThrow();
  expect(places().filter((p) => p.country === "VN")).toHaveLength(314);
  expect(place(HANOI)?.zone).toBe("Asia/Bangkok");
  expect(place(HUE)?.zone).toBe("Asia/Ho_Chi_Minh");
  expect(place(0)).toBeUndefined();
});

test("a local birth time uses the place's historical offset (research §4)", () => {
  expect(localToUtc(place(SAIGON)!, "1970-06-01", "12:00").toISOString()).toBe("1970-06-01T04:00:00.000Z"); // South +8
  expect(localToUtc(place(HANOI)!, "1970-06-01", "12:00").toISOString()).toBe("1970-06-01T05:00:00.000Z"); // North +7
  expect(localToUtc(place(HANOI)!, "1950-01-01", "12:00").toISOString()).toBe("1950-01-01T04:00:00.000Z"); // before 1955: +8
  expect(localToUtc(place(PARIS)!, "2000-07-01", "12:00").toISOString()).toBe("2000-07-01T10:00:00.000Z"); // summer time
});

test("validation: a real calendar day from 1920 to today, a time only with a place, a known place, nothing else", () => {
  vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z"), toFake: ["Date"] });
  expect(validBirth({ date: "1990-07-15" })).toEqual({ date: "1990-07-15" });
  expect(validBirth({ date: "2024-02-29", time: "07:05", place: HANOI })).toEqual({ date: "2024-02-29", time: "07:05", place: HANOI });
  expect(validBirth({ date: "1990-07-15", place: PARIS })).toEqual({ date: "1990-07-15", place: PARIS });
  for (const bad of [
    { date: "2023-02-29" },
    { date: "1919-12-31" },
    { date: "2026-11-30" },
    { date: "1990-7-15" },
    { date: "1990-07-15", time: "07:05" },
    { date: "1990-07-15", time: "24:00", place: HANOI },
    { date: "1990-07-15", place: 1 },
    { date: "1990-07-15", place: "1581130" },
    { date: "1990-07-15", extra: 1 },
    null,
    "1990-07-15",
  ]) {
    expect(validBirth(bad)).toBeNull();
  }
});

test("date only: sun sign, year, month and day pillars; no rising sign, no hour; checked year, no notes", () => {
  const c = chart({ date: "1990-07-15" });
  expect(c).toMatchObject({ western_sign: 3, rising_sign: null, vn_hour: null, notes: [] });
  expect(name(c.vn_year)).toBe("Canh Ngọ");
  expect(c.vn_month).not.toBeNull();
  expect(c.vn_day).not.toBeNull();
});

test("date only: the Moon sign only when it holds all local day, otherwise null (needs birth time)", () => {
  expect(chart({ date: "1990-07-02" }).moon_sign).toBeNull(); // Libra to Scorpio that day (UTC+7)
  expect(chart({ date: "1990-07-05" }).moon_sign).toBe(8);
});

test("a sign change inside the local day without a time: the cusp note and the sign at local noon (E41)", () => {
  expect(chart({ date: "2020-02-19" })).toMatchObject({ western_sign: 11, notes: ["cusp"] }); // entry 11:57 in UTC+7
  expect(chart({ date: "2020-02-19", time: "10:00", place: HANOI })).toMatchObject({ western_sign: 10, notes: [] });
});

test("Q51/Q52 notes: a southern birth 1968-1975 uses UTC+8; UTC+7 years 1968-1983 are not cross-checked", () => {
  expect(chart({ date: "1975-05-01", place: SAIGON }).notes).toEqual(["south_calendar"]);
  expect(chart({ date: "1970-06-01", place: HANOI }).notes).toEqual(["not_cross_checked"]);
  expect(chart({ date: "1970-06-01" }).notes).toEqual(["not_cross_checked"]);
  expect(chart({ date: "1960-06-01" }).notes).toEqual([]);
});

test("time and place: rising sign and hour pillar; the boundary-hour note within 20 minutes of an odd hour", () => {
  const c = chart({ date: "1990-07-15", time: "08:00", place: HANOI });
  expect(c.rising_sign).not.toBeNull();
  expect(CHI[c.vn_hour! % 12]).toBe("Thìn");
  expect(c.notes).toEqual([]);
  expect(chart({ date: "1990-07-15", time: "07:10", place: HANOI }).notes).toEqual(["hour_boundary"]);
  expect(chart({ date: "1990-07-15", time: "08:00", place: LONGYEARBYEN }).rising_sign).toBeNull();
});

test("23:00 starts the next day's Tý: the day pillar moves on, the hour is Tý", () => {
  const late = chart({ date: "1949-09-30", time: "23:30", place: HANOI });
  expect(name(late.vn_day)).toBe("Giáp Tý");
  expect(name(late.vn_hour)).toBe("Giáp Tý");
  expect(name(chart({ date: "1949-09-30", time: "22:30", place: HANOI }).vn_day)).toBe("Quý Hợi");
});

test("a northern birth time before 1955 gets the old-clock note (offsets not cross-checked)", () => {
  expect(chart({ date: "1950-01-01", time: "12:00", place: HANOI }).notes).toContain("old_clock");
});

test("disclosure: days in the birth year that match the basic snapshot; near Tết it shrinks, hiding the animal restores it", () => {
  expect(narrowing({ date: "2024-02-12" }, false)).toBe(10); // Giáp Thìn from 10 Feb; 19 Feb is Aquarius until 11:13
  // A day counts when the shown sign holds at any time of it: born before the change on a cusp day counts that day.
  expect(narrowing({ date: "2020-02-19", time: "10:00", place: HANOI }, false)).toBe(26); // Canh Tý 25 Jan - 19 Feb
  expect(narrowing({ date: "2024-02-12" }, true)).toBeGreaterThanOrEqual(28);
  expect(narrowing({ date: "1990-07-15" }, false)).toBeGreaterThanOrEqual(28);
});
