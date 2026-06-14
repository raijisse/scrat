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
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
}

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

/** Current theme (reads localStorage; stable primitive so useSyncExternalStore is happy). */
export function getTheme(): Theme {
  return getStoredTheme();
}

export function setTheme(next: Theme): void {
  setStoredTheme(next);
  applyTheme(next);
  listeners.forEach((l) => l());
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Shared theme state — every consumer re-renders when the theme changes anywhere. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  return [theme, setTheme];
}
