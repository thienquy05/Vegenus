// The Zodiac name tables, free of the astronomy library so the browser can use them (Z1, Z2). Signs 0 Aries … 11 Pisces;
// a sexagenary index i has stem CAN[i % 10] and branch CHI[i % 12] (0 Giáp Tý … 59 Quý Hợi).
export const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"] as const;
export const CHI = ["Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"] as const;
export type Menh = "kim" | "moc" | "thuy" | "hoa" | "tho";
// Nạp âm: one element per pair of the sixty (research §2).
const NAP_AM = "kim hoa moc tho kim hoa thuy tho kim moc thuy tho hoa moc thuy kim hoa moc tho kim hoa thuy tho kim moc thuy tho hoa moc thuy".split(" ") as Menh[];
export const menh = (index: number) => NAP_AM[Math.floor(index / 2)];
export const canChi = (index: number) => `${CAN[index % 10]} ${CHI[index % 12]}`;
