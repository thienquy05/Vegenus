"use client";
import { addAfterEffect, useThree } from "@react-three/fiber";
import { type RefObject, useEffect } from "react";

// T4.7: the theme motifs are the boards' painted pictures now (motif.tsx); the procedural WebGL motifs (T4.3) are
// gone. What stays is the marker the live map and sky use.
// Marks the box once a frame has drawn its View, so the 2D art stays until then (first load, a theme switch).
export function Drawn({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const off = addAfterEffect(() => {
      el.dataset.drawn = "";
      off();
    });
    invalidate();
    return () => {
      off();
      delete el.dataset.drawn;
    };
  }, [box, invalidate]);
  return null;
}
