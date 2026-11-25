import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  migrateLegacyTheme, getStoredTheme, setStoredTheme, resolveTheme, initTheme,
  setTheme, getTheme, getThemeChoice, STORAGE_KEY, AUTO_RESET_KEY, type Theme, type ThemeChoice,
} from "../theme";

/** matchMedia contrôlable : `dark` bascule le réglage du système et prévient
 *  les écouteurs, comme le fait un iPhone qui passe en mode sombre le soir. */
function fakeSystem(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    get matches() { return query.includes("dark") ? dark : false; },
    media: query,
    onchange: null,
    addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) {
      dark = next;
      listeners.forEach((l) => l({ matches: next }));
    },
    restore() { window.matchMedia = original; },
  };
}

describe("migrateLegacyTheme", () => {
  it("maps midnight/charcoal/glacier to geek", () => {
    expect(migrateLegacyTheme("midnight")).toBe<ThemeChoice>("geek");
    expect(migrateLegacyTheme("charcoal")).toBe<ThemeChoice>("geek");
    expect(migrateLegacyTheme("glacier")).toBe<ThemeChoice>("geek");
  });

  it("maps ink/tundra to halo", () => {
    expect(migrateLegacyTheme("ink")).toBe<ThemeChoice>("halo");
    expect(migrateLegacyTheme("tundra")).toBe<ThemeChoice>("halo");
  });

  it("preserves current values, auto included", () => {
    expect(migrateLegacyTheme("geek")).toBe<ThemeChoice>("geek");
    expect(migrateLegacyTheme("halo")).toBe<ThemeChoice>("halo");
    expect(migrateLegacyTheme("auto")).toBe<ThemeChoice>("auto");
  });

  // Un appareil sans choix suit le système : c'est ce que fait déjà l'écran de
  // connexion, et l'app ne doit plus repasser en clair juste après.
  it("defaults to auto for null/unknown", () => {
    expect(migrateLegacyTheme(null)).toBe<ThemeChoice>("auto");
    expect(migrateLegacyTheme("")).toBe<ThemeChoice>("auto");
    expect(migrateLegacyTheme("nonsense")).toBe<ThemeChoice>("auto");
  });
});

describe("resolveTheme", () => {
  it("un choix explicite l'emporte sur le système", () => {
    expect(resolveTheme("geek", false)).toBe<Theme>("geek");
    expect(resolveTheme("halo", true)).toBe<Theme>("halo");
  });

  it("auto suit le réglage clair/sombre du système", () => {
    expect(resolveTheme("auto", true)).toBe<Theme>("geek");
    expect(resolveTheme("auto", false)).toBe<Theme>("halo");
  });
});

// L'écran de connexion (premier écran d'une installation neuve) et l'app
// lisent la même chose : le choix enregistré, sinon le système.
describe("thème d'un appareil (connexion comme app)", () => {
  const themeFor = (stored: string | null, dark: boolean) => resolveTheme(migrateLegacyTheme(stored), dark);

  it("suit le thème déjà choisi dans l'app", () => {
    expect(themeFor("geek", false)).toBe<Theme>("geek");
    expect(themeFor("halo", true)).toBe<Theme>("halo");
  });

  it("sans choix enregistré, suit le réglage clair/sombre du système", () => {
    expect(themeFor(null, true)).toBe<Theme>("geek");
    expect(themeFor(null, false)).toBe<Theme>("halo");
  });
});

describe("getStoredTheme", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns 'auto' when nothing is stored, without writing it", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem");
    expect(getStoredTheme()).toBe<ThemeChoice>("auto");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("returns the stored choice when it is already a current value", () => {
    localStorage.setItem(STORAGE_KEY, "geek");
    expect(getStoredTheme()).toBe<ThemeChoice>("geek");
    localStorage.setItem(STORAGE_KEY, "auto");
    expect(getStoredTheme()).toBe<ThemeChoice>("auto");
  });

  it("migrates a legacy value and writes it back to storage", () => {
    localStorage.setItem(STORAGE_KEY, "midnight");
    expect(getStoredTheme()).toBe<ThemeChoice>("geek");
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

  it("writes the choice to localStorage", () => {
    setStoredTheme("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    setStoredTheme("auto");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("auto");
  });

  it("does NOT touch the document data-theme attribute", () => {
    setStoredTheme("geek");
    expect(document.documentElement.getAttribute("data-theme")).toBeNull();
  });
});

describe("theme store", () => {
  let sys: ReturnType<typeof fakeSystem>;
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    sys = fakeSystem(false);
  });
  afterEach(() => sys.restore());

  it("setTheme persists, applies data-theme, and getTheme reflects it", () => {
    setTheme("geek");
    expect(getTheme()).toBe("geek");
    expect(getThemeChoice()).toBe("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    setTheme("halo");
    expect(getTheme()).toBe("halo");
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });

  it("setTheme('auto') applique le thème du système et retient « auto »", () => {
    sys.set(true);
    setTheme("auto");
    expect(getThemeChoice()).toBe("auto");
    expect(getTheme()).toBe("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("auto");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
  });

  it("initTheme : un appareil sans choix prend le thème du système", () => {
    sys.set(true);
    initTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("initTheme : un choix enregistré reste respecté, quel que soit le système", () => {
    localStorage.setItem(AUTO_RESET_KEY, "1");
    localStorage.setItem(STORAGE_KEY, "halo");
    sys.set(true);
    initTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });

  it("initTheme : le thème enregistré d'office avant « Auto » est oublié, une seule fois", () => {
    localStorage.setItem(STORAGE_KEY, "ink");
    sys.set(true);
    initTheme();
    expect(getThemeChoice()).toBe("auto");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    // Choisi ensuite : il tient, même après un nouveau lancement.
    setTheme("halo");
    initTheme();
    expect(getThemeChoice()).toBe("halo");
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });

  it("en auto, suit le système en direct", () => {
    initTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
    sys.set(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    expect(getTheme()).toBe("geek");
    sys.set(false);
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });

  it("un choix explicite ne bouge plus quand le système change", () => {
    initTheme();
    setTheme("halo");
    sys.set(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });
});
