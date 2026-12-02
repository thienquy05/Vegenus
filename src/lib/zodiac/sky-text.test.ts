import { describe, expect, it, vi } from "vitest";
import type { BirthSky, SkyEvent } from "./sky";
import { skyText } from "./sky-text";

// The guest page imports this module: it must not load the astronomy library (it computes nothing).
vi.mock("astronomy-engine", () => {
  throw new Error("astronomy-engine reached the sky text");
});

// The sky line and list (T4.4; .design/zodiac/sky SKY.md, design 5 §5.3): composed from the stored sky only.
const BODIES = ["sun", "moon", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"] as const;
const sky = (over: Partial<BirthSky> = {}, events: SkyEvent[] = []): BirthSky => ({
  approximate: true,
  moon: { phase: 4, illumination: 99, waxing: false, supermoon: false },
  bodies: BODIES.map((body, i) => ({ body, lon: i * 30 + 5, sign: i })),
  events,
  ...over,
});

describe("skyText", () => {
  it("starts with the Moon phase and names an eclipse with its signed distance", () => {
    expect(skyText(sky({}, [{ kind: "lunar_eclipse", type: "total", days: -5 }]), "en").line).toBe(
      "Moon phase: Full Moon. There was a total lunar eclipse 5 days before.",
    );
    expect(skyText(sky({}, [{ kind: "solar_eclipse", type: "annular", days: 1 }]), "vi").line).toBe(
      "Pha Mặt Trăng: Trăng tròn. Có nhật thực hình khuyên 1 ngày sau đó.",
    );
  });

  it("keeps at most two events, ranked eclipse, supermoon, meteor peak, season, opposition, conjunction, elongation, shower", () => {
    const events: SkyEvent[] = [
      { kind: "elongation", body: "venus", days: 0 },
      { kind: "conjunction", body: "mercury", days: -3 },
      { kind: "equinox", days: 1 },
      { kind: "opposition", body: "mars", days: 2 },
      { kind: "meteor_shower", shower: "perseids", peak: false },
    ];
    expect(skyText(sky({}, events), "en").line).toBe("Moon phase: Full Moon. There was an equinox 1 day after. Mars was at opposition 2 days after.");
    const moon = { phase: 4, illumination: 100, waxing: false, supermoon: true };
    expect(skyText(sky({ moon }, [...events, { kind: "meteor_shower", shower: "geminids", peak: true }]), "en").line).toBe(
      "Moon phase: Full Moon. It was close to a supermoon (a new or full Moon near Earth). The Geminids meteor shower was near its peak that day.",
    );
    expect(skyText(sky({}, [{ kind: "meteor_shower", shower: "southern_delta_aquariids", peak: false }]), "vi").line).toBe(
      "Pha Mặt Trăng: Trăng tròn. Mưa sao băng Delta Aquariids phương Nam diễn ra trong ngày đó.",
    );
  });

  it("orders ties by distance, then the earlier one, then kind and body", () => {
    const events: SkyEvent[] = [
      { kind: "conjunction", body: "venus", days: 2 },
      { kind: "conjunction", body: "mercury", days: -2 },
      { kind: "conjunction", body: "jupiter", days: 3 },
    ];
    expect(skyText(sky({}, events), "en").line).toBe(
      "Moon phase: Full Moon. Mercury was in conjunction with the Sun 2 days before. Venus was in conjunction with the Sun 2 days after.",
    );
    const same: SkyEvent[] = [
      { kind: "conjunction", body: "venus", days: 1 },
      { kind: "conjunction", body: "mercury", days: 1 },
    ];
    expect(skyText(sky({}, same), "en").line).toContain("Mercury was in conjunction with the Sun 1 day after. Venus");
  });

  it("says 'within about half a day' for a rounded distance of zero, never 'the same day'", () => {
    expect(skyText(sky({}, [{ kind: "solstice", days: 0 }]), "en").line).toBe(
      "Moon phase: Full Moon. There was a solstice within about half a day of the birth.",
    );
    expect(skyText(sky({}, [{ kind: "opposition", body: "saturn", days: 0 }]), "vi").line).toBe(
      "Pha Mặt Trăng: Trăng tròn. Sao Thổ ở vị trí xung đối với Mặt Trời trong vòng khoảng nửa ngày quanh lúc chào đời.",
    );
  });

  it("lists the Moon first, then the Sun and the planets, with the sign of each stored longitude", () => {
    const { list } = skyText(sky(), "en");
    expect(list).toEqual([
      "Moon: Full Moon, 99% illuminated, in Taurus",
      "Sun in Aries",
      "Mercury in Gemini",
      "Venus in Cancer",
      "Mars in Leo",
      "Jupiter in Virgo",
      "Saturn in Libra",
      "Uranus in Scorpio",
      "Neptune in Sagittarius",
    ]);
    expect(skyText(sky(), "vi").list[0]).toBe("Mặt Trăng: Trăng tròn, 99% được chiếu sáng, ở cung Kim Ngưu");
  });

  it("marks a body below the horizon only on a timed sky, and gives the midday note only on an approximate one", () => {
    const timed = sky({ approximate: false, bodies: sky().bodies.map((b) => ({ ...b, above: b.body !== "mars" })) });
    const t = skyText(timed, "en");
    expect(t.list[4]).toBe("Mars in Leo · below the horizon");
    expect(t.list.filter((x) => x.includes("horizon"))).toHaveLength(1);
    expect(t.note).toBeNull();
    const a = skyText(sky({ bodies: sky().bodies.map((b) => ({ ...b, above: false })) }), "vi"); // an approximate sky never dims
    expect(a.list.some((x) => x.includes("chân trời"))).toBe(false);
    expect(a.note).toBe("Các vị trí được ước tính vào giữa trưa.");
  });

  it("names all eight phases", () => {
    const names = [0, 1, 2, 3, 4, 5, 6, 7].map((phase) => skyText(sky({ moon: { phase, illumination: 50, waxing: phase < 4, supermoon: false } }), "en").line);
    expect(names.map((x) => x.slice("Moon phase: ".length, -1))).toEqual([
      "New Moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full Moon", "Waning gibbous", "Last quarter", "Waning crescent",
    ]);
  });
});
