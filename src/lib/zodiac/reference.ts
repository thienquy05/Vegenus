// Z2's reading (data model §3.11; T3.9c): fixed texts we wrote from research §1-§2 (never copied, no personal data) and
// the rule that composes six tiles from the published snapshot only. Lục hợp, lục hại and lục xung are not seeded
// (research §2: no readable source yet). The texts live in code rather than seeded tables: they are the same for every
// page, never edited (Q82) and need no query.
import { menh, type Menh } from "./names";

export type Lang = "en" | "vi";
export type System = "western" | "vietnamese";
export type Shown = { slot: number; label: string; western_sign: number; vn_year: number | null };
export type Tile = { kind: "sign" | "distance" | "elements" | "element" | "animal" | "branch" | "menh_pair" | "menh"; title: string; body: string };

export const SIGNS = [
  {
    "id": "aries",
    "en": "Aries",
    "vi": "Bạch Dương",
    "element": "fire",
    "modality": "cardinal",
    "text": {
      "en": "Aries symbolizes bold starts and lively curiosity.",
      "vi": "Bạch Dương gợi sự mạnh dạn khi bắt đầu và nét tò mò đầy sức sống."
    }
  },
  {
    "id": "taurus",
    "en": "Taurus",
    "vi": "Kim Ngưu",
    "element": "earth",
    "modality": "fixed",
    "text": {
      "en": "Taurus evokes patience and an affection for familiar comforts.",
      "vi": "Kim Ngưu gợi sự kiên nhẫn và niềm vui từ những điều thân thuộc."
    }
  },
  {
    "id": "gemini",
    "en": "Gemini",
    "vi": "Song Tử",
    "element": "air",
    "modality": "mutable",
    "text": {
      "en": "Gemini evokes playful conversation and a curiosity that follows many trails.",
      "vi": "Song Tử gợi những cuộc trò chuyện dí dỏm và sự tò mò về nhiều điều."
    }
  },
  {
    "id": "cancer",
    "en": "Cancer",
    "vi": "Cự Giải",
    "element": "water",
    "modality": "cardinal",
    "text": {
      "en": "Cancer evokes tender care and a fondness for familiar places.",
      "vi": "Cự Giải gợi sự chăm chút ân cần và tình cảm dành cho những nơi thân quen."
    }
  },
  {
    "id": "leo",
    "en": "Leo",
    "vi": "Sư Tử",
    "element": "fire",
    "modality": "fixed",
    "text": {
      "en": "Leo evokes warm generosity and a flair for making things festive.",
      "vi": "Sư Tử gợi sự hào phóng, ấm áp và nét rộn ràng."
    }
  },
  {
    "id": "virgo",
    "en": "Virgo",
    "vi": "Xử Nữ",
    "element": "earth",
    "modality": "mutable",
    "text": {
      "en": "Virgo evokes practical care and an eye for little details.",
      "vi": "Xử Nữ gợi sự chu đáo thiết thực và con mắt tinh ý với những chi tiết nhỏ."
    }
  },
  {
    "id": "libra",
    "en": "Libra",
    "vi": "Thiên Bình",
    "element": "air",
    "modality": "cardinal",
    "text": {
      "en": "Libra evokes a sense of balance and a delight in company.",
      "vi": "Thiên Bình gợi sự cân bằng và niềm vui khi có bạn đồng hành."
    }
  },
  {
    "id": "scorpio",
    "en": "Scorpio",
    "vi": "Bọ Cạp",
    "element": "water",
    "modality": "fixed",
    "text": {
      "en": "Scorpio evokes quiet resolve and a curiosity about what lies beneath.",
      "vi": "Bọ Cạp gợi sự kiên định thầm lặng và nét tò mò về điều ẩn sâu bên trong."
    }
  },
  {
    "id": "sagittarius",
    "en": "Sagittarius",
    "vi": "Nhân Mã",
    "element": "fire",
    "modality": "mutable",
    "text": {
      "en": "Sagittarius evokes a love of discovery and an easy laugh.",
      "vi": "Nhân Mã gợi niềm vui khám phá và tiếng cười sảng khoái."
    }
  },
  {
    "id": "capricorn",
    "en": "Capricorn",
    "vi": "Ma Kết",
    "element": "earth",
    "modality": "cardinal",
    "text": {
      "en": "Capricorn evokes patient effort and a practical imagination.",
      "vi": "Ma Kết gợi sự bền bỉ và trí tưởng tượng gần gũi với đời thường."
    }
  },
  {
    "id": "aquarius",
    "en": "Aquarius",
    "vi": "Bảo Bình",
    "element": "air",
    "modality": "fixed",
    "text": {
      "en": "Aquarius evokes independent thinking and an affection for unusual ideas.",
      "vi": "Bảo Bình gợi lối nghĩ độc lập và niềm thích thú với những ý tưởng khác lạ."
    }
  },
  {
    "id": "pisces",
    "en": "Pisces",
    "vi": "Song Ngư",
    "element": "water",
    "modality": "mutable",
    "text": {
      "en": "Pisces evokes a vivid imagination and a gentle sensitivity.",
      "vi": "Song Ngư gợi trí tưởng tượng phong phú và sự nhạy cảm dịu dàng."
    }
  }
] as const;

