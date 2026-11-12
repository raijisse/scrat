import { useSyncExternalStore } from "react";
import { invoke } from "../invoke-adapter";

/**
 * Qui regarde : le propriétaire (code d'accès), ou un lien de partage en
 * lecture seule limité à un profil ou à un foyer (GET /api/whoami). Module
 * global comme offline.ts, pour que useReadOnly() marche hors provider.
 */
export interface Access {
  owner: boolean;
  /** Profils visibles ; null = tous (propriétaire, ou lien d'avant le périmètre). */
  profileIds: string[] | null;
  /** Lien « foyer » : le foyer partagé. */
  householdId: string | null;
}

export const OWNER_ACCESS: Access = { owner: true, profileIds: null, householdId: null };

/** Réponse de whoami → Access. Absente ou illisible (serveur d'avant la
 *  route, harnais) : propriétaire, comme avant. */
export function parseWhoami(raw: unknown): Access {
  if (!raw || typeof raw !== "object") return OWNER_ACCESS;
  const r = raw as Record<string, unknown>;
  if (r.owner !== false) return OWNER_ACCESS;
  const ids = Array.isArray(r.profile_ids) ? r.profile_ids.filter((x): x is string => typeof x === "string") : null;
  return { owner: false, profileIds: ids, householdId: typeof r.household_id === "string" ? r.household_id : null };
}

let _access: Access = OWNER_ACCESS;
const subscribers = new Set<() => void>();

export function getAccess(): Access {
  return _access;
}

export function setAccess(next: Access): void {
  if (JSON.stringify(next) === JSON.stringify(_access)) return;
  _access = next;
  subscribers.forEach((cb) => cb());
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

export function useAccess(): Access {
  return useSyncExternalStore(subscribe, getAccess, () => OWNER_ACCESS);
}

/** Vrai pour un lien de partage : tout est en lecture seule. */
export function useIsReader(): boolean {
  return !useAccess().owner;
}

/** Relit l'accès. Un échec réseau garde le dernier connu (hors ligne). */
export async function loadAccess(): Promise<void> {
  try {
    setAccess(parseWhoami(await invoke<unknown>("whoami")));
  } catch {
    // injoignable : on garde l'accès connu (propriétaire au démarrage)
  }
}
