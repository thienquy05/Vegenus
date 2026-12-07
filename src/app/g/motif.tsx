"use client";
import { Component, createContext, type ReactNode, useContext } from "react";
import a from "../../../themes/a_dreamy/scene.json";
import b from "../../../themes/b_cosmic/scene.json";
import c from "../../../themes/c_cozy/scene.json";
import d from "../../../themes/d_elegant/scene.json";
import s from "./guest.module.css";
import { MOTIF_ART } from "./theme-art";
import type { Mode } from "./mode";

// The theme motif's box (T4.7, matching the approved Home boards): the board's own picture of the theme motif with its
// glow and contact shadow. In Page mode it floats and sways in CSS 3D, the boards' own motion (guest.module.css); Static
// and Reduce motion show it still. It replaces T4.3's procedural WebGL motif, which could not look like the boards
// (decision recorded with unit T4.7). The box is decor: hidden from assistive technology, never a tap target.
export const SCENES = { a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d } as Record<string, typeof a>;
export const Scene = createContext<{ theme: string; mode: Mode }>({ theme: "a_dreamy", mode: "static" });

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

export function MotifBox() {
  const { theme } = useContext(Scene);
  const scene = SCENES[theme] ?? a;
  return (
    <div className={s.motif} data-kind="hero" data-motif={scene.motif} data-theme={theme} aria-hidden="true">
      <i className={s.heroGlow} />
      <i className={s.heroShadow} />
      <span className={s.heroFloat}>
        <span className={s.heroSway}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a static decor picture, sized per breakpoint in CSS */}
          <img src={MOTIF_ART[theme] ?? MOTIF_ART.a_dreamy} alt="" width="360" height="360" />
        </span>
      </span>
    </div>
  );
}
