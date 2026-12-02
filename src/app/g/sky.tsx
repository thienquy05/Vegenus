import type { ReactNode } from "react";
import { skyText } from "@/lib/zodiac/sky-text";
import type { BirthSky } from "@/lib/zodiac/sky";
import type { Lang } from "./copy";

// The sky at birth drawn in 2D (T4.4; design 5 §5.2-§5.3; .design/zodiac/sky). Shared by Z2 and Z1, so it carries no
// styles of its own: each view styles it through its own class on the wrapper. Everything comes from the stored sky.
export const LIGHT = "#f6e7bd";
export const DARK = "#262c46";
const EDGE = "#8995ca";
export const COLORS = { sun: "#ffe0a0", moon: "#eef0ff", mercury: "#c2c3db", venus: "#ffddbc", mars: "#ffa598", jupiter: "#dcc4ae", saturn: "#f0d39e", uranus: "#b3e4de", neptune: "#a8b9ff" };

// The lit part, right side lit: a half disc plus (gibbous) or minus (crescent) half an ellipse whose x radius is
// |1 - 2k| r, so its area is exactly k of the disc. Waning mirrors it.
function MoonDisc({ r, illumination, transform }: { r: number; illumination: number; transform?: string }) {
  const rx = Math.abs((2 * illumination) / 100 - 1) * r;
  return (
    <g transform={transform}>
      <circle r={r} fill={DARK} />
      {illumination >= 100 ? (
        <circle r={r} fill={LIGHT} />
      ) : illumination > 0 ? (
        <path fill={LIGHT} d={`M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${illumination > 50 ? 1 : 0} 0 ${-r}Z`} />
      ) : null}
      <circle r={r} fill="none" stroke={EDGE} strokeWidth={0.6} />
    </g>
  );
}

export function Moon({ moon }: { moon: BirthSky["moon"] }) {
  return (
    <svg data-moon viewBox="-36 -36 72 72" width={72} height={72} aria-hidden="true" focusable="false">
      <MoonDisc r={32} illumination={moon.illumination} transform={moon.waxing ? undefined : "scale(-1 1)"} />
    </svg>
  );
}

// Zero at the right, angles growing anticlockwise; rounded to 0.01 px, far inside the 0.5° the placement test allows.
const point = (lon: number, radius = 94) => {
  const a = (lon * Math.PI) / 180;
  return [120 + radius * Math.cos(a), 120 - radius * Math.sin(a)].map((v) => Math.round(v * 100) / 100);
};

// The ring's 2D stand-in (Page mode while the 3D View is not drawn): the stored longitudes only, no latitude, no
// horizon line, no text. Bodies below the horizon are dimmed on a timed sky; the ring's Moon is lit from the Sun's side.
export function SkyWheel({ sky }: { sky: BirthSky }) {
  const [sx, sy] = point(sky.bodies.find((b) => b.body === "sun")?.lon ?? 0);
  const [mx, my] = point(sky.bodies.find((b) => b.body === "moon")?.lon ?? 0);
  const toSun = (Math.atan2(sy - my, sx - mx) * 180) / Math.PI;
  return (
    <svg data-wheel viewBox="0 0 240 240" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth={0.7} opacity={0.5}>
        <circle cx={120} cy={120} r={108} opacity={0.45} />
        <circle cx={120} cy={120} r={94} />
        {Array.from({ length: 12 }, (_, i) => {
          const [x, y] = point(i * 30, 89);
          const [x2, y2] = point(i * 30, 99);
          return <path key={i} d={`M${x} ${y}L${x2} ${y2}`} />;
        })}
      </g>
      {sky.bodies.map((b) => {
        const [x, y] = point(b.lon);
        return (
          <g key={b.body} data-body={b.body} transform={`translate(${x} ${y})`} opacity={!sky.approximate && b.above === false ? 0.36 : undefined}>
            {b.body === "moon" ? <MoonDisc r={6} illumination={sky.moon.illumination} transform={`rotate(${toSun})`} /> : <circle r={b.body === "sun" ? 7 : 4} fill={COLORS[b.body]} />}
          </g>
        );
      })}
    </svg>
  );
}

// The Moon disc, the generated line with "for fun", the midday note and the list (the ring's DOM equivalent). Z2 shows
// the guest's language; Z1 shows both, English then Vietnamese, as the rest of the owner area does.
export function SkyFacts({ sky, lang, fun, positions, heading = "h3", className }: { sky: BirthSky; lang: Lang | "both"; fun: ReactNode; positions: ReactNode; heading?: "h3" | "h4"; className?: string }) {
  const texts = (lang === "both" ? (["en", "vi"] as const) : [lang]).map((l) => skyText(sky, l));
  const say = (pick: (t: (typeof texts)[number]) => string | null) =>
    texts.length === 1 ? pick(texts[0]) : (
      <>
        <span lang="en">{pick(texts[0])}</span>
        <br />
        <span lang="vi">{pick(texts[1])}</span>
      </>
    );
  const H = heading;
  return (
    <div className={className}>
      <div data-summary>
        <Moon moon={sky.moon} />
        <div>
          <p data-fun>{fun}</p>
          <p>{say((t) => t.line)}</p>
          {sky.approximate && <p data-note>{say((t) => t.note)}</p>}
        </div>
      </div>
      <div data-positions>
        <H>{positions}</H>
        <ul>
          {texts[0].list.map((x, i) => (
            <li key={x}>{say((t) => t.list[i])}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
