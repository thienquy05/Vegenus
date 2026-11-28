// O18's live check (T3.8b): copy_validate (editable wording §2.2, rules 1-5) ported rule for rule, in the same order,
// named as owner_copy_save names them, so the counter and the error never disagree with the server (rule 5: the form
// and the server count the same way). The database stays the authority.
export type WordingRule = "control" | "markup" | "token_malformed" | "token_unknown" | "token_required" | "too_long";
export type KeyRules = { max: number; allowed: readonly string[]; required: readonly string[] };

const CONTROL = /[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/;
const MARKUP = /[<>]|https?:\/\/|www\.|mailto:|javascript:/i;
const TOKEN = /\{([a-z_]+)\}/g;
// copy_validate's approximation of user-perceived characters (Q73), step for step; its emoji class was generated
// from \p{Extended_Pictographic}, so the property stands in for it here.
const JOINED_EMOJI = /(?<=\p{Extended_Pictographic}[\ufe0f\u{1F3FB}-\u{1F3FF}]*)\u200d\p{Extended_Pictographic}/gu;
const FLAG_PAIR = /[\u{1F1E6}-\u{1F1FF}]{2}/gu;
const JOINER = /(?<=[\s\S])[\u200c\u200d]/gu;
const MARKS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu;

export // copy_validate trims exactly what trim() trims (JavaScript's \s, spelled out there so the locale cannot change it).
const clean = (text: string) => text.normalize("NFC").trim();
const codePoints = (text: string) => [...text].length;

export const wordingLength = (text: string) =>
  codePoints(clean(text).replace(JOINED_EMOJI, "").replace(FLAG_PAIR, "x").replace(JOINER, "").replace(MARKS, ""));

// The rule the text breaks, or null (blank text is valid: it clears the field).
export function checkWording(text: string, rules: KeyRules): WordingRule | null {
  const t = clean(text);
  if (!t) return null;
  if (CONTROL.test(t)) return "control";
  if (MARKUP.test(t)) return "markup";
  if (/[{}]/.test(t.replace(TOKEN, ""))) return "token_malformed";
  const tokens = [...t.matchAll(TOKEN)].map((m) => m[1]);
  if (tokens.some((x) => !rules.allowed.includes(x))) return "token_unknown";
  if (rules.required.some((x) => !tokens.includes(x))) return "token_required";
  // The bound on stored size comes first there: 10 code points per allowed character.
  if (codePoints(t) > 10 * rules.max) return "too_long";
  return wordingLength(t) > rules.max ? "too_long" : null;
}
