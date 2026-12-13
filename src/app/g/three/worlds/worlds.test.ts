import { courier } from "./courier";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { boundsOf, brushes, compose, dispose, posesOf, projectBounds, railFor, WORLDS, zodiac, type SectionId, type Size } from ".";
import { group } from "./kit";

// T5.3 step 1: the theme worlds ported from the approved round-4 boards (`.design/world/`, design 5 §4.3.1). The board's
// geometry check (`check-world.cjs`) on the build's modules: at every station, size and along the whole rail, no landmark
// crosses the near plane or covers more than a third of the view, the current station is the hero (phone 60-75 %,
// tablet 50-60 %, laptop 40-50 % of the width), the next one is in frame, and Memories grows ahead during the flight.
// Test 7 (scene tokens): the worlds name only tokens every theme defines and hold no colour value.
const SIZES: Record<Size, { width: number; height: number }> = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, laptop: { width: 1440, height: 900 } };
const HERO: Record<Size, [number, number]> = { phone: [0.6, 0.75], tablet: [0.5, 0.6], laptop: [0.4, 0.5] };
const ALL: SectionId[] = ["home", "memories", "together", "guestbook", "zodiac"];
const THEMES = Object.keys(WORLDS) as (keyof typeof WORLDS)[];
const DIR = join("src", "app", "g", "three", "worlds");
const tokens = (id: string) => readFileSync(join("themes", id, "tokens.css"), "utf8");

