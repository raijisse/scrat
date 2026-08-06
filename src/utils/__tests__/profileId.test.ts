import { describe, it, expect } from "vitest";
import { slugify, uniqueProfileId, nextProfileColor } from "../profileId";

describe("slugify", () => {
  it("lowercases and strips accents", () => {
    expect(slugify("Eva Rauzy")).toBe("eva-rauzy");
  });

  it("collapses runs of non-alphanumeric characters to a single dash", () => {
    expect(slugify("Jean-Pierre O'Neil")).toBe("jean-pierre-o-neil");
  });

  it("trims leading/trailing dashes", () => {
    expect(slugify("  Éva!!  ")).toBe("eva");
  });

  it("falls back to 'profil' when nothing alphanumeric survives", () => {
    expect(slugify("!!!")).toBe("profil");
    expect(slugify("")).toBe("profil");
  });
});

describe("uniqueProfileId", () => {
  it("returns the plain slug when there is no collision", () => {
    expect(uniqueProfileId("Eva", ["regis"])).toBe("eva");
  });

  it("suffixes -2 on a first collision", () => {
    expect(uniqueProfileId("Eva", ["regis", "eva"])).toBe("eva-2");
  });

  it("keeps incrementing the suffix until unique", () => {
    expect(uniqueProfileId("Eva", ["eva", "eva-2", "eva-3"])).toBe("eva-4");
  });
});

describe("nextProfileColor", () => {
  it("returns a distinct color per index and wraps around the palette", () => {
    const first = nextProfileColor(0);
    const second = nextProfileColor(1);
    expect(first).not.toBe(second);
    // Palette has 6 entries — index 6 wraps back to index 0's color.
    expect(nextProfileColor(6)).toBe(first);
  });
});
