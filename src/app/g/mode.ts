// The guest's presentation mode (3D approach §3.2, FR13): first match wins. Rules 1-2 are hard (`locked`: G8 shows
// World and Page disabled with the reason); 4-6 are hints a G8 pick beats. `world` is World's release state (T5.2):
// "offered" lists it in G8 (Phase 5), "kept" also makes it rule 7's default (the owner's go/no-go, T5.4); unset, a stored
// World pick counts as Page. `capped`: 3D failed on this device after the last G8 pick (§3.3), so rules 3-7 give at most
// that remembered lower mode; a newer pick clears it (in storage).
export type Mode = "world" | "page" | "static";
export const WORLD: "offered" | "kept" = "offered"; // until the go/no-go (T5.4)

// Guest motion §6 (T4.6): a theme's motion token, as written or in ms.
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const msOf = (name: string) => {
  const value = token(name);
  return parseFloat(value) * (value.endsWith("ms") ? 1 : value.endsWith("s") ? 1000 : 1) || 0;
};
export type Signals = {
  webgl: boolean;
  reduce: boolean;
  pick?: Mode;
  saveData?: boolean;
  deviceMemory?: number;
  inApp?: boolean;
  capped?: Exclude<Mode, "world">;
  world?: "offered" | "kept";
};
const RANK: Record<Mode, number> = { static: 0, page: 1, world: 2 };

export function chooseMode({ webgl, reduce, pick, saveData, deviceMemory, inApp, capped, world }: Signals): { mode: Mode; locked?: "no3d" | "reduce" } {
  if (!webgl) return { mode: "static", locked: "no3d" };
  if (reduce) return { mode: "static", locked: "reduce" };
  const memory = deviceMemory ?? 4; // unknown (Safari, Firefox) is no hint
  const mode: Mode = pick
    ? pick === "world" && !world ? "page" : pick
    : saveData || memory < 2 ? "static"
    : memory < 4 || inApp || world !== "kept" ? "page"
    : "world";
  return { mode: capped && RANK[capped] < RANK[mode] ? capped : mode };
}

// Rule 1's probe: a WebGL 2 context that is not a slow software fallback, released at once.
export function hasWebgl2() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}
