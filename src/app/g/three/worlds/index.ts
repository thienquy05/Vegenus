import { world as a } from "./a";
import { world as b } from "./b";
import { world as c } from "./c";
import { world as d } from "./d";
import { railOf } from "./compose";
import type { WorldDef } from "./types";

export * from "./types";
export { railOf, posesOf, compose, projectBounds, boundsOf } from "./compose";
export { dispose, palette, brushes, zodiac, landmarks } from "./kit";

// The rail through the first n slots. One station still gets a curve (on to the theme's next slot): C's road and D's
// runner are laid along it.
export const railFor = (def: WorldDef, n: number) => def.orbitRail?.(n) ?? railOf(def.stops.slice(0, Math.max(2, n)));

export const WORLDS: Record<"a_dreamy" | "b_cosmic" | "c_cozy" | "d_elegant", WorldDef> = {
  a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d,
};
