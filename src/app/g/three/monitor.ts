// The runtime downgrade's window (3D approach §3.3): the last 120 frame times of animating scenes. A decline is decided
// only on a full window, when its 75th percentile is above 36 ms (below about 28 FPS), so a few stalled frames never decide it.
// The Stage decides what a sample is (two consecutive frames of a scene that keeps animating; never an idle gap).
export const WINDOW = 120;
// Above a 30 Hz frame (33.3 ms on vsync, plus jitter): a browser capped at 30 Hz to save battery holds §6's 30 FPS and
// is not downgraded; below about 28 FPS is.
export const SLOW_MS = 36;
// The idle rule (3D approach §4.4): after this long without input the scene's own motion eases to rest and rendering stops.
export const IDLE_MS = 20_000;

export function createSampler() {
  let samples: number[] = [];
  return {
    add(ms: number) {
      samples.push(ms);
      if (samples.length > WINDOW) samples.shift();
      return samples.length === WINDOW && samples.toSorted((a, b) => a - b)[Math.ceil(WINDOW * 0.75) - 1] > SLOW_MS;
    },
    clear() {
      samples = [];
    },
  };
}
