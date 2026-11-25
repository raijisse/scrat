import { useSyncExternalStore } from "react";

/** Thème APPLIQUÉ (valeur de data-theme) : clair ou sombre. */
export type Theme = "halo" | "geek";
/** Ce que l'utilisateur a CHOISI : un thème, ou « auto » qui suit le système. */
export type ThemeChoice = Theme | "auto";

const LEGACY_TO_NEW: Record<string, ThemeChoice> = {
  midnight: "geek",
  charcoal: "geek",
  glacier: "geek",
  ink: "halo",
  tundra: "halo",
  geek: "geek",
  halo: "halo",
  auto: "auto",
};

export const STORAGE_KEY = "scrat-theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Sans choix enregistré (ou valeur inconnue) : « auto ». Un appareil neuf suit
 *  le système, comme l'écran de connexion qui le précède. */
export function migrateLegacyTheme(stored: string | null): ThemeChoice {
  if (!stored) return "auto";
  return LEGACY_TO_NEW[stored] ?? "auto";
}

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): Theme {
  if (choice === "auto") return prefersDark ? "geek" : "halo";
  return choice;
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia?.(DARK_QUERY).matches ?? false;
  } catch {
    return false;
  }
}

/** Choix enregistré. Une ancienne valeur est réécrite ; l'absence de choix ne
 *  l'est PAS : « auto » doit rester le défaut tant que rien n'a été choisi. */
export function getStoredTheme(): ThemeChoice {
  if (typeof localStorage === "undefined") return "auto";
  let raw: string | null = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch { return "auto"; }
  const resolved = migrateLegacyTheme(raw);
  if (raw && raw !== resolved) {
    try { localStorage.setItem(STORAGE_KEY, resolved); } catch { /* stockage indisponible */ }
  }
  return resolved;
}

export function setStoredTheme(choice: ThemeChoice): void {
  localStorage.setItem(STORAGE_KEY, choice);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Choix courant (stable primitive so useSyncExternalStore is happy). */
export function getThemeChoice(): ThemeChoice {
  return getStoredTheme();
}

/** Thème appliqué : le choix, ou celui du système en « auto ». */
export function getTheme(): Theme {
  return resolveTheme(getStoredTheme(), systemPrefersDark());
}

export function setTheme(next: ThemeChoice): void {
  setStoredTheme(next);
  applyTheme(getTheme());
  notify();
}

/** Posé quand l'appareil a quitté le thème hérité d'avant « Auto ». */
export const AUTO_RESET_KEY = "scrat-theme-auto";

/**
 * Avant « Auto », chaque appareil enregistrait d'office un thème : ce n'était
 * pas un choix. Une seule fois par appareil, on l'oublie, et l'app suit le
 * système. Un thème choisi ensuite est respecté.
 */
function forgetInheritedTheme(): void {
  try {
    if (localStorage.getItem(AUTO_RESET_KEY)) return;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.setItem(AUTO_RESET_KEY, "1");
  } catch { /* stockage indisponible */ }
}

// Un seul écouteur du réglage système à la fois : initTheme peut être rappelé
// (écran de connexion puis app, tests) sans en empiler.
let detachSystem: (() => void) | null = null;

/**
 * Pose le thème avant le premier rendu et, en « auto », le fait suivre le
 * système EN DIRECT : un iPhone qui passe en sombre le soir change l'app ouverte
 * sans rechargement. Lecture seule : rien n'est enregistré sans choix.
 */
export function initTheme(): void {
  forgetInheritedTheme();
  applyTheme(getTheme());
  detachSystem?.();
  detachSystem = null;
  let mql: MediaQueryList | undefined;
  try { mql = window.matchMedia?.(DARK_QUERY); } catch { /* pas de matchMedia */ }
  if (!mql?.addEventListener) return;
  const onChange = () => {
    if (getStoredTheme() !== "auto") return;
    applyTheme(getTheme());
    notify();
  };
  mql.addEventListener("change", onChange);
  detachSystem = () => mql!.removeEventListener("change", onChange);
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Thème appliqué, partagé : chaque consommateur se met à jour quand il change
 *  (choix de l'utilisateur ou, en « auto », bascule du système). */
export function useTheme(): [Theme, (t: ThemeChoice) => void] {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  return [theme, setTheme];
}

/** Choix de l'utilisateur (Clair / Sombre / Auto), pour les contrôles de thème. */
export function useThemeChoice(): [ThemeChoice, (t: ThemeChoice) => void] {
  const choice = useSyncExternalStore(subscribeTheme, getThemeChoice, getThemeChoice);
  return [choice, setTheme];
}
