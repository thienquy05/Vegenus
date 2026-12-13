"use client";
import { View } from "@react-three/drei";
import { addAfterEffect, Canvas, useThree } from "@react-three/fiber";
import { createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createSampler, IDLE_MS } from "./monitor";

// The one canvas of Page mode (3D approach §4.2, T4.2), loaded only once the mode is Page. It sits fixed behind the
// DOM, takes no input itself (R3F's eventSource sets pointer-events: none on it) and is hidden from assistive
// technology; sections draw into it through drei Views. Rendering is on demand (principle 6): a frame only when
// something changes, and an animating scene asks for its next frame while the stage is awake.
const Awake = createContext<{ readonly current: boolean }>({ current: true });
// The scene contract (3D approach §4.4): read `useAwake().current` inside `useFrame`. While it is true, advance your
// motion by the frame's `delta` and ask for the next frame (`invalidate()`); once it is false, finish easing to rest,
// then stop asking. Keep your own time from `delta`: `clock.elapsedTime` also runs through rests and redraw frames.
// A ref, not React state: waking is seen by the very next frame, and resting re-renders nothing.
export const useAwake = () => useContext(Awake);

const WAKE = ["scroll", "pointerdown", "keydown", "wheel", "resize", "popstate", "visibilitychange"];

// The idle rule (§4.4): after `idle` ms without scroll, tap, keys or a section change, and whenever the tab is hidden,
// the stage rests: scenes stop asking for frames, so none render. Any of those inputs wakes it. A layout change while
// at rest (content loading above a View) redraws the Views where they now are, without waking the motion.
export function Rest({ idle, root, children }: { idle: number; root: RefObject<HTMLElement | null>; children: ReactNode }) {
  const get = useThree((state) => state.get);
  const awake = useRef(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const html = document.documentElement;
    const wake = () => {
      clearTimeout(timer);
      // The menu's DOM card is moved (guest motion §3, T4.6) or Together's map lands on its still (§10.1): the canvas is
      // hidden, so rest too.
      if (document.hidden || html.dataset.card || html.dataset.landing) {
        awake.current = false;
        return;
      }
      if (!awake.current) get().clock.getDelta(); // the first frame after a rest gets a frame's step, not the whole rest
      awake.current = true;
      get().invalidate();
      timer = setTimeout(() => (awake.current = false), idle);
    };
    // The shell may be held at its 100dvh minimum on a short page, so its content is watched too.
    const redraw = new ResizeObserver(() => get().invalidate());
    for (const el of [root.current, ...(root.current?.querySelectorAll("main") ?? [])]) if (el) redraw.observe(el);
    for (const name of WAKE) addEventListener(name, wake, { capture: true, passive: true });
    const card = new MutationObserver(wake);
    card.observe(html, { attributes: true, attributeFilter: ["data-card", "data-landing"] });
    wake();
    return () => {
      clearTimeout(timer);
      card.disconnect();
      redraw.disconnect();
      for (const name of WAKE) removeEventListener(name, wake, { capture: true });
    };
  }, [idle, root, get]);
  return <Awake.Provider value={awake}>{children}</Awake.Provider>;
}

const SETTLE_MS = 1000; // shader compile after mounting is never a sample
const RESTORE_MS = 3000; // a lost context not restored by then steps the mode down
const DPR_STEP = 0.25;

