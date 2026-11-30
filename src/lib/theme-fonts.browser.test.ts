import { afterEach, expect, test } from "vitest";
import "../../themes/a_dreamy/tokens.css";
import "../../themes/b_cosmic/tokens.css";
import "../../themes/c_cozy/tokens.css";
import "../../themes/d_elegant/tokens.css";

// Self-hosted theme fonts in a real browser (design 4 §8, theme test 4, T4.1).
const SAMPLE = "Kỷ niệm ngày đầu tiên chúng ta gặp nhau. ĂÂĐÊÔƠƯ ặẫờữỳ Our first day, 2026!";

afterEach(() => document.body.replaceChildren());

const block = (theme: string, css: string, text = SAMPLE) => {
  const el = document.createElement("div");
  el.dataset.theme = theme;
  el.style.cssText = `${css}; font-size: 32px; white-space: nowrap; display: inline-block`;
  el.textContent = text;
  document.body.append(el);
  return el;
};

const fontRequests = () =>
  performance.getEntriesByType("resource").map((e) => e.name).filter((name) => /\.woff2(\?|$)/.test(name));

// First in the file, before any other theme has asked for its fonts.
test("a themed screen downloads only its own theme's fonts, and no latin-ext for EN/VI text (design 4 §8.2)", async () => {
  block("d_elegant", "font-family: var(--font-display); font-style: italic");
  block("d_elegant", "font-family: var(--font-body)");
  block("d_elegant", "font-family: var(--font-body); font-weight: 600");
  await document.fonts.load('italic 400 32px "Playfair Display"', SAMPLE);
  await document.fonts.load('400 32px "Inter"', SAMPLE);
  await document.fonts.ready;
  const requests = fontRequests();
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter((url) => !url.includes("/themes/d_elegant/fonts/"))).toEqual([]);
  expect(requests.filter((url) => url.includes("latin-ext"))).toEqual([]);
  const loaded = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")));
  expect([...loaded].sort()).toEqual(["Inter", "Playfair Display"]);
});

// If any letter fell back, its width would follow the generic family after the font, so the two widths differ.
const FACES: [string, string, number, string][] = [
  ["a_dreamy", "Cormorant Garamond", 500, "italic"], ["a_dreamy", "Nunito Sans", 400, "normal"],
  ["a_dreamy", "Nunito Sans", 600, "normal"],
  ["b_cosmic", "Fraunces", 400, "normal"], ["b_cosmic", "Be Vietnam Pro", 400, "normal"],
  ["b_cosmic", "Be Vietnam Pro", 600, "normal"],
  ["c_cozy", "Grandstander", 600, "normal"], ["c_cozy", "Baloo 2", 400, "normal"], ["c_cozy", "Baloo 2", 600, "normal"],
  ["c_cozy", "Patrick Hand", 400, "normal"],
  ["d_elegant", "Playfair Display", 400, "normal"], ["d_elegant", "Playfair Display", 400, "italic"],
  ["d_elegant", "Inter", 400, "normal"], ["d_elegant", "Inter", 600, "normal"],
];

// NFC on save is tested on the save path (content.test.ts and the owner routes); this checks NFC text renders.
test.each(FACES)("%s: %s %d %s renders a Vietnamese NFC sample with no fallback letter", async (theme, family, weight, style) => {
  const text = SAMPLE;
  await document.fonts.load(`${style} ${weight} 32px "${family}"`, text);
  const face = `font-weight: ${weight}; font-style: ${style}`;
  const mono = block(theme, `font-family: "${family}", monospace; ${face}`, text);
  const serif = block(theme, `font-family: "${family}", serif; ${face}`, text);
  const plain = block(theme, `font-family: monospace; ${face}`, text);
  expect(mono.getBoundingClientRect().width).not.toBe(plain.getBoundingClientRect().width); // the font did load
  expect(mono.getBoundingClientRect().width).toBe(serif.getBoundingClientRect().width);
});