export const ANIMALS = [
  {
    "id": "ty",
    "en": "Rat",
    "vi": "Chuột",
    "text": {
      "en": "The Rat suggests resourcefulness and an alert curiosity.",
      "vi": "Tuổi Tý gợi sự nhanh trí và nét tò mò tinh nhạy."
    }
  },
  {
    "id": "suu",
    "en": "Buffalo",
    "vi": "Trâu",
    "text": {
      "en": "The Buffalo suggests steady effort and unhurried patience.",
      "vi": "Tuổi Sửu gợi sự bền bỉ và đức kiên nhẫn."
    }
  },
  {
    "id": "dan",
    "en": "Tiger",
    "vi": "Hổ",
    "text": {
      "en": "The Tiger suggests courage and a lively independent spirit.",
      "vi": "Tuổi Dần gợi sự can đảm và tinh thần tự lập đầy sức sống."
    }
  },
  {
    "id": "mao",
    "en": "Cat",
    "vi": "Mèo",
    "text": {
      "en": "The Cat suggests quiet grace and an eye for small changes.",
      "vi": "Tuổi Mão gợi nét duyên nhẹ nhàng và sự tinh ý trước những đổi thay nhỏ."
    }
  },
  {
    "id": "thin",
    "en": "Dragon",
    "vi": "Rồng",
    "text": {
      "en": "The Dragon suggests a bold imagination and exuberance.",
      "vi": "Tuổi Thìn gợi trí tưởng tượng táo bạo và nét sôi nổi."
    }
  },
  {
    "id": "ti",
    "en": "Snake",
    "vi": "Rắn",
    "text": {
      "en": "The Snake suggests quiet observation and thoughtful deliberation.",
      "vi": "Tuổi Tỵ gợi sự quan sát lặng lẽ và nét trầm tư."
    }
  },
  {
    "id": "ngo",
    "en": "Horse",
    "vi": "Ngựa",
    "text": {
      "en": "The Horse suggests an energetic stride and a love of open space.",
      "vi": "Tuổi Ngọ gợi bước chân đầy năng lượng và niềm yêu thích khoảng trời rộng mở."
    }
  },
  {
    "id": "mui",
    "en": "Goat",
    "vi": "Dê",
    "text": {
      "en": "The Goat suggests gentleness and a fondness for creative touches.",
      "vi": "Tuổi Mùi gợi sự dịu dàng và niềm thích thú với những nét điểm xuyết sáng tạo."
    }
  },
  {
    "id": "than",
    "en": "Monkey",
    "vi": "Khỉ",
    "text": {
      "en": "The Monkey suggests quick wit and playful inventiveness.",
      "vi": "Tuổi Thân gợi sự lanh trí và óc sáng tạo tinh nghịch."
    }
  },
  {
    "id": "dau",
    "en": "Rooster",
    "vi": "Gà",
    "text": {
      "en": "The Rooster suggests spirited confidence and attention to the little things.",
      "vi": "Tuổi Dậu gợi sự tự tin rạng rỡ và nét chu đáo với những điều nhỏ nhặt."
    }
  },
  {
    "id": "tuat",
    "en": "Dog",
    "vi": "Chó",
    "text": {
      "en": "The Dog suggests loyalty and a generous welcome.",
      "vi": "Tuổi Tuất gợi sự thủy chung và lòng hiếu khách."
    }
  },
  {
    "id": "hoi",
    "en": "Pig",
    "vi": "Lợn",
    "text": {
      "en": "The Pig suggests warmth and a simple delight in good company.",
      "vi": "Tuổi Hợi gợi sự ấm áp và niềm vui giản dị khi có bạn bên cạnh."
    }
  }
] as const;

