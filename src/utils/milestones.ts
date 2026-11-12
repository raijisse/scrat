/**
 * Jalons d'objectif (25 / 50 / 75 / 100 %) : un toast quand une saisie fait
 * franchir un seuil. Le dernier pourcentage vu est mémorisé PAR PROFIL (calc16) :
 * les ids par défaut (livret-a, pea…) sont les mêmes dans chaque profil, et une
 * clé commune faisait servir le pourcentage d'Eva de référence à Régis.
 */
export const MILESTONES = [100, 75, 50, 25];

export function milestoneKey(profileId: string, accountId: string): string {
  return `scrat-milestone-${profileId}-${accountId}`;
}

/** Le plus haut seuil franchi entre `last` et `next`, sinon null. Sans
 *  mémoire (`last` null : nouveau profil, ou ancienne clé commune), on
 *  n'invente pas de franchissement. */
export function crossedMilestone(last: number | null, next: number): number | null {
  if (last === null || !Number.isFinite(next)) return null;
  return MILESTONES.find((t) => last < t && next >= t) ?? null;
}

/** Lit l'ancien pourcentage, mémorise le nouveau, renvoie le seuil franchi. */
export function recordMilestone(profileId: string, accountId: string, pct: number, store: Storage | undefined = globalThis.localStorage): number | null {
  const key = milestoneKey(profileId, accountId);
  let last: number | null = null;
  try {
    const raw = store?.getItem(key);
    last = raw == null ? null : parseFloat(raw);
    if (last !== null && !Number.isFinite(last)) last = null;
    store?.setItem(key, String(pct));
  } catch {
    /* stockage indisponible : pas de toast */
  }
  return crossedMilestone(last, pct);
}