// Geometry never reads pixels: the canvas calls of the placeholder textures are stubbed, and every token is checked to
// exist as a solid colour (a slot gradient carries one) and drawn as one grey.
beforeAll(() => {
  const gradient = { addColorStop() {} };
  const context = {
    createRadialGradient: () => gradient, createLinearGradient: () => gradient, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, closePath() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
  };
  (globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => context }) };
});
afterAll(() => delete (globalThis as { document?: unknown }).document);
const colorOf = (css: string) => (name: string) => {
  const value = [...css.matchAll(new RegExp(`--${name}:\\s*([^;]+)`, "g"))].at(-1)?.[1];
  expect(value && (!value.includes("gradient(") || (/^slot-\d$/.test(name) && /#[0-9a-f]{6}/i.test(value))), `a solid colour token --${name}`).toBeTruthy();
  return new THREE.Color(0xb9b9b9);
};

function build(theme: (typeof THEMES)[number], ids: SectionId[]) {
  const def = WORLDS[theme];
  const preset = JSON.parse(readFileSync(join("themes", theme, "scene.json"), "utf8"));
  const scene = new THREE.Scene();
  const n = ids.length;
  const rail = railFor(def, n);
  const stations = ids.map((id, i) => ({ id, group: group(scene, ...def.stops[i]) }));
  const color = colorOf(tokens(theme));
  const night = colorOf(tokens("b_cosmic"));
  const brush = brushes(color, []);
  const animate = def.build({ scene, stations, rail, color, night, brush, preset });
  animate(0);
  const last = stations.at(-1)!;
  if (last.id === "zodiac") zodiac(group(last.group), night, brush, null, theme, color)(0, new THREE.PerspectiveCamera(), 0);
  return { def, rail, animate, bounds: stations.map((s) => boundsOf(s.group)), stations, n };
}

test("Cozy's front heart sits clear of the face of the Home block", () => {
  const { stations } = build("c_cozy", ["home"]);
  const home = stations[0].group.getObjectByName("landmark")!;
  const block = home.getObjectByName("heart-block") as THREE.Mesh;
  const heart = block.getObjectByName("heart-badge") as THREE.Mesh;
  block.geometry.computeBoundingBox();
  heart.geometry.computeBoundingBox();
  const gap = heart.position.z + heart.scale.z * heart.geometry.boundingBox!.min.z - block.geometry.boundingBox!.max.z;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(0.02);
});

test.each(THEMES)("%s has a permanent sculpted Memories landmark", (theme) => {
  const { stations } = build(theme, ["home", "memories"]);
  const landmark = stations[1].group.getObjectByName("landmark")!;
  const covers = landmark.getObjectsByProperty("name", "album-relief") as THREE.Mesh[];
  expect(covers).toHaveLength(3);
  expect(covers.every((cover) => cover.geometry.type === "ExtrudeGeometry")).toBe(true);
  // Step 4 (owner, 2026-12-12: photos on the frames): one photo per cover, hidden until the memories' thumbs arrive,
  // newest on the large middle cover; a cover without one keeps its relief.
  const photos = landmark.getObjectsByProperty("name", "photo") as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
  expect(photos).toHaveLength(3);
  expect(photos.every((p) => !p.visible)).toBe(true);
  const image = { naturalWidth: 48, naturalHeight: 64 } as HTMLImageElement;
  (landmark.userData.photos as (images: (HTMLImageElement | null)[]) => void)([image, null, image]);
  expect(photos.map((p) => p.visible)).toEqual([false, true, true]);
  expect(photos[1].material.map?.image).toBe(image);
  expect(photos[1].material.toneMapped).toBe(false); // as the rooms' photos
  // A shown photo takes the place of its cover's relief and inlay: nothing of the cover is drawn in front of it.
  landmark.updateMatrixWorld(true);
  for (const photo of photos.filter((p) => p.visible)) {
    const album = photo.parent!;
    const toAlbum = album.matrixWorld.clone().invert();
    const front: string[] = [];
    album.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (m === photo || !m.geometry) return;
      m.geometry.computeBoundingBox();
      const box = m.geometry.boundingBox!.clone().applyMatrix4(toAlbum.clone().multiply(m.matrixWorld));
      const centre = box.getCenter(new THREE.Vector3());
      if (box.max.z > photo.position.z && Math.abs(centre.x) < 0.47 && Math.abs(centre.y - photo.position.y) < 0.59) front.push(m.name || m.type);
    });
    expect(front).toEqual([]);
  }
});

describe.each(THEMES)("%s", (theme) => {
  test.each(Object.keys(SIZES) as Size[])("the board's composition at every station and along the rail, %s", (size) => {
    const { def, rail, bounds, n } = build(theme, ALL);
    const { width, height } = SIZES[size];
    const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 240);
    const poses = posesOf(def.framing, size).slice(0, n);
    const check = (time: number, arrived: boolean) => {
      compose(camera, rail, time, size, 0, width / height, poses);
      const projected = bounds.map((b) => projectBounds(b, camera, width, height));
      const where = `${size} rail ${time.toFixed(4)}`;
      expect(projected.some((b) => b.crossesNear), `${where}: a landmark crosses the near plane`).toBe(false);
      projected.forEach((b, i) => {
        if (!b.front || b.right < 0 || b.left > width || b.bottom < 0 || b.top > height) return;
        const w = Math.min(b.right, width) - Math.max(b.left, 0);
        const h = Math.min(b.bottom, height) - Math.max(b.top, 0);
        expect(w * h, `${where}: station ${i} covers more than a third`).toBeLessThanOrEqual((width * height) / 3);
      });
      if (!arrived) return;
      const k = Math.round(time * (n - 1));
      const [current, next] = [projected[k], projected[k + 1]];
      expect(current.front, `${where}: the current station is in front`).toBe(true);
      if (!current.front) return;
      const share = (current.right - current.left) / width;
      expect(share, `${where}: the hero's width`).toBeGreaterThanOrEqual(HERO[size][0]);
      expect(share, `${where}: the hero's width`).toBeLessThanOrEqual(HERO[size][1]);
      if (next?.front) expect(next.left >= 0 && next.right <= width && next.top >= 0 && next.bottom <= height, `${where}: the next station in frame`).toBe(true);
      else if (next) expect.fail(`${where}: the next station is behind the camera`);
    };
    for (let sample = 0; sample <= 320; sample++) check(sample / 320, sample % 80 === 0);
    const nextWidth = (time: number) => {
      compose(camera, rail, time, size, 0, width / height, poses);
      const b = projectBounds(bounds[1], camera, width, height);
      return b.front ? b.right - b.left : 0;
    };
    expect(nextWidth(0.125), "Memories grows ahead during the flight").toBeGreaterThan(nextWidth(0));
  });

  test("any subset builds: one to four stations, Home first, Zodiac last, on the first stops 26-32 units apart along the rail", () => {
    for (const ids of [["home"], ["home", "zodiac"], ["home", "together", "guestbook"], ["home", "memories", "together", "guestbook"]] as SectionId[][]) {
      const { def, rail, bounds, n } = build(theme, ids);
      expect(bounds).toHaveLength(n);
      for (let i = 1; i < n; i++) {
        const gap = new THREE.Vector3(...def.stops[i]).distanceTo(new THREE.Vector3(...def.stops[i - 1]));
        expect(gap, `stops ${i - 1}-${i}`).toBeGreaterThanOrEqual(26);
        expect(gap, `stops ${i - 1}-${i}`).toBeLessThanOrEqual(32);
        expect(rail.getPoint(i / (n - 1)).distanceTo(new THREE.Vector3(...def.stops[i])), `station ${i} on the rail`).toBeLessThan(1e-6);
      }
    }
  });
});

