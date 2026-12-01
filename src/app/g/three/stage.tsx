"use client";
import { View } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useRef } from "react";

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
function Rest({ idle, root, children }: { idle: number; root: RefObject<HTMLElement | null>; children: ReactNode }) {
  const get = useThree((state) => state.get);
  const awake = useRef(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      clearTimeout(timer);
      if (document.hidden) {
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
    wake();
    return () => {
      clearTimeout(timer);
      redraw.disconnect();
      for (const name of WAKE) removeEventListener(name, wake, { capture: true });
    };
  }, [idle, root, get]);
  return <Awake.Provider value={awake}>{children}</Awake.Provider>;
}

export default function Stage({ eventSource, idle = 20_000 }: { eventSource: RefObject<HTMLElement | null>; idle?: number }) {
  return (
    <Canvas
      aria-hidden="true"
      eventSource={eventSource as RefObject<HTMLElement>}
      frameloop="demand"
      dpr={[1, 1.5]} // §6.1 starts at 1.5; the runtime monitor (T4.3) moves it
      // §6.2: battery over speed, transparent so the CSS ground stays the ground, no antialiasing on dense screens
      gl={{ powerPreference: "default", alpha: true, antialias: devicePixelRatio < 2 }}
      style={{ position: "fixed", inset: 0, zIndex: -1 }}
    >
      <Rest idle={idle} root={eventSource}>
        <View.Port />
      </Rest>
    </Canvas>
  );
}
