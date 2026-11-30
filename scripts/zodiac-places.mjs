#!/usr/bin/env node
// Builds src/lib/zodiac/places.json, the Zodiac birthplace list (design 3 §3.10; research §6), from GeoNames
// (https://download.geonames.org/export/dump/, CC BY 4.0: the app credits GeoNames with a licence link).
// Usage: node scripts/zodiac-places.mjs <cities15000.txt> <admin1CodesASCII.txt> > src/lib/zodiac/places.json
// Kept: every Vietnamese city, every capital, every city of 500,000 people or more, and the largest city of each
// time zone, so a birthplace abroad can always be matched to a city in its own zone.
import { readFileSync } from "node:fs";

const [cities, admin1] = process.argv.slice(2).map((file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")));
const region = new Map(admin1.map((r) => [r[0], r[1]]));
const pop = (r) => Number(r[14]) || 0;

const keep = new Set(cities.filter((r) => r[8] === "VN" || r[7] === "PPLC" || pop(r) >= 500_000).map((r) => r[0]));
const largest = new Map();
for (const r of cities) if (r[17] && !(pop(largest.get(r[17]) ?? []) >= pop(r))) largest.set(r[17], r);
for (const r of largest.values()) keep.add(r[0]);

const zoneOk = (zone) => {
  try {
    return !!new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    return false;
  }
};

// GeoNames tags Vietnamese cities Asia/Bangkok or Asia/Ho_Chi_Minh unevenly (even within Hanoi). The clocks differed only
// before 13 Jun 1975, North against South (research §4), so the zone follows the 1954 border at the 17th parallel.
const zoneOf = (r) => (r[8] === "VN" ? (Number(r[4]) < 17 ? "Asia/Ho_Chi_Minh" : "Asia/Bangkok") : r[17]);

// [GeoNames id, name, country, region, latitude, longitude, IANA zone]
const places = cities
  .filter((r) => keep.has(r[0]) && zoneOk(r[17]))
  .map((r) => [Number(r[0]), r[1].normalize("NFC"), r[8], (region.get(`${r[8]}.${r[10]}`) ?? "").normalize("NFC"), +Number(r[4]).toFixed(4), +Number(r[5]).toFixed(4), zoneOf(r)])
  .sort((a, b) => a[0] - b[0]);

process.stdout.write(`[\n${places.map((p) => JSON.stringify(p)).join(",\n")}\n]\n`);
