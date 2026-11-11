import { useSyncExternalStore } from "react";

/** Périmètre de vue : le foyer (profils déclarants fusionnés, ids préfixés
 *  `<profil>:<id>`) ou un seul profil (ids bruts). Remplace le cumul ⌘-clic. */
export type Scope = { kind: "foyer"; householdId: string } | { kind: "profile"; id: string };

export const SCOPE_KEY = "scrat.scope";

function isScope(v: unknown): v is Scope {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (s.kind === "foyer" && typeof s.householdId === "string")
    || (s.kind === "profile" && typeof s.id === "string" && s.id !== "");
}

/** Choix mémorisé par appareil ; null = jamais choisi (→ périmètre par défaut).
 *  Stockage indisponible ou valeur corrompue : null, sans lever. */
export function readStoredScope(): Scope | null {
  try {
    const raw = localStorage.getItem(SCOPE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isScope(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeStoredScope(scope: Scope | null): void {
  try {
    if (scope) localStorage.setItem(SCOPE_KEY, JSON.stringify(scope));
    else localStorage.removeItem(SCOPE_KEY);
  } catch {
    // navigation privée, quota : le choix vit en mémoire pour la session
  }
}

/** Périmètre des données APPLIQUÉES (pas celui demandé) : posé par
 *  AppDataContext au moment où il applique un chargement. Module-level comme
 *  offline.ts, pour que useReadOnly() marche hors provider (tests de pages). */
let _applied: Scope | null = null;
const subscribers = new Set<() => void>();

export function getAppliedScope(): Scope | null {
  return _applied;
}

export function setAppliedScope(scope: Scope | null): void {
  const same = scope === _applied
    || (scope != null && _applied != null && JSON.stringify(scope) === JSON.stringify(_applied));
  if (same) return;
  _applied = scope;
  subscribers.forEach((cb) => cb());
}

export function subscribeAppliedScope(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

export function useAppliedScope(): Scope | null {
  return useSyncExternalStore(subscribeAppliedScope, getAppliedScope, () => null);
}

/** Vrai quand les données affichées sont la fusion du foyer (ids préfixés). */
export function useMergedView(): boolean {
  return useAppliedScope()?.kind === "foyer";
}
