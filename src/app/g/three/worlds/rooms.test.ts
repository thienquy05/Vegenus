import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { brushes } from ".";
import { buildRoom, MAX_ITEMS, type RoomSpec } from "./rooms";

// T5.3 step 5 (Q185, design 5 §4.3.1): the walk-in rooms of the approved round-4 boards (`.design/world/interior.js`) on
// the page's data. Geometry only: the canvas calls are stubbed and every token is one grey (test 7 is in worlds.test.ts,
// which reads every module of this folder).
beforeAll(() => {
  const gradient = { addColorStop() {} };
  const context = {
    createRadialGradient: () => gradient, createLinearGradient: () => gradient, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, closePath() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    fillText() {}, measureText: (text: string) => ({ width: text.length * 10 }),
  };
  (globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => context }) };
});
afterAll(() => delete (globalThis as { document?: unknown }).document);

const grey = () => new THREE.Color(0xb9b9b9);
const make = (spec: RoomSpec) => {
  const shared: THREE.Texture[] = [];
  const brush = brushes(grey, shared);
  return { room: buildRoom(spec, { color: grey, night: grey, brush, fonts: { display: (px) => `${px}px serif`, body: (px) => `${px}px sans-serif` } }), shared };
};
const SIZES = { phone: [390, 844, 60], tablet: [820, 1180, 54], laptop: [1440, 900, 50] } as const;
const memories = (n: number): RoomSpec => ({ kind: "memories", items: Array.from({ length: n }, (_, k) => ({ title: `[MEMORY_${k + 1}]`, date: k % 2 ? null : "[DATE]" })) });
const wishes = (n: number): RoomSpec => ({ kind: "guestbook", items: Array.from({ length: n }, (_, k) => ({ name: `[GUEST_${k + 1}]`, body: `[WISH_${k + 1}] `.repeat(40) })) });
const home = (n: number): RoomSpec => ({ kind: "home", names: "[PARTNER_A] & [PARTNER_B]", note: "[NOTE]", count: n });
const together = (points: { x: number; y: number }[]): RoomSpec => ({ kind: "together", points });
const zodiac = (slots: number[]): RoomSpec => ({ kind: "zodiac", slots, art: slots.map(() => undefined) });

// One frame of the room as the engine draws it: the room's lens for the size, arrived (intro 1), settled at once.
function frame(room: ReturnType<typeof make>["room"], size: keyof typeof SIZES, yaw: number, picked: number | null) {
  const [width, height, fov] = SIZES[size];
  room.camera.fov = fov;
  room.camera.aspect = width / height;
  const moving = room.update(Infinity, 0, 1, width / height, yaw, picked);
  room.camera.updateProjectionMatrix();
  room.group.updateMatrixWorld(true);
  room.camera.updateMatrixWorld();
  const screen = room.items.map((item) => {
    const p = item.getWorldPosition(new THREE.Vector3());
    const distance = p.distanceTo(room.camera.position);
    p.project(room.camera);
    return { x: p.x, y: p.y, z: p.z, distance };
  });
  return { moving, screen };
}

test("each room holds one item per entry, at most 12; Home's photos, Together's pins and Zodiac's signs likewise", () => {
  for (const n of [0, 1, 5, 12, 20]) {
    expect(make(memories(n)).room.items, `memories ${n}`).toHaveLength(Math.min(n, MAX_ITEMS));
    expect(make(wishes(n)).room.items, `wishes ${n}`).toHaveLength(Math.min(n, MAX_ITEMS));
    expect(make(home(n)).room.items, `home ${n}`).toHaveLength(Math.min(n, MAX_ITEMS));
    expect(make(together(Array.from({ length: n }, (_, k) => ({ x: 500 + k * 400, y: 5000 })))).room.items, `together ${n}`).toHaveLength(Math.min(n, MAX_ITEMS));
  }
  expect(make(zodiac([4, 9])).room.items).toHaveLength(2);
  expect(make(zodiac([4])).room.items).toHaveLength(1);
  expect(make(zodiac([])).room.items).toHaveLength(0);
});

