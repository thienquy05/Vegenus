// The built-in birthplace list (design 3 §3.10): GeoNames, CC BY 4.0, built by scripts/zodiac-places.mjs. No birthplace
// ever reaches an outside service; a place is an id into this list.
import list from "./places.json";

export type Place = { id: number; name: string; country: string; region: string; lat: number; lon: number; zone: string };
const byId = new Map(
  (list as [number, string, string, string, number, number, string][]).map(([id, name, country, region, lat, lon, zone]) => [
    id,
    { id, name, country, region, lat, lon, zone },
  ]),
);

export const place = (id: number): Place | undefined => byId.get(id);
export const places = () => [...byId.values()];
export const southVietnam = (p: Place | undefined) => p?.country === "VN" && p.lat < 17;

// Node's time zone data has no Asia/Hanoi (tz backzone). Before 1955 the North shared the South's clock history
// (wartime +8 and +9, French-era +8, research §4), so northern places use Asia/Ho_Chi_Minh for those years.
const zoneAt = (p: Place, date: string) => (p.country === "VN" && p.zone === "Asia/Bangkok" && date < "1955-01-01" ? "Asia/Ho_Chi_Minh" : p.zone);

const offsetMinutes = (zone: string, t: Date) => {
  const text = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(t).find((p) => p.type === "timeZoneName")!.value;
  const m = /([+-])(\d{2}):(\d{2})/.exec(text); // "GMT" alone is UTC
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
};

// Local clock time at the birthplace to UTC, with the offset in force on that date (IANA history through ICU).
export function localToUtc(p: Place, date: string, time: string) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const zone = zoneAt(p, date);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const first = wall - offsetMinutes(zone, new Date(wall)) * 60_000;
  return new Date(wall - offsetMinutes(zone, new Date(first)) * 60_000);
}