test("test 7: the world modules hold no colour value; colours come from tokens only", () => {
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const source = readFileSync(join(DIR, file), "utf8");
    expect(source, file).not.toMatch(/#[0-9a-f]{3,8}\b|\b(hsla?|oklch|oklab|lab|lch|hwb)\(|\brgba?\((?!\$\{)/i);
    expect(source, file).not.toMatch(/new THREE\.Color\(\s*(?:0x|(?!1, 1, 1\))[\d.]+\s*,)/);
  }
});

// T5.3 step 2 (design 5 §5.1, Q179, Q185): the wheel lights the signs it is given (the published partners'), one glow
// per partner on its sector, and joins two different signs with the constellation line. Nothing is lit before `system`.
test("the Zodiac wheel lights the given signs and draws the line only between two different signs", () => {
  const dome = new THREE.Group();
  const sky = zodiac(dome, colorOf(tokens("b_cosmic")), brushes(colorOf(tokens("b_cosmic")), []), null);
  const lit = () => {
    const found: number[] = [];
    dome.traverse((o) => o.name.startsWith("sign:") && o.visible && found.push(Number(o.name.slice(5))));
    return found;
  };
  const bond = () => dome.getObjectByName("bond")!.visible;
  expect((dome.getObjectByName("bond") as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>).material.depthTest).toBe(false);
  const frame = () => sky(0, new THREE.PerspectiveCamera(), Infinity);
  frame();
  expect([lit(), bond()]).toEqual([[], false]);
  for (const [slots, line] of [[[4, 9], true], [[2, 7], true], [[4], false], [[4, 4], false], [[], false]] as const) {
    sky.system("western", [...slots]);
    frame();
    expect([lit(), bond()], `signs ${slots}`).toEqual([[...slots], line]);
    dome.traverse((o) => expect(Number.isFinite(o.rotation.z), `${o.name || o.type} turns to a number`).toBe(true)); // no sign: no NaN turn
  }
});

test.each(THEMES)("%s courier crosses the view and lands at the latest station", (theme) => {
  const root = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(60, 390 / 844);
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const travel = courier(root, theme, colorOf(tokens(theme)));
  const craft = root.getObjectByName(`courier:${theme}`)!;
  const destination = new THREE.Vector3();
  travel(camera, destination, 0.5);
  expect(craft.visible).toBe(true);
  const mid = craft.position.clone().project(camera);
  expect(Math.max(Math.abs(mid.x), Math.abs(mid.y), Math.abs(mid.z))).toBeLessThan(1);
  destination.x = 2;
  travel(camera, destination, 1);
  expect(craft.position.distanceTo(destination)).toBeLessThan(1.5);
  travel(camera, destination);
  expect(craft.visible).toBe(false);
});

test.each(THEMES)("%s has a sculpted Zodiac centerpiece and foreground scenery", (theme) => {
  const { stations } = build(theme, ALL);
  const sculpture = stations.at(-1)!.group.getObjectByName(`celestial:${theme}`);
  expect(sculpture).toBeDefined();
  expect(new THREE.Box3().setFromObject(sculpture!).getSize(new THREE.Vector3()).y).toBeGreaterThan(1.1);
  expect(stations[0].group.parent!.getObjectByName("foreground")).toBeInstanceOf(THREE.InstancedMesh);
});

