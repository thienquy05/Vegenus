import { expect, test } from "vitest";
import { checkWording, wordingLength } from "./wording";

// T3.8b: O18's live check mirrors copy_validate (editable wording §2.2 rules 1-5), in the same order and with the
// rule names owner_copy_save answers, so a field shows the server's refusal before it is sent.
const DAYS = { max: 120, allowed: ["days"], required: ["days"] };
const BUTTON = { max: 24, allowed: [], required: [] };

test.each([
  ["valid text", "Together for {days} days.", DAYS, null],
  ["blank (clears the field)", "   ", DAYS, null],
  ["a line break", "Day {days}\nnext", DAYS, "control"],
  ["a bidi control", "Day {days}\u202E", DAYS, "control"],
  ["markup", "Day {days} <b>", DAYS, "markup"],
  ["a link", "Day {days} WWW.example.test", DAYS, "markup"],
  ["a malformed token", "Day {days days", DAYS, "token_malformed"],
  ["a stray brace", "Day {days} }", DAYS, "token_malformed"],
  ["a token not allowed here", "{days} and {count}", DAYS, "token_unknown"],
  ["a missing required token", "Together a while", DAYS, "token_required"],
  ["over the cap", "x".repeat(25), BUTTON, "too_long"],
  ["at the cap, trimmed", ` ${"x".repeat(24)} `, BUTTON, null],
  // copy_validate also refuses more than 10 code points per allowed character, even when they form few graphemes.
  ["one grapheme over the code-point bound", "x" + "\u0301".repeat(240), BUTTON, "too_long"],
  ["one grapheme at the code-point bound", "x" + "\u0301".repeat(239), BUTTON, null],
  // Trimming is String.prototype.trim, spelled out in copy_validate too (JavaScript's \\s, whatever the database
  // locale): C0 and C1 controls at an edge are refused, U+FEFF is trimmed.
  ["a trailing next-line character", "Hi\u0085", BUTTON, "control"],
  ["a trailing unit separator", "Hi\u001F", BUTTON, "control"],
  ["a trailing byte-order mark", "Hi\uFEFF", BUTTON, null],
] as const)("%s → %s", (_, text, rules, rule) => {
  expect(checkWording(text, rules)).toBe(rule);
});

test("length counts user-perceived characters after NFC and trimming", () => {
  expect(wordingLength("  Chào  ")).toBe(4);
  expect(wordingLength("Cha\u0300o")).toBe(4); // a combining accent counts once
  expect(wordingLength("👩‍❤️‍👨")).toBe(1); // a joined emoji counts once
});

// Editable wording §2.2 rule 5: the form counts exactly as copy_validate does (its approximation, not a segmenter).
test("length matches the database's count on the edges where a segmenter would differ", () => {
  expect(wordingLength("Hi\uFEFF")).toBe(2); // trimmed, as copy_validate trims it
  expect(wordingLength("\u0915\u094D\u0937\u093F")).toBe(4); // a Devanagari cluster: one grapheme, four there
  expect(wordingLength("\u{1F1FB}\u{1F1F3}")).toBe(1); // a flag pair
  expect(wordingLength("\u{1F44D}\u{1F3FD}")).toBe(1); // a skin tone
  expect(wordingLength("1\uFE0F\u20E3")).toBe(1); // a keycap
});
