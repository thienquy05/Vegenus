import { expect, test } from "vitest";
import { CAN, CHI, calendarOffset, dayPillar, hourPillar, lunarDate, menh, monthPillar, tet, yearPillar } from "./lunar";

// T3.9a: the Vietnamese lunisolar calendar (design 3 §3.10; research §2-§3; Q51, Q52). Indexes are 0-based: CAN[0] Giáp,
// CHI[0] Tý; a sexagenary index i has stem i % 10 and branch i % 12.
const name = (i: number) => `${CAN[i % 10]} ${CHI[i % 12]}`;

// Independent tables (research §3): Hong Kong Observatory 1920-1983 in UTC+8 (Q51: valid for births before 1968 and
// southern births 1968-1975), the Vietnamese table 1984-2030 in UTC+7.
const HKO = "20/2 8/2 28/1 16/2 5/2 24/1 13/2 2/2 23/1 10/2 30/1 17/2 6/2 26/1 14/2 4/2 24/1 11/2 31/1 19/2 8/2 27/1 15/2 5/2 25/1 13/2 2/2 22/1 10/2 29/1 17/2 6/2 27/1 14/2 3/2 24/1 12/2 31/1 18/2 8/2 28/1 15/2 5/2 25/1 13/2 2/2 21/1 9/2 30/1 17/2 6/2 27/1 15/2 3/2 23/1 11/2 31/1 18/2 7/2 28/1 16/2 5/2 25/1 13/2";
const VN = "2/2 21/1 9/2 29/1 17/2 6/2 27/1 15/2 4/2 23/1 10/2 31/1 19/2 7/2 28/1 16/2 5/2 24/1 12/2 1/2 22/1 9/2 29/1 17/2 7/2 26/1 14/2 3/2 23/1 10/2 31/1 19/2 8/2 28/1 16/2 5/2 25/1 12/2 1/2 22/1 10/2 29/1 17/2 6/2 26/1 13/2 2/2";
const iso = (year: number, dm: string) => {
  const [d, m] = dm.split("/").map(Number);
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

test.each(HKO.split(" ").map((dm, i) => [1920 + i, iso(1920 + i, dm)]))("Tết %i in UTC+8 is %s (HKO)", (year, date) => {
  expect(tet(year, 8)).toBe(date);
});

test.each(VN.split(" ").map((dm, i) => [1984 + i, iso(1984 + i, dm)]))("Tết %i in UTC+7 is %s", (year, date) => {
  expect(tet(year, 7)).toBe(date);
});

test("1968: the North (UTC+7) and the South (UTC+8) had Tết a day apart", () => {
  expect(tet(1968, 7)).toBe("1968-01-29");
  expect(tet(1968, 8)).toBe("1968-01-30");
});

test("Q51: UTC+8 before 1968, UTC+7 after; a southern birthplace keeps UTC+8 to 1975", () => {
  expect(calendarOffset(1967, false)).toBe(8);
  expect(calendarOffset(1968, false)).toBe(7);
  expect(calendarOffset(1975, true)).toBe(8);
  expect(calendarOffset(1976, true)).toBe(7);
});

test("lunar dates: Tết is 1/1, the day before is in month 12 of the previous year", () => {
  expect(lunarDate(2024, 2, 10, 7)).toEqual({ year: 2024, month: 1, day: 1, leap: false });
  expect(lunarDate(2024, 2, 9, 7)).toEqual({ year: 2023, month: 12, day: 30, leap: false });
});

test("leap months: Vietnam 1985 (21 Mar, research §3, S4) and 2023 are leap month 2", () => {
  expect(lunarDate(1985, 3, 21, 7)).toEqual({ year: 1985, month: 2, day: 1, leap: true });
  expect(lunarDate(2023, 3, 22, 7)).toEqual({ year: 2023, month: 2, day: 1, leap: true });
  expect(lunarDate(2023, 3, 21, 7)).toMatchObject({ month: 2, leap: false });
});

test("year pillar from the lunar year: 1984 Giáp Tý, 2026 Bính Ngọ; the day before Tết keeps the old animal", () => {
  expect(name(yearPillar(1984))).toBe("Giáp Tý");
  expect(name(yearPillar(2026))).toBe("Bính Ngọ");
  expect(CHI[yearPillar(lunarDate(2024, 2, 9, 7).year) % 12]).toBe("Mão");
  expect(CHI[yearPillar(lunarDate(2024, 2, 10, 7).year) % 12]).toBe("Thìn");
});

test("day pillar: 1 Oct 1949 and 18 Feb 1912 are Giáp Tý (research §2, S9)", () => {
  expect(name(dayPillar(1949, 10, 1))).toBe("Giáp Tý");
  expect(name(dayPillar(1912, 2, 18))).toBe("Giáp Tý");
  expect(name(dayPillar(1949, 10, 2))).toBe("Ất Sửu");
});

test("month pillar: month 1 of a Giáp year is Bính Dần, of a Mậu year Giáp Dần; month 12 of 1984 is Đinh Sửu", () => {
  expect(name(monthPillar(1984, 1))).toBe("Bính Dần");
  expect(name(monthPillar(1988, 1))).toBe("Giáp Dần");
  expect(name(monthPillar(1984, 12))).toBe("Đinh Sửu");
});

test("hour pillar: a Giáp day starts at Giáp Tý; Ất day 13:30 is Quý Mùi", () => {
  expect(name(hourPillar(0, 0))).toBe("Giáp Tý");
  expect(name(hourPillar(1, 13))).toBe("Quý Mùi");
  expect(name(hourPillar(1, 23))).toBe("Bính Tý"); // 23:00 belongs to the next day's Tý: the caller passes that day
});

test("mệnh by nạp âm: Giáp Tý Kim, Bính Ngọ Thủy, Mậu Thìn Mộc, Canh Ngọ Thổ, Bính Dần Hỏa", () => {
  expect([yearPillar(1984), yearPillar(2026), yearPillar(1988), yearPillar(1990), yearPillar(1986)].map(menh)).toEqual([
    "kim",
    "thuy",
    "moc",
    "tho",
    "hoa",
  ]);
});
