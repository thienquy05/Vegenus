// The sky at birth (PRD Q50; design 3 §3.10-3.11), computed once at save from the decrypted birth record and stored as
// `birth_sky`. It holds the moment's sky only: no date, time, place or timestamp (events carry a signed distance in days).
// Longitudes are geocentric, on the true ecliptic of date, like the stored sun sign. Without a time the values are for
// local noon and marked approximate, and no body says whether it was above the horizon.
import {
  Body,
  Equator,
  GeoMoon,
  GeoVector,
  Horizon,
  KM_PER_AU,
  Observer,
  RotateVector,
  Rotation_EQJ_ECT,
  SearchGlobalSolarEclipse,
  SearchLunarEclipse,
  SearchMaxElongation,
  SearchMoonPhase,
  SearchRelativeLongitude,
  Seasons,
  SphereFromVector,
} from "astronomy-engine";
import { at, type Birth } from "./chart";
import { place } from "./places";

export const BODIES = ["sun", "moon", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"] as const;
export type SkyBody = (typeof BODIES)[number];
const ENGINE: Record<SkyBody, Body> = {
  sun: Body.Sun,
  moon: Body.Moon,
  mercury: Body.Mercury,
  venus: Body.Venus,
  mars: Body.Mars,
  jupiter: Body.Jupiter,
  saturn: Body.Saturn,
  uranus: Body.Uranus,
  neptune: Body.Neptune,
};

export type SkyEvent =
  | { kind: "lunar_eclipse" | "solar_eclipse"; type: string; days: number }
  | { kind: "conjunction" | "opposition" | "elongation"; body: SkyBody; days: number }
  | { kind: "equinox" | "solstice"; days: number }
  | { kind: "meteor_shower"; shower: string; peak: boolean };
export type BirthSky = {
  approximate: boolean;
  // phase: 0 new, 1 waxing crescent, 2 first quarter, 3 waxing gibbous, 4 full, 5 waning gibbous, 6 last quarter, 7 waning crescent
  moon: { phase: number; illumination: number; waxing: boolean; supermoon: boolean };
  bodies: { body: SkyBody; lon: number; sign: number; above?: boolean }[];
  events: SkyEvent[];
};

// Research §5 (IMO peaks via the S25 list): [id, active from, active to, peak, ZHR], as month * 100 + day. Peaks move by
// a day or two between years, so "peak" means within 2 days of the listed day.
const SHOWERS: [string, number, number, number, number][] = [
  ["quadrantids", 1228, 112, 103, 80],
  ["lyrids", 414, 430, 422, 18],
  ["eta_aquariids", 419, 528, 506, 50],
  ["southern_delta_aquariids", 712, 823, 731, 25],
  ["perseids", 717, 824, 813, 100],
  ["october_draconids", 1006, 1010, 1009, 5],
  ["orionids", 1002, 1107, 1021, 20],
  ["southern_taurids", 920, 1120, 1105, 7],
  ["northern_taurids", 1020, 1210, 1112, 5],
  ["leonids", 1106, 1130, 1117, 15],
  ["geminids", 1204, 1220, 1214, 150],
  ["ursids", 1217, 1226, 1222, 10],
];
const DAY = 86_400_000;
const yearDay = (md: number) => Date.UTC(2001, Math.floor(md / 100) - 1, md % 100) / DAY; // a common year
const apart = (a: number, b: number) => Math.min(Math.abs(yearDay(a) - yearDay(b)), 365 - Math.abs(yearDay(a) - yearDay(b)));

function shower(date: string): SkyEvent | undefined {
  const md = Number(date.slice(5, 7)) * 100 + Number(date.slice(8, 10));
  const active = SHOWERS.filter(([, from, to]) => (from <= to ? md >= from && md <= to : md >= from || md <= to))
    .map(([id, , , peak, zhr]) => ({ id, peak: apart(md, peak) <= 2, zhr }))
    .sort((a, b) => Number(b.peak) - Number(a.peak) || b.zhr - a.zhr);
  return active[0] && { kind: "meteor_shower", shower: active[0].id, peak: active[0].peak };
}

// Whole degrees, cut down: a body never rounds into the next sign (the stored sign is floor(lon / 30), as the chart's),
// and the Moon (about 0.5° an hour) then fixes the birth time to at most about 2 hours (less where the Sun's or Mercury's
// degree changes that day; the consent text says the sky reveals the exact birthday, not the time).
const longitude = (b: Body, t: Date) => Math.floor(SphereFromVector(RotateVector(Rotation_EQJ_ECT(t), GeoVector(b, t, true))).lon) % 360;

// A new or full Moon within a day whose distance is under 360,000 km (the common "supermoon" bound).
const supermoon = (t: Date) =>
  [0, 180].some((target) => {
    const s = SearchMoonPhase(target, new Date(t.getTime() - 1.5 * DAY), 3);
    return !!s && Math.abs(s.date.getTime() - t.getTime()) <= DAY && GeoMoon(s).Length() * KM_PER_AU < 360_000;
  });

function events(t: Date): SkyEvent[] {
  const within = (e: Date, n: number) => Math.abs(e.getTime() - t.getTime()) <= n * DAY;
  const days = (e: Date) => Math.round((e.getTime() - t.getTime()) / DAY) || 0;
  const back = (n: number) => new Date(t.getTime() - n * DAY);
  const out: SkyEvent[] = [];
  const lunar = SearchLunarEclipse(back(14));
  if (within(lunar.peak.date, 14)) out.push({ kind: "lunar_eclipse", type: lunar.kind, days: days(lunar.peak.date) });
  const solar = SearchGlobalSolarEclipse(back(14));
  if (within(solar.peak.date, 14)) out.push({ kind: "solar_eclipse", type: solar.kind, days: days(solar.peak.date) });
  for (const body of BODIES.slice(2)) {
    for (const target of [0, 180]) {
      const e = SearchRelativeLongitude(ENGINE[body], target, back(3)).date;
      // Heliocentric: 0° is an outer planet's opposition or an inner planet's inferior conjunction; 180° a conjunction.
      const kind = target === 0 && body !== "mercury" && body !== "venus" ? "opposition" : "conjunction";
      if (within(e, 3)) out.push({ kind, body, days: days(e) });
    }
    if (body === "mercury" || body === "venus") {
      const e = SearchMaxElongation(ENGINE[body], back(3)).time.date;
      if (within(e, 3)) out.push({ kind: "elongation", body, days: days(e) });
    }
  }
  const s = Seasons(t.getUTCFullYear());
  for (const [kind, e] of [["equinox", s.mar_equinox], ["solstice", s.jun_solstice], ["equinox", s.sep_equinox], ["solstice", s.dec_solstice]] as const) {
    if (within(e.date, 1)) out.push({ kind, days: days(e.date) });
  }
  return out;
}

export function sky(b: Birth): BirthSky {
  const p = b.place === undefined ? undefined : place(b.place);
  const timed = !!(b.time && p);
  const t = at(p, b.date, timed ? b.time! : "12:00");
  const observer = timed ? new Observer(p!.lat, p!.lon, 0) : null;
  const bodies = BODIES.map((body) => {
    const lon = longitude(ENGINE[body], t);
    const entry: BirthSky["bodies"][number] = { body, lon, sign: Math.floor(lon / 30) };
    if (observer) {
      const eq = Equator(ENGINE[body], t, observer, true, true);
      entry.above = Horizon(t, observer, eq.ra, eq.dec, "normal").altitude > 0;
    }
    return entry;
  });
  const meteor = shower(b.date);
  // From the stored whole-degree longitudes, not the exact moment, so the Moon's values add nothing finer than them.
  const angle = (bodies[1].lon - bodies[0].lon + 360) % 360;
  return {
    approximate: !timed,
    moon: {
      phase: Math.round(angle / 45) % 8,
      illumination: Math.round(((1 - Math.cos((angle * Math.PI) / 180)) / 2) * 100),
      waxing: angle < 180,
      supermoon: supermoon(t),
    },
    bodies,
    events: meteor ? [...events(t), meteor] : events(t),
  };
}
