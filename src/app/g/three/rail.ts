// The World engine's pure parts (T5.2; design 5 §4.3.1, guest motion §8.1): the stations' rail, the camera flight,
// the dive into a room and the gestures. Positions on the rail are in station units (0 = the first station), so a
// flight, a retarget and a swipe are plain numbers; the scene turns them into poses.
export const FLIGHT_MS = 1200;
export const DIVE_MS = 1050; // one leg; a dive is two (station → doorway → inside)
const LEAVE = 1.6; // leaving is this much faster
const DAMP_S = 0.085;
const SPIN_S = 0.35; // drag inertia's time constant
const SWIPE = { px: 48, ms: 600, ratio: 1.5 };

export type Point = [number, number, number];
export type Ease = (x: number) => number;
const cosine: Ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (x: number) => x * x * (3 - 2 * x);

// The plain layout (T5.2; the theme worlds are T5.3): a broad S away from the camera, about 28 units between stations,
// with a gentle rise and fall, so no station hides the next one.
export const layout = (n: number): Point[] =>
  Array.from({ length: n }, (_, i) => [9 * Math.sin(i * 1.1), 1.5 * Math.sin(i * 0.7), -27 * i]);

// One flight: one eased sweep from where the camera is (`from`, in station units) to the station `to`. `arc` is 0 at
// both ends and 1 at the middle, however many stations it passes, so the camera swings out once, never per station.
export type Flight = { from: number; to: number; start: number; ease: Ease };
export const fly = (from: number, to: number, now: number, ease: Ease = cosine): Flight => ({ from, to, start: now, ease });
export function flightAt({ from, to, start, ease }: Flight, now: number) {
  const x = clamp01((now - start) / FLIGHT_MS);
  if (from === to || x >= 1) return { at: to, arc: 0, done: true };
  const eased = ease(x);
  return { at: from + (to - from) * eased, arc: Math.sin(Math.PI * eased), done: false };
}

// Every pose change eases in exponentially (85 ms), so a retarget leaves no kink.
export const damp = (value: number, target: number, dt: number) =>
  Math.abs(target - value) < 1e-4 ? target : value + (target - value) * (1 - Math.exp(-dt / DAMP_S));

// Depth 0 is the station, 1 the doorway (the glow at full), 2 inside the room. One frame's step (dt in seconds) towards
// the goal, linear in time (the scene eases each leg when it poses the camera): a leg takes 1.05 s in, 1.6 times less out.
// A goal that changes part way turns from where the dive is; a goal of 1 holds in the doorway (a room still loading).
export function deepen(depth: number, goal: number, dt: number) {
  const step = (dt * 1000 * (goal < depth ? LEAVE : 1)) / DIVE_MS;
  return goal > depth ? Math.min(goal, depth + step) : Math.max(goal, depth - step);
}
// The theme glow over the cut: rises over the last 45 % of the first leg, clears in the first half of the second.
export const glowOf = (depth: number) =>
  depth <= 0.55 || depth >= 1.5 ? 0 : depth <= 1 ? smooth((depth - 0.55) / 0.45) : smooth(1 - (depth - 1) / 0.5);

// A quick horizontal stroke on the open scene: +1 the next station (finger to the left), -1 the previous, else 0.
export const swipeOf = (dx: number, dy: number, ms: number) =>
  Math.abs(dx) >= SWIPE.px && Math.abs(dx) > SWIPE.ratio * Math.abs(dy) && ms <= SWIPE.ms ? (dx < 0 ? 1 : -1) : 0;

// A room keeps turning after a drag is released, slowing down until it stops.
export function spin(angle: number, v: number, dt: number) {
  const next = v * Math.exp(-dt / SPIN_S);
  return { angle: angle + v * dt, v: Math.abs(next) < 0.02 ? 0 : next };
}