// Facing an item (a focused or picked target, design 5 §4.3.1) turns the room so that item is in front: in view, near the
// middle, and the front one: at every size.
describe.each(Object.keys(SIZES) as (keyof typeof SIZES)[])("%s", (size) => {
  // Home's ring is seen from outside (its front photo is the nearest); the gallery and the wheel from inside or across.
  test.each([["home", home(6), "near"], ["memories", memories(8), "middle"], ["memories, few", memories(3), "middle"], ["zodiac", zodiac([4, 9]), "middle"]] as const)("facing an item brings it to the front: %s", (_, spec, front) => {
    const { room } = make(spec);
    room.items.forEach((_, k) => {
      const yaw = room.face(k);
      expect(yaw, `item ${k} has a facing turn`).not.toBeNull();
      const { screen } = frame(room, size, yaw!, null);
      const me = screen[k];
      const inView = (s: (typeof screen)[number]) => s.z < 1 && Math.abs(s.x) < 1 && Math.abs(s.y) < 1;
      expect(me.z < 1 && Math.abs(me.y) < 0.9, `item ${k} in view`).toBe(true);
      expect(Math.abs(me.x), `item ${k} near the middle`).toBeLessThan(0.35);
      if (front === "near") expect(Math.min(...screen.map((s) => s.distance)), `item ${k} the nearest`).toBeCloseTo(me.distance, 5);
      else expect(Math.min(...screen.filter(inView).map((s) => Math.hypot(s.x, s.y))), `item ${k} nearest the middle`).toBeCloseTo(Math.hypot(me.x, me.y), 5);
    });
  });

  test("a picked wish comes to the reading spot: the nearest, in the middle; again puts it back", () => {
    const { room } = make(wishes(7));
    const rest = frame(room, size, room.rest, null).screen;
    for (const k of [0, 3, 6]) {
      const { screen } = frame(room, size, room.rest, k);
      expect(Math.min(...screen.map((s) => s.distance))).toBeCloseTo(screen[k].distance, 5);
      expect(Math.abs(screen[k].x)).toBeLessThan(0.1);
      expect(screen[k].z < 1 && Math.abs(screen[k].y) < 0.9).toBe(true);
    }
    expect(frame(room, size, room.rest, null).screen.map((s) => s.distance)).toEqual(rest.map((s) => s.distance));
  });

  test("a picked pin: the camera closes on it, so it is nearer and nearer the middle than at rest", () => {
    const { room } = make(together([{ x: 2000, y: 3000 }, { x: 7000, y: 6000 }, { x: 5000, y: 8000 }]));
    expect(room.face(0)).toBeNull(); // the table does not turn to a pin: the camera goes to it
    for (const k of [0, 1, 2]) {
      const rest = frame(room, size, room.rest, null).screen[k];
      const near = frame(room, size, room.rest, k).screen[k];
      expect(near.distance).toBeLessThan(rest.distance);
      expect(Math.hypot(near.x, near.y)).toBeLessThan(0.25);
    }
  });
});

// Codex review 8: a small gallery (1-4 memories) is a front arc, every frame in view on arrival; five or more keep the
// boards' ring around you.
test("a gallery of 1-4 memories shows every frame whole on arrival at three sizes; picking one still brings it forward", () => {
  for (const n of [1, 2, 3, 4])
    for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) {
      const { room } = make(memories(n));
      expect(room.drift, `${n} ${size}`).toBe(0);
      frame(room, size, room.rest, null);
      for (const [k, item] of room.items.entries()) {
        const box = new THREE.Box3().setFromObject(item);
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
          const p = new THREE.Vector3(x, y, (box.min.z + box.max.z) / 2).project(room.camera);
          expect(Math.abs(p.x), `${n} ${size} item ${k}`).toBeLessThan(0.97);
          expect(Math.abs(p.y), `${n} ${size} item ${k}`).toBeLessThan(0.97);
        }
      }
      const before = frame(room, size, room.rest, null).screen[n - 1].distance;
      expect(frame(room, size, room.face(n - 1)!, n - 1).screen[n - 1].distance, `${n} ${size}`).toBeLessThan(before - 1);
    }
  expect(make(memories(5)).room.drift).toBeGreaterThan(0); // the ring
});

