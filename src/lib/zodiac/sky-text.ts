// The sky at birth in words (T4.4; design 5 §5.3; .design/zodiac/sky SKY.md): the generated line (the Moon phase and at
// most two nearby events) and the list that is the DOM equivalent of the ring. Fixed texts we wrote, read-only for the
// owner (Q82), composed from the stored sky only, so they can say nothing the sky does not already hold.
import { SIGNS, type Lang } from "./reference";
// Types only: sky.ts computes with astronomy-engine, which must not reach the guest bundle.
import type { BirthSky, SkyBody, SkyEvent } from "./sky";

type Pair = [string, string];
const PHASES: Pair[] = [
  ["New Moon", "Trăng non"],
  ["Waxing crescent", "Trăng lưỡi liềm đầu tháng"],
  ["First quarter", "Trăng thượng huyền"],
  ["Waxing gibbous", "Trăng khuyết đầu tháng"],
  ["Full Moon", "Trăng tròn"],
  ["Waning gibbous", "Trăng khuyết cuối tháng"],
  ["Last quarter", "Trăng hạ huyền"],
  ["Waning crescent", "Trăng lưỡi liềm cuối tháng"],
];
const BODY: Record<SkyBody, Pair> = {
  sun: ["Sun", "Mặt Trời"],
  moon: ["Moon", "Mặt Trăng"],
  mercury: ["Mercury", "Sao Thủy"],
  venus: ["Venus", "Sao Kim"],
  mars: ["Mars", "Sao Hỏa"],
  jupiter: ["Jupiter", "Sao Mộc"],
  saturn: ["Saturn", "Sao Thổ"],
  uranus: ["Uranus", "Sao Thiên Vương"],
  neptune: ["Neptune", "Sao Hải Vương"],
};
const SHOWER: Record<string, Pair> = {
  quadrantids: ["Quadrantids", "Quadrantids"],
  lyrids: ["Lyrids", "Lyrids"],
  eta_aquariids: ["Eta Aquariids", "Eta Aquariids"],
  southern_delta_aquariids: ["Southern Delta Aquariids", "Delta Aquariids phương Nam"],
  perseids: ["Perseids", "Perseids"],
  october_draconids: ["October Draconids", "Draconids tháng Mười"],
  orionids: ["Orionids", "Orionids"],
  southern_taurids: ["Southern Taurids", "Taurids phương Nam"],
  northern_taurids: ["Northern Taurids", "Taurids phương Bắc"],
  leonids: ["Leonids", "Leonids"],
  geminids: ["Geminids", "Geminids"],
  ursids: ["Ursids", "Ursids"],
};
const TYPE: Record<string, Pair> = { penumbral: ["penumbral", "nửa tối"], partial: ["partial", "một phần"], annular: ["annular", "hình khuyên"], total: ["total", "toàn phần"] };
const T = {
  moon: ["Moon phase: {phase}.", "Pha Mặt Trăng: {phase}."],
  supermoon: ["It was close to a supermoon (a new or full Moon near Earth).", "Khi ấy gần thời điểm siêu trăng (trăng non hoặc trăng tròn ở gần Trái Đất)."],
  lunar_eclipse: ["There was a {type} lunar eclipse {when}.", "Có nguyệt thực {type} {when}."],
  solar_eclipse: ["There was a {type} solar eclipse {when}.", "Có nhật thực {type} {when}."],
  conjunction: ["{body} was in conjunction with the Sun {when}.", "{body} giao hội với Mặt Trời {when}."],
  opposition: ["{body} was at opposition {when}.", "{body} ở vị trí xung đối với Mặt Trời {when}."],
  elongation: ["{body} reached its greatest angular distance from the Sun {when}.", "{body} đạt góc lệch lớn nhất so với Mặt Trời {when}."],
  equinox: ["There was an equinox {when}.", "Có tiết xuân phân hoặc thu phân {when}."],
  solstice: ["There was a solstice {when}.", "Có tiết hạ chí hoặc đông chí {when}."],
  meteor_shower: ["The {shower} meteor shower was active that day.", "Mưa sao băng {shower} diễn ra trong ngày đó."],
  meteor_peak: ["The {shower} meteor shower was near its peak that day.", "Mưa sao băng {shower} gần cực đại vào ngày đó."],
  near: ["within about half a day of the birth", "trong vòng khoảng nửa ngày quanh lúc chào đời"],
  before: ["{n} days before", "{n} ngày trước đó"],
  beforeOne: ["1 day before", "1 ngày trước đó"],
  after: ["{n} days after", "{n} ngày sau đó"],
  afterOne: ["1 day after", "1 ngày sau đó"],
  note: ["These positions are estimated for midday.", "Các vị trí được ước tính vào giữa trưa."],
  itemMoon: ["Moon: {phase}, {n}% illuminated, in {sign}", "Mặt Trăng: {phase}, {n}% được chiếu sáng, ở cung {sign}"],
  item: ["{body} in {sign}", "{body} ở cung {sign}"],
  below: ["{item} · below the horizon", "{item} · dưới đường chân trời"],
} satisfies Record<string, Pair>;

