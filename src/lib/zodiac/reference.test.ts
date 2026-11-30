import { expect, test } from "vitest";
import { ANIMALS, SIGNS, branchRelation, menhRelation, reading, wheelDistance } from "./reference";

// T3.9c: the reading texts and how Z2's six tiles are composed from the published snapshot (data model §3.11; research
// §1-§2). Signs 0 Aries … 11 Pisces; branches 0 Tý … 11 Hợi; vn_year a sexagenary index.
test("twelve signs and twelve animals, each with EN and VI text; elements and modalities follow the wheel", () => {
  expect(SIGNS).toHaveLength(12);
  expect(ANIMALS).toHaveLength(12);
  expect(SIGNS.map((s) => s.element)).toEqual(Array(3).fill(["fire", "earth", "air", "water"]).flat());
  expect(SIGNS.map((s) => s.modality)).toEqual(Array(4).fill(["cardinal", "fixed", "mutable"]).flat());
  expect([ANIMALS[1].vi, ANIMALS[3].vi]).toEqual(["Trâu", "Mèo"]); // the Vietnamese set
  for (const row of [...SIGNS, ...ANIMALS]) expect(row.text.en && row.text.vi).toBeTruthy();
});

test("wheel distance wraps: Pisces to Aries is 1, opposite signs 6", () => {
  expect(wheelDistance(11, 0)).toBe(1);
  expect(wheelDistance(0, 6)).toBe(6);
  expect(wheelDistance(3, 3)).toBe(0);
  expect(wheelDistance(1, 9)).toBe(4);
});

test("branch relations: tam hợp (Thân Tý Thìn …), tứ hành xung (Tý Ngọ Mão Dậu …), same, else neutral", () => {
  expect(branchRelation(8, 4)).toBe("tam_hop"); // Thân, Thìn
  expect(branchRelation(11, 7)).toBe("tam_hop"); // Hợi, Mùi
  expect(branchRelation(0, 6)).toBe("tu_hanh_xung"); // Tý, Ngọ
  expect(branchRelation(2, 11)).toBe("tu_hanh_xung"); // Dần, Hợi
  expect(branchRelation(5, 5)).toBe("same");
  expect(branchRelation(0, 1)).toBe("neutral"); // Tý, Sửu (lục hợp is not seeded)
});

test("mệnh: sinh Mộc→Hỏa→Thổ→Kim→Thủy→Mộc, khắc Mộc→Thổ→Thủy→Hỏa→Kim→Mộc, in either order; same is hòa", () => {
  expect(menhRelation("thuy", "moc")).toEqual({ kind: "sinh", from: 0, to: 1 });
  expect(menhRelation("moc", "thuy")).toEqual({ kind: "sinh", from: 1, to: 0 });
  expect(menhRelation("kim", "moc")).toEqual({ kind: "khac", from: 0, to: 1 });
  expect(menhRelation("hoa", "thuy")).toEqual({ kind: "khac", from: 1, to: 0 });
  expect(menhRelation("tho", "tho")).toEqual({ kind: "hoa", from: 0, to: 1 });
});

const A = { slot: 1, label: "[PARTNER_A]", western_sign: 0, vn_year: 0 }; // Aries; Giáp Tý (Kim)
const B = { slot: 2, label: "[PARTNER_B]", western_sign: 4, vn_year: 4 }; // Leo; Mậu Thìn (Mộc)

test("two partners: six tiles in the order of REFERENCE.md, per system and language", () => {
  const west = reading([A, B], "western", "en");
  expect(west).toHaveLength(6);
  expect(west.map((t) => t.kind)).toEqual(["sign", "sign", "distance", "elements", "element", "element"]);
  expect(west[2].body).toBe("Four steps apart, the signs share an element and echo each other on the wheel.");
  expect(west[3].body).toBe("Two Fire signs evoke the warmth of a shared spark.");
  const vn = reading([A, B], "vietnamese", "vi");
  expect(vn.map((t) => t.kind)).toEqual(["animal", "animal", "branch", "menh_pair", "menh", "menh"]);
  expect(vn[2].body).toContain("tam hợp"); // Tý and Thìn
  expect(vn[3].body).toBe("Theo vòng ngũ hành dân gian, Kim khắc Mộc.");
});

test("one partner: only their tiles; none at all: no tiles", () => {
  expect(reading([A], "western", "en").map((t) => t.kind)).toEqual(["sign", "element"]);
  expect(reading([], "vietnamese", "en")).toEqual([]);
});

test("a hidden animal (vn_year null) makes the whole reading Western", () => {
  expect(reading([A, { ...B, vn_year: null }], "vietnamese", "en").map((t) => t.kind)[0]).toBe("sign");
});
