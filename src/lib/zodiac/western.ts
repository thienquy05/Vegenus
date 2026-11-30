// Western signs from Astronomy Engine (design 3 §3.10; research §1, §7): tropical signs are 30° sectors of the true
// ecliptic of date, 0 Aries … 11 Pisces. Offline: the library makes no network calls.
import { EclipticGeoMoon, SiderealTime, SunPosition } from "astronomy-engine";

const sign = (longitude: number) => Math.floor((((longitude % 360) + 360) % 360) / 30);
const RAD = Math.PI / 180;

export const sunSign = (t: Date) => sign(SunPosition(t).elon);
export const moonSign = (t: Date) => sign(EclipticGeoMoon(t).lon);

// The ecliptic longitude rising in the east (research §1, S8), from local sidereal time θ, latitude φ and obliquity ε.
export function ascendant(lstDeg: number, latDeg: number, oblDeg: number) {
  const [θ, φ, ε] = [lstDeg * RAD, latDeg * RAD, oblDeg * RAD];
  const λ = Math.atan2(Math.cos(θ), -(Math.sin(θ) * Math.cos(ε) + Math.tan(φ) * Math.sin(ε))) / RAD;
  return (λ + 360) % 360;
}

// Undefined for some degrees inside the polar circles, so none there ("rising sign not available here").
export function risingSign(t: Date, lat: number, lon: number) {
  if (Math.abs(lat) > 66) return null;
  const centuries = (t.getTime() - Date.UTC(2000, 0, 1, 12)) / (36_525 * 86_400_000);
  return sign(ascendant(SiderealTime(t) * 15 + lon, lat, 23.4392911 - 0.0130042 * centuries)); // mean obliquity
}