test("Together's pins stand at the places' map points on the table (basis points, origin top left)", () => {
  const points = [{ x: 0, y: 0 }, { x: 10000, y: 10000 }, { x: 2500, y: 7500 }];
  const { room } = make(together(points));
  frame(room, "phone", 0, null);
  const map = room.group.getObjectByName("map")!;
  const local = room.items.map((item) => map.worldToLocal(item.parent!.getWorldPosition(new THREE.Vector3())));
  const [w, d] = [local[1].x - local[0].x, local[1].z - local[0].z];
  expect(w).toBeGreaterThan(5);
  expect(d).toBeGreaterThan(3);
  expect(local[2].x).toBeCloseTo(local[0].x + w * 0.25, 5);
  expect(local[2].z).toBeCloseTo(local[0].z + d * 0.75, 5);
});

test("a room comes to rest: update reports motion until every lift is done, and nothing turns to NaN", () => {
  for (const spec of [home(6), memories(8), wishes(7), together([{ x: 2000, y: 3000 }]), zodiac([4, 9]), memories(0), zodiac([])]) {
    const { room } = make(spec);
    const picked = room.items.length ? 0 : null;
    expect(frame(room, "phone", room.rest, picked).moving, spec.kind).toBe(false); // dt Infinity snaps
    let moving = false;
    for (let i = 0; i < 400; i++) moving = room.update(1 / 60, i / 60, 1, 390 / 844, room.rest, null);
    expect(moving, `${spec.kind} settles after a pick is put back`).toBe(false);
    room.group.traverse((o) => expect([...o.position.toArray(), ...o.rotation.toArray().slice(0, 3)].every((n) => Number.isFinite(n)), `${spec.kind} ${o.name || o.type}`).toBe(true));
    expect([...room.camera.position.toArray()].every(Number.isFinite), `${spec.kind} camera`).toBe(true);
  }
});

test("dispose releases the room's own textures and geometry, never the world's shared brush textures", () => {
  const { room, shared } = make(memories(4));
  const geometries: THREE.BufferGeometry[] = [];
  room.group.traverse((o) => !(o instanceof THREE.Sprite) && (o as THREE.Mesh).geometry && geometries.push((o as THREE.Mesh).geometry)); // a sprite's is three's shared one
  const [freed, kept] = [new Set<unknown>(), new Set<unknown>()];
  geometries.forEach((g) => g.addEventListener("dispose", () => freed.add(g)));
  shared.forEach((t) => t.addEventListener("dispose", () => kept.add(t)));
  room.dispose();
  expect(freed.size).toBe(geometries.length);
  expect(kept.size, "the brush's textures stay with the world").toBe(0);
});

// The engine places a room far below the rail (world.tsx ROOM), so nothing in a room may aim with world positions: the
// envelopes face the camera wherever the room stands (found by the side-by-side with the boards: they stood edge-on).
test("wherever the room stands, every envelope and pin head faces the camera", () => {
  for (const spec of [wishes(7), together([{ x: 2000, y: 3000 }, { x: 7000, y: 6000 }])]) {
    const { room } = make(spec);
    room.group.position.set(0, -300, 0);
    room.update(Infinity, 0, 1, 390 / 844, room.rest, null, 60);
    room.group.updateMatrixWorld(true);
    const eye = room.camera.position.clone().add(room.group.position);
    room.items.forEach((item, k) => {
      const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(item.getWorldQuaternion(new THREE.Quaternion()));
      const toEye = eye.clone().sub(item.getWorldPosition(new THREE.Vector3())).normalize();
      expect(normal.dot(toEye), `${spec.kind} item ${k} faces the camera`).toBeGreaterThan(0.8);
    });
  }
});