const ORDER: SkyBody[] = ["moon", "sun", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"];

// Events ranked for the line; a flagged supermoon ranks as an event with no distance.
type Ranked = SkyEvent | { kind: "supermoon" };
const RANK = (e: Ranked) =>
  e.kind === "lunar_eclipse" || e.kind === "solar_eclipse" ? 0
    : e.kind === "supermoon" ? 1
      : e.kind === "meteor_shower" ? (e.peak ? 2 : 7)
        : e.kind === "equinox" || e.kind === "solstice" ? 3
          : { opposition: 4, conjunction: 5, elongation: 6 }[e.kind];
const days = (e: Ranked) => ("days" in e ? e.days : 0);
const id = (e: Ranked) => `${e.kind} ${"body" in e ? e.body : ""}`;

export function skyText(sky: BirthSky, lang: Lang) {
  const i = lang === "vi" ? 1 : 0;
  const say = (t: Pair, vars: Record<string, string | number> = {}) => t[i].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));
  const phase = PHASES[sky.moon.phase][i];
  const when = (n: number) => say(n === 0 ? T.near : n === -1 ? T.beforeOne : n === 1 ? T.afterOne : n < 0 ? T.before : T.after, { n: Math.abs(n) });
  const sentence = (e: Ranked) => {
    switch (e.kind) {
      case "supermoon":
        return say(T.supermoon);
      case "lunar_eclipse":
      case "solar_eclipse":
        return say(T[e.kind], { type: (TYPE[e.type] ?? [e.type, e.type])[i], when: when(e.days) });
      case "conjunction":
      case "opposition":
      case "elongation":
        return say(T[e.kind], { body: BODY[e.body][i], when: when(e.days) });
      case "equinox":
      case "solstice":
        return say(T[e.kind], { when: when(e.days) });
      case "meteor_shower":
        return say(e.peak ? T.meteor_peak : T.meteor_shower, { shower: (SHOWER[e.shower] ?? [e.shower, e.shower])[i] });
    }
  };
  const ranked: Ranked[] = [...sky.events, ...(sky.moon.supermoon ? [{ kind: "supermoon" as const }] : [])].sort(
    (a, b) => RANK(a) - RANK(b) || Math.abs(days(a)) - Math.abs(days(b)) || days(a) - days(b) || id(a).localeCompare(id(b)),
  );
  const line = [say(T.moon, { phase }), ...ranked.slice(0, 2).map(sentence)].join(" ");

  const list = ORDER.flatMap((name) => {
    const b = sky.bodies.find((x) => x.body === name);
    if (!b) return [];
    const sign = SIGNS[b.sign][lang];
    const item = b.body === "moon" ? say(T.itemMoon, { phase, n: sky.moon.illumination, sign }) : say(T.item, { body: BODY[b.body][i], sign });
    return [!sky.approximate && b.above === false ? say(T.below, { item }) : item];
  });
  return { line, list, note: sky.approximate ? say(T.note) : null };
}
