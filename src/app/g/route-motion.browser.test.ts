import { expect, test } from "vitest";
import { routeSnapshot } from "./route-motion";

// Review (T4.8): the outgoing copy cloned an album's autoplaying audio and video, so a hidden inert copy fetched the
// signed media again and played sound until the hand-off ended.
test("the outgoing copy carries no playable media, no ids, no dialogs and no canvas, and is inert", () => {
  const main = document.createElement("main");
  main.className = "main";
  main.innerHTML = `<h1 id="title">[MEMORY_1]</h1>
    <video controls autoplay src="placeholder.mp4" width="320" height="180"></video>
    <audio controls autoplay src="placeholder.m4a"></audio>
    <dialog open></dialog><canvas></canvas>`;
  const copy = routeSnapshot(main);
  expect(copy.querySelectorAll("video, audio")).toHaveLength(0);
  expect(copy.querySelector("dialog, canvas, [id]")).toBeNull();
  expect(copy.inert).toBe(true);
  expect(copy.className).toBe("main");
  expect(copy.querySelector("h1")?.textContent).toBe("[MEMORY_1]");
  expect(main.querySelectorAll("video, audio")).toHaveLength(2); // the live section is untouched
});