test.each(THEMES)("%s animates the Zodiac mechanism only when scene time advances", (theme) => {
  const root = new THREE.Group();
  const color = colorOf(tokens(theme));
  const tick = zodiac(root, colorOf(tokens("b_cosmic")), brushes(color, []), null, theme, color);
  const pose = (t: number) => {
    tick(t);
    root.updateMatrixWorld();
    return root.getObjectByName("movement")?.matrixWorld.toArray();
  };
  const start = pose(0);
  expect(pose(1)).not.toEqual(start);
  expect(pose(0)).toEqual(start);
});

// The orrery round, part 2 (owner, 2026-12-12): the medallions added around each station's icon were dropped ("adding
// something inside the current icon makes it ugly"); the icons stay as they are until they are redesigned.
test.each(THEMES)("%s: no station carries a medallion around its icon", (theme) => {
  const { stations } = build(theme, ["home", "memories", "together", "guestbook"]);
  for (const s of stations) expect(s.group.getObjectByName(`sculpture:${theme}`), s.id).toBeUndefined();
});

test("Elegant Zodiac has no circular dial, base or engraved lines", () => {
  const color = colorOf(tokens("d_elegant"));
  const root = new THREE.Group();
  const sky = zodiac(root, color, brushes(color, []), null, "d_elegant", color);
  sky.system("western", [4, 9]);
  sky(0);
  root.traverse((part) => {
    if (part instanceof THREE.Mesh) expect(part.geometry.type).not.toMatch(/Ring|Torus|Cylinder|Circle/);
    if (part instanceof THREE.Line) expect(part.visible).toBe(false);
  });
});

test.each(["memories", "together", "guestbook"] as const)("%s has four distinct silhouettes before content loads", (id) => {
  const profiles = THEMES.map((theme) => {
    const landmark = build(theme, ["home", id]).stations[1].group.getObjectByName("landmark")!;
    const shapes: string[] = [];
    landmark.traverse((part) => {
      if (part instanceof THREE.Mesh) shapes.push(part.geometry.type);
    });
    return shapes.join(",");
  });
  expect(new Set(profiles).size).toBe(4);
});

test("Elegant keeps its stars while sign art loads and after a failed load", () => {
  const color = colorOf(tokens("d_elegant"));
  const root = new THREE.Group();
  let fail = () => {};
  const loader = vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation((_url, _done, _progress, error) => {
    fail = () => error?.(new Error("unavailable"));
    return new THREE.Texture();
  });
  try {
    const sky = zodiac(root, color, brushes(color, []), { western: ["placeholder.webp"], vietnamese: [] }, "d_elegant", color);
    sky.system("western", [0]);
    sky.select(0);
    sky(0, undefined, Infinity);
    expect(root.getObjectByName("celestial:d_elegant")?.visible).toBe(true);
    fail();
    sky(1, undefined, Infinity);
    expect(sky.busy()).toBe(false);
    expect(root.getObjectByName("celestial:d_elegant")?.visible).toBe(true);
  } finally {
    loader.mockRestore();
  }
});

// Phase 5 security review: a render that never answers must not keep the scene drawing; its arrival asks for one frame.
test("sign art still loading leaves the sky at rest; its arrival asks for a frame", () => {
  const color = colorOf(tokens("d_elegant"));
  let arrive = () => {};
  const loader = vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation((_url, done) => {
    const texture = new THREE.Texture<HTMLImageElement>();
    arrive = () => done?.(texture);
    return texture;
  });
  try {
    const sky = zodiac(new THREE.Group(), color, brushes(color, []), { western: ["placeholder.webp"], vietnamese: [] }, "d_elegant", color);
    const frame = vi.fn();
    sky.onLoad(frame);
    sky.system("western", [0]);
    sky.select(0);
    sky(0, undefined, Infinity);
    expect(sky.busy()).toBe(false);
    arrive();
    expect(frame).toHaveBeenCalledOnce();
  } finally {
    loader.mockRestore();
  }
});

