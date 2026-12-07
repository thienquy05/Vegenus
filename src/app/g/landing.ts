import type { CSSProperties } from "react";
import type { ArtTheme } from "./together-art";

// Together's signature entrance, "A little world lands" (guest motion §10.1.3, T4.6 step 4): the map's still falls in
// its theme's own way, the slab is pressed once at contact, a contact shadow spreads, the theme's impact particles burst
// and the first four pins unfold. Transform and opacity only; everything ends by 1200 ms. The live map rests meanwhile
// (the stage is hidden while `html[data-landing]`, like while the menu card is moved), so the fall is drawn on the 2D
// still and the live map takes over at rest.
// shortcut: D's gold perimeter is one hairline outline fading in and out, not the 16-pose dash strip of §10.1.3; draw
// the strip if the owner's phone check asks for the trace.
export type Intro = "full" | "short";
export const NARROW = "(max-width: 22.4375em)"; // 320 px or 200 % text: the peripheral effects go first (§10.1.2)

const I = "cubic-bezier(.42,0,1,1)";
const O = "cubic-bezier(.22,1,.36,1)";
const S = "cubic-bezier(.45,0,.55,1)";
type Key = [ms: number, x: number, y: number, scale: number, roll: number, easing: string];
// Start height H, start scale K and Cosmic's start offset X per composition: phone, tablet, laptop.
const SIZES = [
  [300, 1.24, 120],
  [360, 1.18, 170],
  [280, 1.16, 150],
];
const DESCENT: Record<ArtTheme, (H: number, K: number, X: number) => Key[]> = {
  // A feather-light drift: sways down, one -4 px lift after contact.
  A: (H, K) => [[0, -18, -H, K, -2, S], [240, 18, -0.86 * H, 1 + 0.85 * (K - 1), 1.5, I], [470, -10, -0.35 * H, 1.06, -0.8, I], [620, 0, 0, 1, 0, O], [740, 0, -4, 1, 0, I], [900, 0, 0, 1, 0, "linear"]],
  // B comet: comes in from the side spinning, the spin resolved before impact.
  B: (H, K, X) => [[0, X, -H, K, -12, I], [180, 0.6 * X, -0.72 * H, 1.12, -7, I], [340, 0.14 * X, -0.18 * H, 1.035, -2, I], [440, 0, 0, 1, 0, O], [570, 0, -3, 1, 0, I], [760, 0, 0, 1, 0, "linear"]],
  // C toy drop: straight down, two quiet rebounds and a wobble after the one slam.
  C: (H, K) => [[0, 0, -H, K, 0, I], [220, 0, -0.55 * H, 1.08, 0, I], [360, 0, 0, 1, 0, O], [430, 0, -6, 1, 0, I], [500, 0, 0, 1, 0, O], [560, 0, -3, 1, 0, I], [620, 0, 0, 1, 0, S], [680, 0, 0, 1, 0.4, S], [760, 0, 0, 1, -0.25, S], [900, 0, 0, 1, 0, "linear"]],
  // D printing plate: one continuous settle, held at rest.
  D: (H, K) => [[0, 0, -H, K, 0, O], [640, 0, 0, 1, 0, "linear"], [720, 0, 0, 1, 0, "linear"]],
};
const CONTACT: Record<ArtTheme, number> = { A: 620, B: 440, C: 360, D: 640 };
const SQUASH: Record<ArtTheme, string> = { A: "scale(1.018, 0.978)", B: "scale(1.02, 0.975)", C: "scale(1.045, 0.945)", D: "scale(1.006, 0.994)" };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pose = (x: number, y: number, s: number, r: number) => `translate(${r3(x)}px, ${r3(y)}px) scale(${r3(s)}) rotate(${r3(r)}deg)`;