export const DISTANCE = [
  {
    "en": "On the wheel, both signs share the same starting point.",
    "vi": "Trên vòng hoàng đạo, hai cung chung một điểm xuất phát."
  },
  {
    "en": "The two signs are neighbours on the wheel, each with its own rhythm.",
    "vi": "Hai cung nằm cạnh nhau trên vòng hoàng đạo, mỗi cung có một nhịp riêng."
  },
  {
    "en": "Two steps apart, the signs suggest an easy exchange of ideas.",
    "vi": "Cách nhau hai cung, cặp này gợi một cuộc trao đổi ý tưởng thật tự nhiên."
  },
  {
    "en": "A quarter turn apart, the signs suggest two ways of approaching the same moment.",
    "vi": "Cách nhau một phần tư vòng, hai cung gợi hai cách đón nhận cùng một khoảnh khắc."
  },
  {
    "en": "Four steps apart, the signs share an element and echo each other on the wheel.",
    "vi": "Cách nhau bốn cung, hai cung cùng nguyên tố và tạo thành một nét tương đồng trên vòng hoàng đạo."
  },
  {
    "en": "Five steps apart, the signs make an offbeat pair with distinct rhythms.",
    "vi": "Cách nhau năm cung, cặp này có hai nhịp riêng tạo nên một sự kết hợp lạ tai."
  },
  {
    "en": "Across the wheel, the signs make a pair of opposite perspectives.",
    "vi": "Ở hai phía đối diện trên vòng hoàng đạo, hai cung gợi hai góc nhìn đối xứng."
  }
] as const;

export const ELEMENT_PAIRS = {
  "fire.fire": {
    "en": "Two Fire signs evoke the warmth of a shared spark.",
    "vi": "Hai cung Lửa gợi hơi ấm của một tia lửa chung."
  },
  "earth.earth": {
    "en": "Two Earth signs evoke the comfort of familiar ground.",
    "vi": "Hai cung Đất gợi cảm giác yên ổn trên nền đất thân quen."
  },
  "air.air": {
    "en": "Two Air signs evoke the lightness of ideas in motion.",
    "vi": "Hai cung Khí gợi nét nhẹ nhàng của những ý tưởng luôn chuyển động."
  },
  "water.water": {
    "en": "Two Water signs evoke a shared current of feeling.",
    "vi": "Hai cung Nước gợi một dòng cảm xúc chung."
  },
  "earth.fire": {
    "en": "Earth and Fire evoke the steady hearth and the flame it holds.",
    "vi": "Đất và Lửa gợi hình ảnh bếp vững chãi ôm lấy ngọn lửa."
  },
  "air.fire": {
    "en": "Air and Fire evoke a breeze carrying a spark.",
    "vi": "Khí và Lửa gợi làn gió mang theo một tia lửa."
  },
  "fire.water": {
    "en": "Fire and Water evoke the contrast of a flame and a cool stream.",
    "vi": "Lửa và Nước gợi sự tương phản giữa ngọn lửa và dòng suối mát."
  },
  "air.earth": {
    "en": "Air and Earth evoke an open breeze above a well-worn path.",
    "vi": "Khí và Đất gợi làn gió thoáng trên con đường quen."
  },
  "earth.water": {
    "en": "Earth and Water evoke rain soaking into a garden bed.",
    "vi": "Đất và Nước gợi mưa thấm vào luống vườn."
  },
  "air.water": {
    "en": "Air and Water evoke wind drawing ripples across a pond.",
    "vi": "Khí và Nước gợi gió vẽ những gợn sóng trên mặt ao."
  }
} as const;

