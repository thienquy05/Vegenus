import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { COPY } from "../copy";
import { PlaceSheet } from "../views";

test("World place dialog renders the full card before a photo loads, including translated step labels", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(PlaceSheet, {
    item: { id: "1", lang: "vi", title: "[PLACE_1]", body: "[NOTE]", lang_alt: null, title_alt: null, body_alt: null,
      event_date: null, date_precision: null, sort_order: 1, media: [] },
    count: 2, lang: "vi", t: key => COPY[key][1], onClose: noop, onStep: noop, onGone: noop, world: true,
  }));
  for (const text of ["[PLACE_1]", "[NOTE]", "<svg", ">Nơi trước<", ">Nơi tiếp theo<"]) expect(html).toContain(text);
});
