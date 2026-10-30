import { useSyncExternalStore } from "react";

/** Profils cochés EN PLUS du profil courant pour la vue cumulée (le courant en
 *  fait toujours partie, il n'est jamais stocké ici). Store module-level calqué
 *  sur `offline.ts`, mémorisé par appareil sous `scrat.cumul.extra`. */
const KEY = "scrat.cumul.extra";

function readStored(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((x): x is string => typeof x === "string"))] : [];
  } catch {
    return [];
  }
}

let _extras: string[] = readStored();
const subscribers = new Set<() => void>();

export function getExtraProfiles(): string[] {
  return _extras;
}

export function setExtraProfiles(ids: string[]): void {
  _extras = [...new Set(ids)];
  try {
    localStorage.setItem(KEY, JSON.stringify(_extras));
  } catch {
    // stockage indisponible (navigation privée, quota) : l'état mémoire suffit
  }
  subscribers.forEach((cb) => cb());
}

export function subscribeCumul(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

const EMPTY: string[] = [];

/** React hook : re-rend quand la sélection change. */
export function useExtraProfiles(): string[] {
  return useSyncExternalStore(subscribeCumul, getExtraProfiles, () => EMPTY);
}

/** Vrai dès qu'au moins un profil est coché en plus du courant. Les ids
 *  inconnus / égaux au courant sont purgés par AppDataContext une fois les
 *  profils chargés. */
export function useIsCumul(): boolean {
  return useExtraProfiles().length > 0;
}
