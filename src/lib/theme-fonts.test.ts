import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { expect, test } from "vitest";

// Self-hosted theme fonts (design 4 §8, T4.1). Theme test 4: coverage is read from the font files' character maps,
// because document.fonts.check() said yes for fonts with no Vietnamese glyphs (design 4 §8.1).

// The faces each theme uses (design 4 §4): display at its --display-weight and style, body 400 and 600 (the
// semibold labels), C's handwriting, D's italic second title line.
const FACES: Record<string, [family: string, weight: number, style: "normal" | "italic"][]> = {
  a_dreamy: [["Cormorant Garamond", 500, "italic"], ["Nunito Sans", 400, "normal"], ["Nunito Sans", 600, "normal"]],
  b_cosmic: [["Fraunces", 400, "normal"], ["Be Vietnam Pro", 400, "normal"], ["Be Vietnam Pro", 600, "normal"]],
  c_cozy: [
    ["Grandstander", 600, "normal"], ["Baloo 2", 400, "normal"], ["Baloo 2", 600, "normal"],
    ["Patrick Hand", 400, "normal"],
  ],
  d_elegant: [
    ["Playfair Display", 400, "normal"], ["Playfair Display", 400, "italic"],
    ["Inter", 400, "normal"], ["Inter", 600, "normal"],
  ],
};

// Every Vietnamese letter: the 12 vowels with each of the 5 tones (and none), both cases, plus đ and Đ (NFC).
const VOWELS = "aăâeêioôơuưy";
const TONES = ["", "̀", "́", "̉", "̃", "̣"];
const VIETNAMESE = [...VOWELS].flatMap((v) => TONES.map((t) => (v + t).normalize("NFC")))
  .flatMap((ch) => [ch, ch.toUpperCase()]).concat("đ", "Đ");
const ASCII = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCodePoint(0x20 + i));

type Face = { family: string; weight: number; style: string; file: string; ranges: [number, number][] };

const facesOf = (theme: string): Face[] => {
  const css = readFileSync(join("themes", theme, "tokens.css"), "utf8");
  return [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => {
    const get = (prop: string) => body.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim() ?? "";
    const url = get("src").match(/url\("?\.\/([^")]+)"?\)/)?.[1] ?? "";
    return {
      family: get("font-family").replace(/["']/g, ""), weight: Number(get("font-weight")), style: get("font-style"),
      file: join("themes", theme, url),
      ranges: get("unicode-range").split(",").map((r) => {
        const [lo, hi = lo] = r.trim().replace(/^U\+/i, "").split("-");
        return [parseInt(lo, 16), parseInt(hi, 16)] as [number, number];
      }),
    };
  });
};

const inRange = (face: Face, cp: number) => face.ranges.some(([lo, hi]) => cp >= lo && cp <= hi);

// WOFF2 (W3C WOFF2 §4-§5): cmap is never transformed, and the tables sit back to back in one Brotli stream.
const cmapOf = (file: string): ((cp: number) => boolean) => {
  const buf = readFileSync(file);
  expect(buf.toString("latin1", 0, 4), file).toBe("wOF2");
  const numTables = buf.readUInt16BE(12);
  const compressed = buf.readUInt32BE(20);
  let pos = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = buf[pos++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error("bad UIntBase128");
  };
  let offset = 0;
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const flags = buf[pos++];
    const tag = flags & 0x3f;
    if (tag === 63) pos += 4;
    const version = flags >> 6;
    const length = base128();
    const transformed = tag === 10 || tag === 11 ? version === 0 : version !== 0; // glyf and loca invert it
    const stored = transformed ? base128() : length;
    if (tag === 0) cmap = offset; // known-tag index 0 is cmap
    offset += stored;
  }
  const data = brotliDecompressSync(buf.subarray(pos, pos + compressed));
  expect(cmap, `${file} has a cmap`).toBeGreaterThanOrEqual(0);
  const sub = (fmt: number) => {
    for (let i = 0; i < data.readUInt16BE(cmap + 2); i++) {
      const at = cmap + data.readUInt32BE(cmap + 4 + i * 8 + 4);
      if (data.readUInt16BE(at) === fmt) return at;
    }
    return -1;
  };
  const f12 = sub(12);
  if (f12 >= 0) {
    const groups = Array.from({ length: data.readUInt32BE(f12 + 12) }, (_, i) =>
      [data.readUInt32BE(f12 + 16 + i * 12), data.readUInt32BE(f12 + 20 + i * 12)]);
    return (cp) => groups.some(([lo, hi]) => cp >= lo && cp <= hi);
  }
  const f4 = sub(4);
  expect(f4, `${file} has a format 4 or 12 cmap`).toBeGreaterThanOrEqual(0);
  const seg = data.readUInt16BE(f4 + 6) / 2;
  // endCode, (reservedPad), startCode, idDelta, idRangeOffset: arrays of seg words each.
  const array = (n: number) => f4 + 14 + n * seg * 2 + (n ? 2 : 0);
  const word = (n: number, i: number) => data.readUInt16BE(array(n) + i * 2);
  return (cp) => {
    for (let i = 0; i < seg; i++) {
      if (cp > word(0, i)) continue;
      const start = word(1, i);
      if (cp < start) return false;
      const delta = word(2, i);
      const rangeOffset = word(3, i);
      if (rangeOffset === 0) return ((cp + delta) & 0xffff) !== 0;
      return data.readUInt16BE(array(3) + i * 2 + rangeOffset + (cp - start) * 2) !== 0;
    }
    return false;
  };
};

const THEMES = Object.keys(FACES);

