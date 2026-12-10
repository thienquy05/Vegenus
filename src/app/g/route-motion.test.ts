import { expect, test } from "vitest";
import { routeFrames } from "./route-motion";

test("route content overlaps from 20% to 35% and the destination stays through arrival", () => {
  const { exit, enter } = routeFrames("12px");
  expect(exit.map(({ offset, opacity }) => [offset, opacity])).toEqual([[0, 1], [0.35, 0], [1, 0]]);
  expect(enter.map(({ offset, opacity }) => [offset, opacity])).toEqual([[0, 0], [0.2, 0], [1, 1]]);
  expect(enter[0].transform).toBe("translateY(12px)");
  expect(enter[2].transform).toBe("none");
});
