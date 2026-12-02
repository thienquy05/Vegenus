import { expect, test } from "vitest";
import { BODIES, sky, type SkyEvent } from "./sky";
import { sunSign } from "./western";

// T4.4: the sky at birth (PRD Q50; design 3 §3.10-3.11; design 5 §5.2), computed once at save from the birth record by
// the astronomy library and stored as `birth_sky`. Fixtures are public sky events, never a person's birthday. Without a
// time the values are for local noon in Vietnam (UTC+7, 05:00 UTC) and marked approximate.
const HANOI = 1581130;
const event = (s: ReturnType<typeof sky>, kind: string) => s.events.find((e) => e.kind === kind) as (SkyEvent & { days: number }) | undefined;
const body = (s: ReturnType<typeof sky>, name: string) => s.bodies.find((b) => b.body === name)!;

test("the stored form holds no date, time, place or timestamp, only the moment's sky (design 3 §3.10)", () => {
  const s = sky({ date: "2019-01-21", time: "12:00", place: HANOI });
  expect(Object.keys(s).sort()).toEqual(["approximate", "bodies", "events", "moon"]);
  expect(s.bodies.map((b) => b.body)).toEqual([...BODIES]);
  const text = JSON.stringify(s);
  expect(text).not.toMatch(/\d{4}-\d{2}|\d{2}:\d{2}|T\d{2}|1581130|Hanoi|"lat"/i);
  for (const b of s.bodies) {
    expect(b.lon).toBeGreaterThanOrEqual(0);
    expect(b.lon).toBeLessThan(360);
    expect(b.sign).toBe(Math.floor(b.lon / 30));
  }
});

test("the Moon's phase, illumination and waxing follow from the stored Sun and Moon longitudes alone, so they reveal nothing finer", () => {
  for (const [date, time] of [["1985-03-03", "06:10"], ["1999-12-25", "21:45"], ["2012-06-30", "13:05"], ["2026-04-17", "02:30"], ["1990-02-01", "18:00"], ["2001-03-02", "03:00"]]) {
    const s = sky({ date, time, place: HANOI });
    const d = (body(s, "moon").lon - body(s, "sun").lon + 360) % 360;
    expect(s.moon.illumination, date).toBe(Math.round(((1 - Math.cos((d * Math.PI) / 180)) / 2) * 100));
    expect(s.moon.waxing, date).toBe(d < 180);
    expect(s.moon.phase, date).toBe(Math.round(d / 45) % 8);
  }
});

test("longitudes are stored in whole degrees, cut down (the Moon then fixes the time to at most about 2 h, sometimes less where a Sun or Mercury degree changes that day), so a body never rounds into the next sign", () => {
  for (const date of ["1985-03-03", "1999-12-25", "2012-06-30", "2026-04-17"]) {
    for (const b of sky({ date, time: "08:30", place: HANOI }).bodies) {
      expect(Number.isInteger(b.lon), b.body).toBe(true);
      expect(b.sign).toBe(Math.floor(b.lon / 30));
    }
  }
  // The Sun entered Taurus (30°) on 1990-04-20 at about 08:26 UTC; at 14:50 in Hanoi (07:50 UTC) it stood at 29.97°.
  const sun = sky({ date: "1990-04-20", time: "14:50", place: HANOI }).bodies[0];
  expect([sun.lon, sun.sign]).toEqual([29, 0]);
});

test("the Sun's stored sign is the chart's sun sign at the same moment", () => {
  for (const date of ["1990-07-15", "2003-11-02", "2024-02-10"]) {
    expect(body(sky({ date }), "sun").sign).toBe(sunSign(new Date(`${date}T05:00Z`)));
  }
});

test("the Moon: 2019-01-21 total lunar eclipse at a perigee full Moon (supermoon); 2019-09-14 full Moon near apogee is not one", () => {
  const s = sky({ date: "2019-01-21" });
  expect(s.moon).toMatchObject({ phase: 4, supermoon: true });
  expect(s.moon.illumination).toBeGreaterThanOrEqual(99);
  expect(event(s, "lunar_eclipse")).toMatchObject({ type: "total", days: 0 });
  const micro = sky({ date: "2019-09-14" });
  expect(micro.moon).toMatchObject({ phase: 4, supermoon: false });
  const crescent = sky({ date: "2019-01-10" }); // four days after the new Moon of 6 January
  expect(crescent.moon).toMatchObject({ phase: 1, waxing: true, supermoon: false });
  expect(crescent.moon.illumination).toBeLessThan(25);
});