test("Elegant carries a sculpted heart through each guest landmark", () => {
  for (const station of build("d_elegant", ALL).stations.slice(1)) {
    const jewel = station.group.getObjectByName("heart-inlay") as THREE.Mesh;
    expect(jewel?.geometry.type, station.id).toBe("ExtrudeGeometry");
  }
});

test("the loose Elegant letter's seal clears the front envelope at rest", () => {
  const post = build("d_elegant", ["home", "guestbook"]).stations[1].group;
  const envelope = post.getObjectByName("envelope")!;
  const seal = envelope.getObjectByName("heart-inlay")!;
  const local = envelope.parent!.worldToLocal(seal.getWorldPosition(new THREE.Vector3()));
  expect(local.y).toBeGreaterThan(1.925 + 0.1);
});

test("shared GPU resources and instance buffers are released exactly once per world", () => {
  const root = new THREE.Group();
  const mask = new THREE.Texture();
  const material = new THREE.MeshBasicMaterial({ map: mask });
  const geometry = new THREE.BoxGeometry();
  const set = new THREE.InstancedMesh(geometry, material, 2);
  root.add(set, new THREE.Mesh(geometry, material), new THREE.Sprite(new THREE.SpriteMaterial({ map: mask })));
  const calls = [mask, material, geometry, set].map(resource => vi.spyOn(resource, "dispose"));
  dispose(root, [mask]);
  expect(calls.map(spy => spy.mock.calls.length)).toEqual([1, 1, 1, 1]);
});

test("settled pins do not re-upload matrices or bounds on each animation frame", () => {
  const { stations } = build("a_dreamy", ["home", "together"]);
  const pins = stations[1].group.getObjectByName("map-face")!.userData.pins([[0, 0]]);
  const head = pins.group.children.find((o: THREE.Object3D) => o instanceof THREE.InstancedMesh && o.geometry instanceof THREE.SphereGeometry);
  const before = head.instanceMatrix.version;
  pins.lift(null, 0.016);
  expect(head.instanceMatrix.version).toBe(before);
  pins.lift(0, Infinity);
  expect(head.instanceMatrix.version).toBeGreaterThan(before);
  const settled = head.instanceMatrix.version;
  pins.lift(0, 0.016);
  expect(head.instanceMatrix.version).toBe(settled);
});

test("sign locations remain inside the connector's culling bounds after changing systems", () => {
  const root = new THREE.Group();
  const color = colorOf(tokens("b_cosmic"));
  const sky = zodiac(root, color, brushes(color, []));
  sky.system("western", [0, 1]);
  const line = root.getObjectByName("bond") as THREE.Line;
  line.geometry.computeBoundingSphere();
  sky.system("vietnamese", [6, 7]);
  const point = new THREE.Vector3().fromBufferAttribute(line.geometry.attributes.position, 0);
  expect(line.geometry.boundingSphere!.distanceToPoint(point)).toBeLessThan(1e-5);
});

test("the moving foreground skips instance uploads when time is paused", () => {
  const { stations, animate } = build("a_dreamy", ALL);
  const sets: THREE.InstancedMesh[] = [];
  stations[0].group.parent!.traverse(o => { if (o instanceof THREE.InstancedMesh && o.name === "foreground-flecks") sets.push(o); });
  expect(sets.length).toBeGreaterThan(0);
  const versions = () => sets.map(o => o.instanceMatrix.version);
  const start = versions();
  animate(0);
  expect(versions()).toEqual(start);
  animate(1);
  expect(versions()).not.toEqual(start);
});

test("detached map pins release all three private materials", () => {
  const { stations } = build("a_dreamy", ["home", "together"]);
  const pins = stations[1].group.getObjectByName("map-face")!.userData.pins([[0, 0]]);
  const freed = vi.fn();
  for (const child of pins.group.children) {
    if (child instanceof THREE.InstancedMesh) child.material.addEventListener("dispose", freed);
  }
  pins.dispose();
  expect(freed).toHaveBeenCalledTimes(3);
});
