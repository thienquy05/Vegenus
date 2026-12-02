// A partner's chart, computed once at save from the decrypted birth data and stored (design 3 §3.10, Q46, Q47).
// Signs are 0 Aries … 11 Pisces; pillars are sexagenary indexes (0 Giáp Tý … 59 Quý Hợi; the year's branch is the
// animal, its mệnh comes from lunar.ts). Nothing here logs, stores or sends the birth data.
import { calendarOffset, dayOf, dayPillar, hourPillar, isoDay, lunarDate, monthPillar, tet, yearPillar } from "./lunar";
import { localToUtc, place, southVietnam, type Place } from "./places";
import { moonSign, risingSign, sunSign } from "./western";

// Raise when a rule changes (a corrected Tết table, a new note): stored charts are then recomputed (design 3 §3.10).
export const CALC_VERSION = 1;

export type Birth = { date: string; time?: string; place?: number };
export type Note = "cusp" | "south_calendar" | "not_cross_checked" | "hour_boundary" | "old_clock";
export type Chart = {
  western_sign: number;
  moon_sign: number | null;
  rising_sign: number | null;
  vn_year: number;
  vn_month: number;
  vn_day: number;
  vn_hour: number | null;
  notes: Note[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Server-side validation (E40): a real calendar day from 1920 to today (UTC) within Q52's range, a time only with a
// place (rising sign and hour pillar need both), a place from the list, and no other field.
export function validBirth(value: unknown): Birth | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { date, time, place: id, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || typeof date !== "string" || !DATE.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  if (isoDay(dayOf(y, m, d)) !== date || y < 1920 || y > 2030 || date > new Date().toISOString().slice(0, 10)) return null;
  if (time !== undefined && (typeof time !== "string" || !TIME.test(time) || id === undefined)) return null;
  if (id !== undefined && (typeof id !== "number" || !place(id))) return null;
  return { date, ...(time !== undefined && { time: time as string }), ...(id !== undefined && { place: id as number }) };
}

// Without a place, the local day is Vietnam's (UTC+7, research §1).
export const at = (p: Place | undefined, date: string, time: string) => {
  if (p) return localToUtc(p, date, time);
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(Date.UTC(y, m - 1, d, h - 7, mi));
};

function base(b: Birth) {
  const p = b.place === undefined ? undefined : place(b.place);
  const [y, m, d] = b.date.split("-").map(Number);
  const offset = calendarOffset(y, southVietnam(p));
  return { p, y, m, d, offset, lunar: lunarDate(y, m, d, offset) };
}

// The lunar date Z1 shows the owner.
export const lunarOf = (b: Birth) => base(b).lunar;

export function chart(b: Birth): Chart {
  const { p, y, m, d, offset, lunar } = base(b);
  const notes: Note[] = [];
  let western: number, moon: number | null, rising: number | null = null;
  if (b.time && p) {
    const birth = localToUtc(p, b.date, b.time);
    [western, moon, rising] = [sunSign(birth), moonSign(birth), risingSign(birth, p.lat, p.lon)];
  } else {
    const start = at(p, b.date, "00:00");
    const end = new Date(at(p, isoDay(dayOf(y, m, d) + 1), "00:00").getTime() - 1);
    western = sunSign(at(p, b.date, "12:00")); // E41: the sign at local noon, with a note when it changes that day
    if (sunSign(start) !== sunSign(end)) notes.push("cusp");
    moon = moonSign(start) === moonSign(end) ? moonSign(start) : null; // otherwise "needs birth time"
  }
  if (offset === 8 && y >= 1968) notes.push("south_calendar");
  // Q52: years with a passing comparison against an independent Tết table (lunar.test.ts): UTC+8 1920-1983, UTC+7 1984-2030.
  if (offset === 7 ? y < 1984 : y > 1983) notes.push("not_cross_checked");

  let day = dayPillar(y, m, d);
  let hour: number | null = null;
  if (b.time) {
    const [h, mi] = b.time.split(":").map(Number);
    if (h === 23) day = (day + 1) % 60; // the day pillar changes at 23:00, the start of giờ Tý
    hour = hourPillar(day, h);
    const fromOdd = (h * 60 + mi + 60) % 120; // minutes past the last odd hour (a branch boundary)
    if (Math.min(fromOdd, 120 - fromOdd) <= 20) notes.push("hour_boundary"); // research §2: ±20 minutes
    if (p?.country === "VN" && b.date < "1955-07-01") notes.push("old_clock"); // research §4: sources disagree
  }
  return {
    western_sign: western,
    moon_sign: moon,
    rising_sign: rising,
    vn_year: yearPillar(lunar.year),
    vn_month: monthPillar(lunar.year, lunar.month),
    vn_day: day,
    vn_hour: hour,
    notes,
  };
}

// Disclosure check (design 3 §3.10): how many dates of the Gregorian birth year match the basic snapshot (the shown sun
// sign holding at some time of that local day and, unless hidden, the lunar year's animal). A guest who knows the age
// knows that year; a cusp day stays possible while the shown sign holds for part of it.
export function narrowing(b: Birth, hideAnimal: boolean) {
  const { p, y, offset, lunar } = base(b);
  const sign = chart(b).western_sign;
  const newYear = dayOf(...(tet(y, offset).split("-").map(Number) as [number, number, number]));
  let count = 0;
  for (let day = dayOf(y, 1, 1); day < dayOf(y + 1, 1, 1); day += 1) {
    const sameAnimal = hideAnimal || (day >= newYear ? y : y - 1) === lunar.year;
    const start = sunSign(at(p, isoDay(day), "00:00"));
    const end = sunSign(new Date(at(p, isoDay(day + 1), "00:00").getTime() - 1));
    if (sameAnimal && (start === sign || end === sign)) count += 1;
  }
  return count;
}
