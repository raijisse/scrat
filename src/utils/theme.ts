export type Theme = "halo" | "geek";

const LEGACY_TO_NEW: Record<string, Theme> = {
  midnight: "geek",
  charcoal: "geek",
  glacier: "geek",
  ink: "halo",
  tundra: "halo",
  geek: "geek",
  halo: "halo",
};

export const STORAGE_KEY = "scrat-theme";

export function migrateLegacyTheme(stored: string | null): Theme {
  if (!stored) return "halo";
  return LEGACY_TO_NEW[stored] ?? "halo";
}

export function getStoredTheme(): Theme {
  if (typeof localStorage === "undefined") return "halo";
  const raw = localStorage.getItem(STORAGE_KEY);
  const resolved = migrateLegacyTheme(raw);
  if (raw !== resolved) {
    localStorage.setItem(STORAGE_KEY, resolved);
  }
  return resolved;
}

export function setStoredTheme(theme: Theme): void {
  localStorage.setItem(STORAGE_KEY, theme);
  document.documentElement.setAttribute("data-theme", theme);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
}