// The runtime downgrade and context loss (§3.3, T4.3). A sample is the time between two frames when the first one asked
// for the next (R3F leaves `internal.frames` above 0 after a frame that called `invalidate()`): a scene that keeps
// animating. One-off redraws and idle gaps are never samples. A decline first lowers the DPR cap in steps down to 1, then
// fails once. A lost context marks the scene not live, so the DOM's 2D art shows, and fails if not restored in time; a
// second loss while the page is shown fails at once. `html[data-scene=live]` is set only while a context draws.
// shortcut: the settle time starts when the stage mounts; a section's scene mounting later relies on the 75th percentile
// ignoring its one compile stall. Upgrade if a scene ever compiles over several frames.
// `fail` says why: "slow" (a frame-rate decline at DPR 1: World steps down to Page) or "lost" (a context not restored, or
// a second loss: Static). `onLost` hears every loss at once (World opens the station's sheet over the still ground).
export function Health({ setCap, fail, onLost }: { setCap: (cap: number) => void; fail: (why: "slow" | "lost") => void; onLost?: () => void }) {
  const get = useThree((state) => state.get);
  useEffect(() => {
    const { gl } = get();
    const html = document.documentElement;
    const sampler = createSampler();
    const start = performance.now();
    let last = 0;
    let continuing = false;
    let failed = false;
    let losses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const failOnce = (why: "slow" | "lost") => {
      if (failed) return;
      failed = true;
      fail(why);
    };
    const off = addAfterEffect((now) => {
      if (!html.dataset.scene && !gl.getContext().isContextLost()) html.dataset.scene = "live";
      if (continuing && !failed && now - start > SETTLE_MS && sampler.add(now - last)) {
        sampler.clear();
        const dpr = get().viewport.dpr;
        if (dpr > 1) setCap(Math.max(1, dpr - DPR_STEP));
        else failOnce("slow");
      }
      last = now;
      continuing = get().internal.frames > 0;
    });
    // A phone drops a hidden page's context and restores it only once the page is shown: such a loss is no failure. Its
    // 3 s wait starts when the page is shown, and it never counts as a second loss.
    let waiting = false; // lost and not restored yet
    const wait = () => {
      clearTimeout(timer);
      timer = document.hidden ? undefined : setTimeout(() => failOnce("lost"), RESTORE_MS);
    };
    const visibility = () => {
      continuing = false; // a hidden tab's pause is not a frame time
      if (waiting) wait();
    };
    const lost = (event: Event) => {
      event.preventDefault(); // lets the browser restore the context (MDN)
      continuing = false;
      delete html.dataset.scene;
      waiting = true;
      onLost?.();
      if (!document.hidden && ++losses > 1) failOnce("lost");
      else wait();
    };
    const restored = () => {
      waiting = false;
      clearTimeout(timer);
      get().invalidate(); // the next frame marks the scene live again
    };
    document.addEventListener("visibilitychange", visibility);
    gl.domElement.addEventListener("webglcontextlost", lost);
    gl.domElement.addEventListener("webglcontextrestored", restored);
    return () => {
      off();
      clearTimeout(timer);
      delete html.dataset.scene;
      document.removeEventListener("visibilitychange", visibility);
      gl.domElement.removeEventListener("webglcontextlost", lost);
      gl.domElement.removeEventListener("webglcontextrestored", restored);
    };
  }, [get, setCap, fail, onLost]);
  return null;
}

export default function Stage({ eventSource, idle = IDLE_MS, onFail }: { eventSource: RefObject<HTMLElement | null>; idle?: number; onFail?: () => void }) {
  const [cap, setCap] = useState(1.5); // §6.1 starts at 1.5; only ever lowered during the visit
  const failRef = useRef(onFail);
  useEffect(() => {
    failRef.current = onFail;
  }, [onFail]);
  const fail = useCallback(() => failRef.current?.(), []);
  return (
    <Canvas
      aria-hidden="true"
      eventSource={eventSource as RefObject<HTMLElement>}
      frameloop="demand"
      dpr={[1, cap]}
      // §6.2: battery over speed, transparent so the CSS ground stays the ground, no antialiasing on dense screens
      gl={{ powerPreference: "default", alpha: true, antialias: devicePixelRatio < 2 }}
      style={{ position: "fixed", inset: 0, zIndex: -1 }}
    >
      <Health setCap={setCap} fail={fail} />
      <Rest idle={idle} root={eventSource}>
        <View.Port />
      </Rest>
    </Canvas>
  );
}
