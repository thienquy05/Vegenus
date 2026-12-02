"use client";
import dynamic from "next/dynamic";
import { Component, createContext, type CSSProperties, type ReactNode, useContext, useRef } from "react";
import a from "../../../themes/a_dreamy/scene.json";
import b from "../../../themes/b_cosmic/scene.json";
import c from "../../../themes/c_cozy/scene.json";
import d from "../../../themes/d_elegant/scene.json";
import s from "./guest.module.css";
import type { Mode } from "./mode";

// The theme motif's box (3D approach §4.2, §4.4, T4.3): the G1 hero, or the G2/G5 header band. The box always holds the
// 2D art drawn from the theme's tokens, the Static version and the reduced-motion still (theme system §7). In Page mode
// a drei View in the same box draws the 3D motif into the shared canvas; the 2D art hides only while that scene is live
// (CSS: `html[data-mode=page][data-scene=live]` and `data-drawn` on the box, set after the motif's first drawn frame), so
// loading, a theme switch, a lost context and a failed chunk
// all show the 2D art. The box is decor: hidden from assistive technology and never a tap target.
export const SCENES = { a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d } as Record<string, typeof a>;
export const Scene = createContext<{ theme: string; mode: Mode }>({ theme: "a_dreamy", mode: "static" });
const Live = dynamic(() => import("./three/motifs"), { ssr: false });

// A chunk that cannot load leaves the 2D art (E17).
export class NoLive extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function MotifBox({ kind }: { kind: "hero" | "band" }) {
  const { theme, mode } = useContext(Scene);
  const scene = SCENES[theme] ?? a;
  const box = useRef<HTMLDivElement>(null);
  return (
    // data-theme on the box, not only on <html> (set in an effect, after the scene's layout effect reads the tokens), so
    // a theme switch recolours the scene in the same commit; only the box re-declares the tokens.
    <div ref={box} className={s.motif} data-kind={kind} data-motif={scene.motif} data-theme={theme} aria-hidden="true">
      <Still motif={scene.motif} kind={kind} palette={scene.palette} />
      {mode === "page" && (
        <NoLive key={theme}>
          <Live theme={theme} kind={kind} box={box} />
        </NoLive>
      )}
    </div>
  );
}

// The 2D art, one per theme motif and box kind, in the theme's palette tokens (scene.json), never colour values.
function Still({ motif, kind, palette }: { motif: string; kind: "hero" | "band"; palette: string[] }) {
  const [p0, p1, p2] = palette.map((token) => `var(${token})`);
  const fill = (color: string, opacity = 1): CSSProperties => ({ fill: color, fillOpacity: opacity });
  const line = (color: string, width = 1.5, dash?: string): CSSProperties => ({ fill: "none", stroke: color, strokeWidth: width, strokeDasharray: dash });
  const heart = "M0 18 C-14 6 -24 -2 -24 -12 C-24 -20 -18 -26 -11 -26 C-6 -26 -2 -23 0 -19 C2 -23 6 -26 11 -26 C18 -26 24 -20 24 -12 C24 -2 14 6 0 18 Z";
  const cube = (x: number, y: number, size: number, top: string, left: string, right: string) => (
    <g transform={`translate(${x} ${y})`}>
      <path d={`M0 ${-size} L${size} ${-size / 2} L0 0 L${-size} ${-size / 2} Z`} style={fill(top)} />
      <path d={`M${-size} ${-size / 2} L0 0 L0 ${size} L${-size} ${size / 2} Z`} style={fill(left)} />
      <path d={`M${size} ${-size / 2} L0 0 L0 ${size} L${size} ${size / 2} Z`} style={fill(right, 0.8)} />
    </g>
  );
  const art =
    kind === "hero"
      ? {
          glass_heart: (
            <>
              <circle cx="100" cy="100" r="80" style={fill(p0, 0.12)} />
              {[[40, 50, 7], [160, 60, 5], [150, 150, 9], [45, 140, 5], [100, 30, 4]].map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} style={fill(p1, 0.45)} />)}
              <path d={heart} transform="translate(100 104) scale(2.6)" style={{ ...fill(p0, 0.85), stroke: p2, strokeWidth: 0.6 }} />
              <ellipse cx="82" cy="78" rx="12" ry="7" transform="rotate(-30 82 78)" style={fill(p2, 0.9)} />
            </>
          ),
          twin_planets: (
            <>
              {[[30, 40], [170, 30], [60, 170], [180, 150], [110, 20], [20, 120]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="1.5" style={fill(p2)} />)}
              <ellipse cx="100" cy="104" rx="78" ry="30" transform="rotate(-12 100 104)" style={line(p1, 1.5, "5 5")} />
              <circle cx="40" cy="116" r="24" style={fill(p0)} />
              <circle cx="160" cy="90" r="15" style={fill(p2)} />
            </>
          ),
          toy_blocks: (
            <>
              {[[30, 40, 8, p1], [170, 50, 6, p2], [40, 170, 6, p2], [172, 160, 9, p1]].map(([x, y, r, color]) => <circle key={String(x)} cx={x} cy={y} r={r} style={fill(String(color), 0.7)} />)}
              {cube(70, 140, 28, p2, p0, p1)}
              {cube(130, 140, 28, p1, p2, p0)}
              {cube(100, 96, 28, p0, p1, p2)}
              <path d={heart} transform="translate(100 52) scale(0.9)" style={fill(p0)} />
            </>
          ),
          wire_sphere: (
            <>
              <circle cx="100" cy="100" r="70" style={line(p0, 1)} />
              {[24, 48].map((rx) => <ellipse key={rx} cx="100" cy="100" rx={rx} ry="70" style={line(p0, 0.8)} />)}
              {[24, 48].map((ry) => <ellipse key={ry} cx="100" cy="100" rx="70" ry={ry} style={line(p0, 0.8)} />)}
              <circle cx="128" cy="76" r="5" style={fill(p1)} />
            </>
          ),
        }[motif]
      : {
          glass_heart: (
            <>
              <circle cx="150" cy="84" r="34" style={fill(p0, 0.2)} />
              <circle cx="150" cy="84" r="20" style={fill(p0, 0.8)} />
              <circle cx="250" cy="70" r="24" style={fill(p1, 0.2)} />
              <circle cx="250" cy="70" r="13" style={fill(p1, 0.7)} />
            </>
          ),
          twin_planets: (
            <>
              <path d="M20 140 Q200 10 380 140" style={line(p1, 1.5, "5 5")} />
              <circle cx="250" cy="66" r="16" style={fill(p0)} />
              {[[60, 40], [330, 30], [140, 120], [300, 120]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="1.5" style={fill(p2)} />)}
            </>
          ),
          toy_blocks: <>{[110, 170, 230, 290].map((x, n) => <g key={x}>{cube(x, 92, 22, [p0, p1, p2][n % 3], [p1, p2, p0][n % 3], [p2, p0, p1][n % 3])}</g>)}</>,
          wire_sphere: (
            <>
              <ellipse cx="200" cy="80" rx="120" ry="34" style={line(p0, 1)} />
              <ellipse cx="200" cy="80" rx="90" ry="22" style={line(p0, 0.6)} />
              <circle cx="300" cy="62" r="5" style={fill(p1)} />
            </>
          ),
        }[motif];
  return (
    <svg className={s.still} viewBox={kind === "hero" ? "0 0 200 200" : "0 0 400 160"} preserveAspectRatio="xMidYMid meet" focusable="false">
      {art}
    </svg>
  );
}
