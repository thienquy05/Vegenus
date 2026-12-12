import type * as THREE from "three";
import type { Brush } from "./kit";

export type Point = [number, number, number];
export type SectionId = "home" | "memories" | "together" | "guestbook" | "zodiac"; // guestbook is the Wishes section
export type ColorOf = (token: string) => THREE.Color;
// In rail order: yaw, distance, target height, pitch, lateral aim, horizontal half-angle tangent.
export type Pose = [number, number, number, number, number, number];
export type Framing = { phone: Pose[]; laptop: Pose[] };
export type Size = "phone" | "tablet" | "laptop";

export type WorldDef = {
  stops: Point[]; // the theme's 5 slots; station i takes slot i
  framing: Framing;
  horizon: string; // fog token name (without --)
  fogDensity?: number;
  orbitRail?: (n: number) => THREE.Curve<THREE.Vector3>; // B only: the ellipse from slot 0 to slot n - 1
  star?: THREE.Vector3; // B only
  build(ctx: {
    scene: THREE.Object3D; // the world's root group
    stations: { id: SectionId; group: THREE.Group }[]; // enabled sections in rail order
    rail: THREE.Curve<THREE.Vector3>;
    color: ColorOf;
    night: ColorOf;
    brush: Brush;
    preset: { particles: { count: number }; idle: { speed: number }; ambient: number };
  }): (t: number) => void;
};
