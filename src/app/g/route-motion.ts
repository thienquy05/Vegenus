export function routeFrames(distance: string, easing = "ease-out"): { exit: Keyframe[]; enter: Keyframe[] } {
  const start = { opacity: 0, transform: `translateY(${distance})` };
  return {
    exit: [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 0, offset: 1 }],
    enter: [{ ...start, offset: 0 }, { ...start, offset: 0.2, easing }, { opacity: 1, transform: "none", offset: 1 }],
  };
}

// An inert DOM copy of the outgoing section: it keeps the pixels already on screen during the hand-off without keeping
// a second live route (guest motion §3). Media is dropped: a cloned autoplaying album video or voice note would fetch
// the signed file again and play, hidden, until the hand-off ends (review, T4.8).
export function routeSnapshot(main: HTMLElement): HTMLElement {
  const snapshot = document.createElement("div");
  snapshot.className = main.className;
  snapshot.append(...main.cloneNode(true).childNodes);
  snapshot.querySelectorAll("dialog, canvas, audio, video").forEach((node) => node.remove());
  snapshot.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  snapshot.inert = true;
  snapshot.dataset.routeOutgoing = "";
  return snapshot;
}