// The theme's impact (§10.1.3 "Theme impacts"), at most A 8 / B 12 / C 10 / D 3 elements, rendered by the map and moved
// here. "burst" particles follow the shared deterministic path from `at` ms; the others are the theme's own.
type Part = { move: "burst" | "tail" | "ring" | "ink" | "trace" | "dot"; at: number; style: CSSProperties; turn?: boolean };
const dot = (size: number, background: string): CSSProperties => ({ width: size, height: size, borderRadius: "50%", background });
const many = (n: number, part: Part) => Array.from({ length: n }, () => part);
export const IMPACT: Record<ArtTheme, Part[]> = {
  A: [
    ...many(2, { move: "burst", at: 620, style: { width: 48, height: 22, borderRadius: "50%", background: "#fff6f0" } }), // cloud lobes
    ...many(6, { move: "burst", at: 620, style: dot(6, "#ffaccb") }), // heart wisps
  ],
  B: [
    { move: "tail", at: 0, style: { width: 130, height: 3, background: "linear-gradient(90deg, transparent, #ffe6a8)" } },
    { move: "ring", at: 440, style: { width: 120, height: 40, borderRadius: "50%", border: "1.5px dashed #ffe6a8" } },
    ...many(10, { move: "burst", at: 440, style: dot(4, "#ffe6a8") }), // star dust
  ],
  C: [
    ...many(4, { move: "burst", at: 360, style: { width: 18, height: 12, borderRadius: "50%", background: "#f3d3a4" } }), // felt puffs
    ...many(6, { move: "burst", at: 360, style: { width: 6, height: 6, background: "#ef7a6a" }, turn: true }), // paper flecks
  ],
  D: [
    { move: "ink", at: 640, style: { width: 160, height: 48, borderRadius: "50%", background: "radial-gradient(closest-side, #22201e, transparent)" } },
    // Over the slab's outline: the drawing's frame (480 × 560 in the box's centre), not the footprint.
    { move: "trace", at: 720, style: { top: "50%", height: "94%", aspectRatio: "480 / 560", boxSizing: "border-box", borderRadius: 4, border: "1px solid var(--line-gold, #927132)" } },
    { move: "dot", at: 970, style: dot(5, "#b3402a") }, // the seal's red dot
  ],
};

function burst(el: Element, i: number, at: number, turn?: boolean) {
  const [angle, distance] = [i * 2.399963, 24 + (i % 5) * 12];
  const x = r3(Math.cos(angle) * distance);
  const frames: Keyframe[] = [
    { offset: 0, transform: "translate(0px, 0px) scale(0.6)", opacity: 0, easing: O },
    { offset: 0.08, transform: "translate(0px, 0px) scale(1)", opacity: 0.65, easing: O },
    { offset: 0.6, transform: `translate(${x}px, ${-8 - (i % 4) * 6}px) scale(1.3)${turn ? " rotate(35deg)" : ""}`, opacity: 0.65, easing: O },
    { offset: 1, transform: `translate(${x}px, -28px) scale(1.5)${turn ? " rotate(35deg)" : ""}`, opacity: 0 },
  ];
  return el.animate(frames, { duration: 520, delay: at });
}
function move(el: Element, part: Part, i: number) {
  switch (part.move) {
    case "burst":
      return burst(el, i, part.at, part.turn);
    case "tail":
      return el.animate(
        [
          { transform: "translate(120px, -180px) rotate(-42deg) scaleX(0.3)", opacity: 0 },
          { offset: 0.4, transform: "translate(50px, -85px) rotate(-42deg) scaleX(1)", opacity: 0.24 },
          { transform: "translate(0px, 0px) rotate(-42deg) scaleX(0.15)", opacity: 0 },
        ],
        { duration: 440, easing: I },
      );
    case "ring":
      return el.animate([{ transform: "scale(0.45)", opacity: 0 }, { offset: 0.15, transform: "scale(0.7)", opacity: 0.6 }, { transform: "scale(1.28)", opacity: 0 }], { duration: 520, delay: part.at, easing: O });
    case "ink":
      return el.animate([{ transform: "scale(0.5)", opacity: 0 }, { offset: 0.25, transform: "scale(0.9)", opacity: 0.16 }, { transform: "scale(1.05)", opacity: 0 }], { duration: 500, delay: part.at, easing: O });
    case "trace":
      return el.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], { duration: 240, delay: part.at, easing: S });
    case "dot":
      return el.animate([{ transform: "translateY(0px)", opacity: 0 }, { offset: 0.45, transform: "translateY(-6px)", opacity: 1 }, { transform: "translateY(0px)", opacity: 0 }], { duration: 200, delay: part.at, easing: S });
  }
}