export const BRANCH = {
  "tam_hop": {
    "en": "These two animals belong to the same tam hợp group, a folk image of easy harmony.",
    "vi": "Hai con giáp cùng nhóm tam hợp, gợi sự hòa điệu theo quan niệm dân gian."
  },
  "tu_hanh_xung": {
    "en": "These animals share a tứ hành xung group, a folk image of contrasting rhythms.",
    "vi": "Hai con giáp cùng nhóm tứ hành xung, gợi những nhịp điệu khác nhau theo quan niệm dân gian."
  },
  "neutral": {
    "en": "This pairing has room for its own story, with each animal bringing a different image.",
    "vi": "Cặp con giáp này có khoảng riêng cho câu chuyện của mình, với mỗi con giáp gợi một hình ảnh."
  },
  "same": {
    "en": "The same animal appears twice, like a familiar refrain in two voices.",
    "vi": "Cùng một con giáp xuất hiện hai lần, như một điệp khúc quen được cất lên bằng hai giọng."
  }
} as const;

export const MENH_PAIR = {
  "sinh": {
    "en": "In the folk cycle, {from} nourishes {to}.",
    "vi": "Theo vòng ngũ hành dân gian, {from} sinh {to}."
  },
  "khac": {
    "en": "In the folk cycle, {from} restrains {to}.",
    "vi": "Theo vòng ngũ hành dân gian, {from} khắc {to}."
  },
  "hoa": {
    "en": "Both mệnh share {from}, an image of two notes at the same pitch.",
    "vi": "Cả hai cùng mệnh {from}, như hai nốt nhạc cùng cao độ."
  }
} as const;

export const ELEMENT = { fire: { en: "Fire", vi: "Lửa" }, earth: { en: "Earth", vi: "Đất" }, air: { en: "Air", vi: "Khí" }, water: { en: "Water", vi: "Nước" } };
export const MODALITY = { cardinal: { en: "Cardinal", vi: "Tiên phong" }, fixed: { en: "Fixed", vi: "Kiên định" }, mutable: { en: "Mutable", vi: "Linh hoạt" } };
export const MENH: Record<Menh, { en: string; vi: string }> = {
  kim: { en: "Metal", vi: "Kim" }, moc: { en: "Wood", vi: "Mộc" }, thuy: { en: "Water", vi: "Thủy" }, hoa: { en: "Fire", vi: "Hỏa" }, tho: { en: "Earth", vi: "Thổ" },
};
const TITLE = {
  wheel: { en: "On the wheel", vi: "Trên vòng hoàng đạo" },
  elements: { en: "Elements together", vi: "Sự kết hợp nguyên tố" },
  branch: { en: "The animal pair", vi: "Cặp con giáp" },
  menhPair: { en: "Mệnh together", vi: "Sự kết hợp hai mệnh" },
  elementOf: { en: "{partner} · Element", vi: "{partner} · Nguyên tố" },
  menhOf: { en: "{partner} · Mệnh", vi: "{partner} · Mệnh" },
  elementLine: { en: "{sign} is a {element} sign with {mode} modality.", vi: "{sign} thuộc nguyên tố {element}, nhóm {mode}." },
  menhLine: { en: "{partner}’s mệnh is {element}.", vi: "Mệnh của {partner} là {element}." },
};
const fill = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k]);

