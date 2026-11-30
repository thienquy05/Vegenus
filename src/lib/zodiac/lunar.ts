// The Vietnamese lunisolar calendar and the four pillars (design 3 §3.10; research §2-§3; Q51, Q52). Months start on
// the local day of the new moon; month 11 holds the winter solstice; in a 13-month year the first month without a major
// solar term (a multiple of 30° of solar longitude) is the leap month. New moons and solar longitudes come from
// Astronomy Engine, offline. Day numbers count days since 1970-01-01 in the calendar's zone (UTC+7 or UTC+8).
import { SearchMoonPhase, SearchSunLongitude, SunPosition } from "astronomy-engine";

export const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"] as const;
export const CHI = ["Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"] as const;
export type Menh = "kim" | "moc" | "thuy" | "hoa" | "tho";
export type Offset = 7 | 8;
export type Lunar = { year: number; month: number; day: number; leap: boolean };

const DAY = 86_400_000;
const dayNumber = (t: Date, offset: Offset) => Math.floor((t.getTime() + offset * 3_600_000) / DAY);
const midnight = (day: number, offset: Offset) => new Date(day * DAY - offset * 3_600_000);
export const dayOf = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / DAY);
export const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

// Local days of the new moons in [from, to).
function newMoons(from: number, to: number, offset: Offset) {
  const days: number[] = [];
  for (let t = midnight(from, offset); ; ) {
    const moon = SearchMoonPhase(0, t, 40)!.date;
    const day = dayNumber(moon, offset);
    if (day >= to) return days;
    days.push(day);
    t = new Date(moon.getTime() + DAY);
  }
}

// The major-term sector (0-11) at the start of a local day.
const sector = (day: number, offset: Offset) => Math.floor(SunPosition(midnight(day, offset)).elon / 30);

const memo = new Map<string, unknown>();
function cached<T>(key: string, make: () => T): T {
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key) as T;
}

// The first day of month 11 of Gregorian year y: the last new moon on or before the solstice's local day.
const month11 = (y: number, offset: Offset) =>
  cached(`m11:${y}:${offset}`, () => {
    const solstice = dayNumber(SearchSunLongitude(270, new Date(Date.UTC(y, 11, 1)), 40)!.date, offset);
    return newMoons(solstice - 40, solstice + 1, offset).at(-1)!;
  });

// The months of lunar year y, from month 11 of y-1 up to (not including) month 11 of y: start days and the leap index.
const yearMonths = (y: number, offset: Offset) =>
  cached(`year:${y}:${offset}`, () => {
    const end = month11(y, offset);
    const starts = newMoons(month11(y - 1, offset), end, offset);
    let leap = -1;
    if (starts.length === 13)
      for (let i = 1; i < 13 && leap < 0; i += 1) if (sector(starts[i], offset) === sector(starts[i + 1] ?? end, offset)) leap = i;
    return { starts, leap };
  });

const label = (i: number, leap: number) => {
  const n = leap >= 0 && i >= leap ? i - 1 : i;
  return { month: ((n + 10) % 12) + 1, leap: i === leap };
};

export function lunarDate(y: number, m: number, d: number, offset: Offset): Lunar {
  const day = dayOf(y, m, d);
  const year = day >= month11(y, offset) ? y + 1 : y;
  const { starts, leap } = yearMonths(year, offset);
  let i = starts.length - 1;
  while (starts[i] > day) i -= 1;
  const l = label(i, leap);
  return { year: l.month >= 11 && i < 4 ? year - 1 : year, month: l.month, day: day - starts[i] + 1, leap: l.leap };
}

// Tết of lunar year y: the first non-leap month 1.
export function tet(y: number, offset: Offset) {
  const { starts, leap } = yearMonths(y, offset);
  return isoDay(starts[starts.findIndex((_, i) => label(i, leap).month === 1 && !label(i, leap).leap)]);
}

// Q51: UTC+8 for births before 1968, UTC+7 after; a southern birthplace keeps UTC+8 to 1975.
export const calendarOffset = (year: number, south: boolean): Offset => (year < 1968 || (south && year <= 1975) ? 8 : 7);

// Sexagenary index (0 Giáp Tý … 59 Quý Hợi) of a stem and a branch of the same parity.
const sexagenary = (stem: number, branch: number) => {
  let i = stem;
  while (i % 12 !== branch) i += 10;
  return i;
};

export const yearPillar = (lunarYear: number) => (((lunarYear - 4) % 60) + 60) % 60;
export const dayPillar = (y: number, m: number, d: number) => (dayOf(y, m, d) + 2_440_588 + 49) % 60; // Julian day + 49
// Lunar months (as Vietnamese calendars print them); month 1 is Dần, its stem set by the year stem; a leap month
// takes its month's pillar.
export const monthPillar = (lunarYear: number, month: number) =>
  sexagenary((((yearPillar(lunarYear) % 10) % 5) * 2 + 2 + month - 1) % 10, (month + 1) % 12);
// Two-hour branches from 23:00 (giờ Tý); the Tý stem follows the day stem. 23:xx is passed with the next day's pillar.
export const hourPillar = (dayIndex: number, hour: number) => {
  const branch = Math.floor((hour + 1) / 2) % 12;
  return sexagenary((((dayIndex % 10) % 5) * 2 + branch) % 10, branch);
};

// Nạp âm: one element for each pair of the sixty (research §2).
const NAP_AM = "kim hoa moc tho kim hoa thuy tho kim moc thuy tho hoa moc thuy kim hoa moc tho kim hoa thuy tho kim moc thuy tho hoa moc thuy".split(" ") as Menh[];
export const menh = (index: number) => NAP_AM[Math.floor(index / 2)];