test("design 5 test 9: the lit fraction follows from the Sun and Moon on the ring, within 5 points of the stored illumination", () => {
  for (const date of ["1985-03-03", "1999-12-25", "2012-06-30", "2026-04-17"]) {
    const s = sky({ date });
    const angle = ((body(s, "moon").lon - body(s, "sun").lon) * Math.PI) / 180;
    expect(Math.abs(((1 - Math.cos(angle)) / 2) * 100 - s.moon.illumination)).toBeLessThanOrEqual(5);
    expect(s.moon.waxing).toBe((body(s, "moon").lon - body(s, "sun").lon + 360) % 360 < 180);
  }
});

test("eclipses within 14 days carry their signed distance in days: 5 days after a lunar eclipse, the day of a solar one", () => {
  expect(event(sky({ date: "2019-01-26" }), "lunar_eclipse")).toMatchObject({ type: "total", days: -5 });
  const solar = event(sky({ date: "2017-08-21" }), "solar_eclipse")!;
  expect(solar).toMatchObject({ type: "total" });
  expect(Math.abs(solar.days)).toBeLessThanOrEqual(1);
  expect(event(sky({ date: "2019-02-20" }), "lunar_eclipse")).toBeUndefined();
});

test("planet events within 3 days: Mars at opposition 2018-07-27, Venus at greatest elongation 2020-03-24", () => {
  const mars = sky({ date: "2018-07-27" }).events.find((e) => e.kind === "opposition" && e.body === "mars");
  expect(mars).toBeDefined();
  const venus = sky({ date: "2020-03-24" }).events.find((e) => e.kind === "elongation" && e.body === "venus");
  expect(venus).toBeDefined();
  expect(Math.abs((venus as { days: number }).days)).toBeLessThanOrEqual(1);
  expect(sky({ date: "2018-10-01" }).events.find((e) => e.kind === "opposition" && e.body === "mars")).toBeUndefined();
});

test("equinox and solstice within 1 day", () => {
  expect(event(sky({ date: "2000-03-20" }), "equinox")).toMatchObject({ days: 0 });
  expect(event(sky({ date: "2020-12-21" }), "solstice")).toMatchObject({ days: 0 });
  expect(event(sky({ date: "2020-12-24" }), "solstice")).toBeUndefined();
});

test("one meteor shower active on the local birth date, its peak called out within 2 days; a peaking shower first, then the higher rate", () => {
  expect(sky({ date: "2010-08-12" }).events.filter((e) => e.kind === "meteor_shower")).toEqual([{ kind: "meteor_shower", shower: "perseids", peak: true }]);
  expect(event(sky({ date: "2010-08-20" }), "meteor_shower")).toMatchObject({ shower: "perseids", peak: false }); // both August showers active
  expect(event(sky({ date: "2010-08-01" }), "meteor_shower")).toMatchObject({ shower: "southern_delta_aquariids", peak: true });
  expect(event(sky({ date: "2011-01-02" }), "meteor_shower")).toMatchObject({ shower: "quadrantids", peak: true });
  expect(event(sky({ date: "2010-12-30" }), "meteor_shower")).toMatchObject({ shower: "quadrantids", peak: false });
  expect(event(sky({ date: "2010-02-15" }), "meteor_shower")).toBeUndefined();
});

test("with a time and place the bodies say whether they were above the horizon; without a time nothing does and it is approximate", () => {
  const noon = sky({ date: "2019-01-21", time: "12:00", place: HANOI });
  expect(noon.approximate).toBe(false);
  expect(body(noon, "sun").above).toBe(true);
  expect(body(noon, "moon").above).toBe(false); // a full Moon is opposite the Sun
  const midnight = sky({ date: "2019-01-21", time: "00:30", place: HANOI });
  expect([body(midnight, "sun").above, body(midnight, "moon").above]).toEqual([false, true]);
  const day = sky({ date: "2019-01-21", place: HANOI });
  expect(day.approximate).toBe(true);
  expect(day.bodies.every((b) => !("above" in b))).toBe(true);
});
