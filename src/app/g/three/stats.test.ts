import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { meter, statsWanted, textureBytes } from "./stats";

// T5.4: the phone readout for design 5 test 11 on the test phones; only a preview build shows it, and only when asked.
describe("statsWanted", () => {
  test.each([
    ["1", "?stats", true],
    ["1", "?x=1&stats", true],
    ["1", "", false],
    ["1", "?statsx", false],
    ["", "?stats", false],
    [undefined, "?stats", false],
  ])("preview %j with %j: %s", (preview, search, want) => expect(statsWanted(preview, search)).toBe(want));
});

describe("textureBytes (test 11: width × height × bytes per texel, × 4/3 with mipmaps, each loaded texture once)", () => {
  const texture = (width: number, height: number, mipmaps: boolean) =>
    Object.assign(new THREE.Texture({ width, height } as unknown as HTMLImageElement), { generateMipmaps: mipmaps });

  test("counts the scene's environment and every material texture once, shared ones too", () => {
    const scene = new THREE.Scene();
    const shared = texture(256, 256, true);
    scene.environment = texture(64, 32, false);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: shared })));
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), [new THREE.MeshStandardMaterial({ map: shared, emissiveMap: texture(128, 64, false) })]));
    expect(textureBytes(scene)).toBe(256 * 256 * 4 * (4 / 3) + 64 * 32 * 4 + 128 * 64 * 4);
  });

  test("an empty scene and a texture without an image count nothing", () => {
    const scene = new THREE.Scene();
    expect(textureBytes(scene)).toBe(0);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: new THREE.Texture() })));
    expect(textureBytes(scene)).toBe(0);
  });

  test("half-float and float textures count 8 and 16 bytes per texel (the PMREM environment is half-float)", () => {
    const scene = new THREE.Scene();
    scene.environment = Object.assign(texture(16, 16, false), { type: THREE.HalfFloatType });
    scene.background = Object.assign(texture(8, 8, false), { type: THREE.FloatType });
    expect(textureBytes(scene)).toBe(16 * 16 * 8 + 8 * 8 * 16);
  });

  test("a cube texture counts its six faces (the PMREM environment is one)", () => {
    const scene = new THREE.Scene();
    const face = { width: 16, height: 16 };
    scene.environment = Object.assign(new THREE.CubeTexture([face, face, face, face, face, face] as unknown as HTMLImageElement[]), { type: THREE.HalfFloatType, generateMipmaps: false });
    expect(textureBytes(scene)).toBe(6 * 16 * 16 * 8);
  });

  test("with a kept set, a texture taken off its material still counts until it is disposed", () => {
    const scene = new THREE.Scene();
    const first = texture(32, 32, false);
    const material = new THREE.MeshBasicMaterial({ map: first });
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), material));
    const kept = new Set<THREE.Texture>();
    expect(textureBytes(scene, kept)).toBe(32 * 32 * 4);
    material.map = texture(16, 16, false); // Zodiac: B's render replaces A's, which stays loaded
    expect(textureBytes(scene, kept)).toBe(32 * 32 * 4 + 16 * 16 * 4);
    first.dispose();
    expect(textureBytes(scene, kept)).toBe(16 * 16 * 4);
  });
});

describe("meter (the loop draws on demand, so only drawing time counts)", () => {
  test("a run of 60 Hz frames reads 60 fps and a 17 ms worst gap, however short the run", () => {
    const m = meter();
    for (let i = 0; i < 30; i++) m.frame(1 / 60);
    expect(m.read()).toEqual({ fps: 60, worst: 17 });
  });

  test("the pause before a run starts is neither a frame time nor a gap; a slow frame in a run is", () => {
    const m = meter();
    m.frame(0.3); // the guest tapped 300 ms after the last flight ended
    for (let i = 0; i < 20; i++) m.frame(1 / 60);
    m.frame(0.05);
    expect(m.read()).toEqual({ fps: Math.round(21 / (20 / 60 + 0.05)), worst: 50 });
  });

  test("each read starts a new window; an idle window reads 0 fps", () => {
    const m = meter();
    m.frame(1 / 30);
    m.read();
    expect(m.read()).toEqual({ fps: 0, worst: 0 });
  });
});
