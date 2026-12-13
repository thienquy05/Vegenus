import * as THREE from "three";

// T5.4: the phone readout for design 5 test 11 on the test phones. Only a preview build (next.config.ts sets
// VEGENUS_PREVIEW from Vercel's VERCEL_ENV) shows it, and only with `?stats` in the address.
export const statsWanted = (preview: string | undefined, search: string) => preview === "1" && new URLSearchParams(search).has("stats");

// Test 11's texture memory: width × height × bytes per texel, × 4/3 with mipmaps, over the loaded textures (each once),
// since renderer.info counts textures but not bytes. A kept set holds every texture seen until it is disposed (a render
// taken off its material can stay loaded, worlds/kit.ts); ShaderMaterial uniforms are not walked (none takes a texture).
const TEXEL: Partial<Record<THREE.TextureDataType, number>> = { [THREE.HalfFloatType]: 8, [THREE.FloatType]: 16 };
export function textureBytes(scene: THREE.Scene, kept = new Set<THREE.Texture>()) {
  const add = (t: unknown) => {
    if (!(t instanceof THREE.Texture) || kept.has(t)) return;
    kept.add(t);
    t.addEventListener("dispose", () => kept.delete(t));
  };
  add(scene.environment);
  add(scene.background);
  scene.traverse((o) => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat()) Object.values(m).forEach(add);
  });
  let bytes = 0;
  for (const t of kept) {
    // A cube texture's image is its six faces (the PMREM environment is one).
    const faces = [t.image ?? []].flat() as { width?: number; height?: number }[];
    for (const f of faces) bytes += (f?.width ?? 0) * (f?.height ?? 0) * (TEXEL[t.type] ?? 4) * (t.generateMipmaps ? 4 / 3 : 1);
  }
  return bytes;
}

// Frame rate over drawing time only: the loop draws on demand, so a frame after a pause carries the pause in its delta;
// such a frame (over IDLE_GAP) starts a run and counts neither as a frame time nor as a gap.
// shortcut: a real hitch over 250 ms reads as a pause; take a DevTools performance trace when one is suspected.
const IDLE_GAP = 0.25;
export function meter() {
  let frames = 0, busy = 0, worst = 0;
  return {
    frame(delta: number) {
      if (delta > IDLE_GAP) return;
      frames++;
      busy += delta;
      worst = Math.max(worst, delta);
    },
    read() {
      const out = { fps: busy ? Math.round(frames / busy) : 0, worst: Math.round(worst * 1000) };
      frames = busy = worst = 0;
      return out;
    },
  };
}
