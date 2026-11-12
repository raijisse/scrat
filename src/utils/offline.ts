import { useSyncExternalStore } from "react";
import { useMergedView } from "./scopeStore";
import { useIsReader } from "./access";

/** Global "Mac unreachable → read-only" flag. Set by the iOS invoke layer
 *  (src/ios-invoke.ts) on network failure, cleared on the next successful
 *  network call. The web/desktop paths never set it. */
let _offline = false;
const subscribers = new Set<() => void>();

export function getOffline(): boolean {
  return _offline;
}

export function setOffline(value: boolean): void {
  if (value === _offline) return;
  _offline = value;
  subscribers.forEach((cb) => cb());
}

export function subscribeOffline(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

/** React hook: re-renders when the offline flag flips. */
export function useOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, getOffline, () => false);
}

/** Lecture seule : offline, lien de partage, OU périmètre foyer (données
 *  fusionnées, ids préfixés : une écriture partirait vers un compte inconnu
 *  du serveur). Point de passage des anciens boutons d'ajout / édition ; le
 *  nouveau code passe par useWriteProfile() (ScopeContext), qui propose
 *  « Choisir le profil ». */
export function useReadOnly(): boolean {
  const offline = useOffline();
  const merged = useMergedView();
  const reader = useIsReader();
  return offline || merged || reader;
}

/** Aucune écriture possible, quel que soit le profil : hors ligne, ou lien
 *  de partage (lecture seule). Le foyer, lui, propose « Choisir le profil ». */
export function useWritesLocked(): boolean {
  const offline = useOffline();
  const reader = useIsReader();
  return offline || reader;
}
