import { describe, it, expect } from "vitest";
import { migrateLegacyTheme, type Theme } from "../theme";

describe("migrateLegacyTheme", () => {
  it("maps midnight/charcoal/glacier to geek", () => {
    expect(migrateLegacyTheme("midnight")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("charcoal")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("glacier")).toBe<Theme>("geek");
  });

  it("maps ink/tundra to halo", () => {
    expect(migrateLegacyTheme("ink")).toBe<Theme>("halo");
    expect(migrateLegacyTheme("tundra")).toBe<Theme>("halo");
  });

  it("preserves new theme values", () => {
    expect(migrateLegacyTheme("geek")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("halo")).toBe<Theme>("halo");
  });

  it("defaults to halo for null/unknown", () => {
    expect(migrateLegacyTheme(null)).toBe<Theme>("halo");
    expect(migrateLegacyTheme("")).toBe<Theme>("halo");
    expect(migrateLegacyTheme("nonsense")).toBe<Theme>("halo");
  });
});