test("the cmap reader tells present glyphs from missing ones", () => {
  const dir = join("themes", "d_elegant", "fonts", "inter");
  const latin = cmapOf(join(dir, "inter-latin-400-normal.woff2"));
  const vietnamese = cmapOf(join(dir, "inter-vietnamese-400-normal.woff2"));
  expect(["A", "z", "é"].map((ch) => latin(ch.codePointAt(0)!))).toEqual([true, true, true]);
  expect(["ơ", "一"].map((ch) => latin(ch.codePointAt(0)!))).toEqual([false, false]);
  expect(vietnamese("ơ".codePointAt(0)!)).toBe(true);
  // Every shipped file, whichever cmap format it carries: its own subset's letter present, a CJK one missing.
  for (const theme of THEMES) {
    for (const face of facesOf(theme)) {
      const has = cmapOf(face.file);
      const own = face.file.includes("latin-ext") ? "ł" : face.file.includes("vietnamese") ? "ơ" : "A";
      expect([has(own.codePointAt(0)!), has(0x4e00)], face.file).toEqual([true, false]);
    }
  }
});

test.each(THEMES)("%s declares exactly its faces, WOFF2 files that exist (design 4 §8.2)", (theme) => {
  const faces = facesOf(theme);
  const declared = [...new Set(faces.map((f) => `${f.family} ${f.weight} ${f.style}`))].sort();
  expect(declared).toEqual(FACES[theme].map(([fam, w, s]) => `${fam} ${w} ${s}`).sort());
  for (const face of faces) {
    // The file's own weight and style, or a 600 face pointing at the 400 file would pass as faux-bold.
    expect(face.file, face.family).toMatch(new RegExp(`-${face.weight}-${face.style}\\.woff2$`));
    expect(existsSync(face.file), face.file).toBe(true);
  }
  for (const [family, weight, style] of FACES[theme]) {
    const subsets = faces.filter((f) => f.family === family && f.weight === weight && f.style === style)
      .map((f) => f.file.match(/-(latin-ext|latin|vietnamese)-\d+-/)?.[1]).sort();
    expect(subsets, `${family} ${weight} ${style}`).toEqual(["latin", "latin-ext", "vietnamese"]);
  }
});

test.each(THEMES)("%s: every face covers every Vietnamese letter and ASCII through its unicode-range (theme test 4)", (theme) => {
  const faces = facesOf(theme);
  const maps = new Map(faces.map((f) => [f.file, cmapOf(f.file)]));
  for (const [family, weight, style] of FACES[theme]) {
    const files = faces.filter((f) => f.family === family && f.weight === weight && f.style === style);
    // A letter renders in this font only if a file whose range claims it also has its glyph.
    const missing = [...VIETNAMESE, ...ASCII].filter((ch) => {
      const cp = ch.codePointAt(0)!;
      return !files.some((f) => inRange(f, cp) && maps.get(f.file)!(cp));
    });
    expect(missing, `${family} ${weight} ${style}`).toEqual([]);
  }
});

// The files a browser downloads for English and Vietnamese text: every face whose range meets one of its letters.
test.each(THEMES)("%s: English and Vietnamese text loads at most 150 KB of fonts (design 4 §8.2)", (theme) => {
  const text = [...VIETNAMESE, ...ASCII].map((ch) => ch.codePointAt(0)!);
  const loaded = facesOf(theme).filter((f) => text.some((cp) => inRange(f, cp)));
  expect(loaded.length).toBeGreaterThan(0);
  expect(loaded.some((f) => f.file.includes("latin-ext")), "latin-ext stays unloaded for EN/VI text").toBe(false);
  expect(loaded.reduce((sum, f) => sum + statSync(f.file).size, 0)).toBeLessThanOrEqual(150 * 1024);
});

// The first visit opens the theme prompt (Q128), whose four theme names each use their theme's display face, so
// it also loads the other three display faces. Q176 default: 200 KB for that one-time visit.
test.each(THEMES)("%s suggested: the first visit with the theme prompt loads at most 200 KB of fonts (Q176)", (theme) => {
  const text = [...VIETNAMESE, ...ASCII].map((ch) => ch.codePointAt(0)!);
  const display = (id: string) => FACES[id][0];
  const loaded = THEMES.flatMap((id) => facesOf(id).filter((f) =>
    (id === theme || (f.family === display(id)[0] && f.weight === display(id)[1] && f.style === display(id)[2]))
    && text.some((cp) => inRange(f, cp))));
  expect(loaded.reduce((sum, f) => sum + statSync(f.file).size, 0)).toBeLessThanOrEqual(200 * 1024);
});

test.each(THEMES)("%s keeps each family's OFL.txt beside its files (design 4 §8.2)", (theme) => {
  const dirs = new Set(facesOf(theme).map((f) => dirname(f.file)));
  expect(dirs.size).toBeGreaterThan(0);
  for (const dir of dirs) {
    expect(readFileSync(join(dir, "OFL.txt"), "utf8"), dir).toContain("SIL OPEN FONT LICENSE Version 1.1");
  }
});

test.each(THEMES)("%s names its own families first in the font tokens, with the fallback stack after", (theme) => {
  const css = readFileSync(join("themes", theme, "tokens.css"), "utf8");
  const token = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? "";
  const families = new Set(FACES[theme].map(([family]) => family));
  for (const name of ["--font-display", "--font-body", "--font-hand"]) {
    const [first, ...rest] = token(name).split(",").map((s) => s.trim().replace(/["']/g, ""));
    expect(families.has(first), `${name}: ${first}`).toBe(true);
    expect(rest.at(-1), name).toMatch(/^(serif|sans-serif)$/);
  }
});
