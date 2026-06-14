import { describe, it, expect, beforeEach, vi } from "vitest";
import { migrateLegacyTheme, getStoredTheme, setStoredTheme, STORAGE_KEY, type Theme } from "../theme";
import { setTheme, getTheme } from "../theme";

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

describe("getStoredTheme", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns 'halo' when nothing is stored", () => {
    expect(getStoredTheme()).toBe<Theme>("halo");
  });

  it("returns the stored theme when it is already a new value", () => {
    localStorage.setItem(STORAGE_KEY, "geek");
    expect(getStoredTheme()).toBe<Theme>("geek");
  });

  it("migrates a legacy value and writes it back to storage", () => {
    localStorage.setItem(STORAGE_KEY, "midnight");
    expect(getStoredTheme()).toBe<Theme>("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("does not rewrite storage when the value already matches", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    const spy = vi.spyOn(Storage.prototype, "setItem");
    getStoredTheme();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("setStoredTheme", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("writes the theme to localStorage", () => {
    setStoredTheme("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("does NOT touch the document data-theme attribute", () => {
    setStoredTheme("geek");
    expect(document.documentElement.getAttribute("data-theme")).toBeNull();
  });
});

describe("theme store", () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-theme"); });

  it("setTheme persists, applies data-theme, and getTheme reflects it", () => {
    setTheme("geek");
    expect(getTheme()).toBe("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    setTheme("halo");
    expect(getTheme()).toBe("halo");
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });
});
