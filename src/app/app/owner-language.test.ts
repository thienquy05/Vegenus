import { describe, expect, it } from "vitest";
import { ownerLanguage, ownerLanguageCookie } from "./owner-language";

describe("owner language", () => {
  it("prefers the persisted switch choice on the next server render", () => {
    const cookie = ownerLanguageCookie("vi", true);
    expect(cookie).toBe("vegenus_owner_language=vi; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    expect(ownerLanguage(cookie.split("=")[1].split(";")[0], "en-US,vi;q=0.9")).toBe("vi");
  });

  it("picks the first supported language tag, including regional variants", () => {
    expect(ownerLanguage(undefined, "fr, en-US;q=0.8, vi;q=0.7")).toBe("en");
    expect(ownerLanguage("fr", "VI-VN, en;q=0.8")).toBe("vi");
    expect(ownerLanguage(undefined, "en;q=0, fr")).toBe("vi");
    expect(ownerLanguage(undefined, null)).toBe("vi");
  });

  it("follows the q weights, not only the list order (review, T4.8)", () => {
    expect(ownerLanguage(undefined, "en;q=0.1, vi;q=0.9")).toBe("vi");
    expect(ownerLanguage(undefined, "vi;q=0.5, en")).toBe("en");
    expect(ownerLanguage(undefined, "en-GB;q=0.8, vi-VN;q=0.8")).toBe("en"); // a tie keeps the list order
  });
});