// Runs the entrance on the map box (its still, art, shadow, pins and rendered impact) and returns every animation, so a
// tap, a key, focus or a hidden tab can finish them all at once. `first`: the ids of the pins that unfold, in list order.
export function land(box: HTMLElement, k: ArtTheme, kind: Intro, first: string[]): Animation[] {
  const still = box.querySelector("svg");
  const shadow = box.querySelector("[data-shadow]");
  const runs: Animation[] = [];
  if (kind === "short") {
    // Always, on a return: the 480 ms settle, with one fading contact shadow (§10.1.4).
    if (still) runs.push(still.animate([{ transform: "translate(0px, -8px) scale(1.015)", easing: O }, { transform: "none" }], { duration: 480 }));
    if (shadow) runs.push(shadow.animate([{ transform: "scale(1)", opacity: 0.18, easing: O }, { transform: "scale(1)", opacity: 0 }], { duration: 480 }));
    return runs;
  }
  const [H, K, X] = SIZES[innerWidth < 768 ? 0 : innerWidth < 1200 ? 1 : 2];
  const keys = DESCENT[k](H, K, X);
  const end = keys.at(-1)![0];
  const contact = CONTACT[k];
  if (still) runs.push(still.animate(keys.map(([ms, x, y, s, r, easing]) => ({ offset: ms / end, easing, transform: pose(x, y, s, r) })), { duration: end }));
  // One compression of the slab art at contact; C arrives stretched (§10.1.3).
  const art = box.querySelector("[data-art]");
  const total = contact + 100;
  if (art)
    runs.push(
      art.animate(
        [
          { offset: 0, transform: "scale(1)", easing: k === "C" ? I : "linear" },
          { offset: contact / total, transform: k === "C" ? "scale(0.98, 1.04)" : "scale(1)", easing: S },
          { offset: (contact + 50) / total, transform: SQUASH[k], easing: S },
          { offset: 1, transform: "scale(1)" },
        ],
        { duration: total },
      ),
    );
  if (shadow)
    runs.push(
      shadow.animate(
        [
          { offset: 0, transform: "scale(0.45)", opacity: 0.06, easing: O },
          { offset: contact / 1200, transform: "scale(1.04)", opacity: 0.24, easing: O },
          { offset: 1, transform: "scale(1)", opacity: 0.18 },
        ],
        { duration: 1200 },
      ),
    );
  // The first four pins' ornaments unfold after contact; their anchors and the place list never move.
  first.forEach((id, i) => {
    const ornament = box.querySelector(`[data-pin="${CSS.escape(id)}"] [data-ornament]`);
    if (ornament)
      runs.push(
        ornament.animate([{ transform: "translateY(12px) rotateX(-24deg) scale(0.96)", opacity: 0 }, { transform: "none", opacity: 1 }], {
          duration: 280,
          delay: contact + 100 + i * 60,
          easing: O,
          fill: "backwards",
        }),
      );
  });
  let n = 0; // the burst particles' shared index
  box.querySelectorAll("[data-impact] > *").forEach((el, i) => {
    const part = IMPACT[k][i];
    if (part) runs.push(move(el, part, part.move === "burst" ? n++ : 0));
  });
  return runs;
}