export const wheelDistance = (a: number, b: number) => Math.min(Math.abs(a - b), 12 - Math.abs(a - b));
const TAM_HOP = [[8, 0, 4], [5, 9, 1], [2, 6, 10], [11, 3, 7]];
const XUNG = [[0, 6, 3, 9], [4, 10, 1, 7], [2, 8, 5, 11]];
export function branchRelation(a: number, b: number): keyof typeof BRANCH {
  if (a === b) return "same";
  if (TAM_HOP.some((g) => g.includes(a) && g.includes(b))) return "tam_hop";
  return XUNG.some((g) => g.includes(a) && g.includes(b)) ? "tu_hanh_xung" : "neutral";
}
const SINH: Record<Menh, Menh> = { moc: "hoa", hoa: "tho", tho: "kim", kim: "thuy", thuy: "moc" };
const KHAC: Record<Menh, Menh> = { moc: "tho", tho: "thuy", thuy: "hoa", hoa: "kim", kim: "moc" };
// Which of the two (0 or 1) nourishes or restrains the other; the same element is hòa.
export function menhRelation(a: Menh, b: Menh) {
  if (a === b) return { kind: "hoa" as const, from: 0, to: 1 };
  if (SINH[a] === b || SINH[b] === a) return { kind: "sinh" as const, from: SINH[a] === b ? 0 : 1, to: SINH[a] === b ? 1 : 0 };
  return { kind: "khac" as const, from: KHAC[a] === b ? 0 : 1, to: KHAC[a] === b ? 1 : 0 };
}

// The six tiles of REFERENCE.md: each partner's sign or animal, the pair relation, the element or mệnh pair, then each
// partner's element or mệnh. One partner gets their own two tiles; a hidden animal makes the whole reading Western.
export function reading(partners: Shown[], system: System, lang: Lang): Tile[] {
  const western = system === "western" || partners.some((p) => p.vn_year === null);
  const own = (p: Shown): Tile[] => {
    if (western) {
      const s = SIGNS[p.western_sign];
      return [
        { kind: "sign", title: `${p.label} · ${s[lang]}`, body: s.text[lang] },
        { kind: "element", title: fill(TITLE.elementOf[lang], { partner: p.label }), body: fill(TITLE.elementLine[lang], { sign: s[lang], element: ELEMENT[s.element][lang], mode: MODALITY[s.modality][lang] }) },
      ];
    }
    const a = ANIMALS[p.vn_year! % 12];
    return [
      { kind: "animal", title: `${p.label} · ${a[lang]}`, body: a.text[lang] },
      { kind: "menh", title: fill(TITLE.menhOf[lang], { partner: p.label }), body: fill(TITLE.menhLine[lang], { partner: p.label, element: MENH[menh(p.vn_year!)][lang] }) },
    ];
  };
  if (partners.length < 2) return partners.flatMap(own);
  const [a, b] = partners;
  const [ta, tb] = [own(a), own(b)];
  let pair: Tile[];
  if (western) {
    const key = [SIGNS[a.western_sign].element, SIGNS[b.western_sign].element].sort().join(".") as keyof typeof ELEMENT_PAIRS;
    pair = [
      { kind: "distance", title: TITLE.wheel[lang], body: DISTANCE[wheelDistance(a.western_sign, b.western_sign)][lang] },
      { kind: "elements", title: TITLE.elements[lang], body: ELEMENT_PAIRS[key][lang] },
    ];
  } else {
    const m = [menh(a.vn_year!), menh(b.vn_year!)];
    const r = menhRelation(m[0], m[1]);
    pair = [
      { kind: "branch", title: TITLE.branch[lang], body: BRANCH[branchRelation(a.vn_year! % 12, b.vn_year! % 12)][lang] },
      { kind: "menh_pair", title: TITLE.menhPair[lang], body: fill(MENH_PAIR[r.kind][lang], { from: MENH[m[r.from]][lang], to: MENH[m[r.to]][lang] }) },
    ];
  }
  return [ta[0], tb[0], ...pair, ta[1], tb[1]];
}
