import type { Account, Entry } from "../types";

export const REVIEW_THRESHOLD_DAYS = 30;

export interface AccountRecency {
  accountId: string;
  /** YYYY-MM-DD de la dernière Entry, null si aucune. */
  lastEntryDate: string | null;
  /** Jours écoulés depuis `lastEntryDate` vs `now`, null si aucune entry. */
  daysSince: number | null;
  /** true si au moins une position est rattachée (valeur live). */
  hasLivePositions: boolean;
}

export interface ReviewState {
  /** Comptes MANUELS d'abord (le plus ancien d'abord, jamais-saisi en tête),
   *  puis comptes à positions live (rangés après, ordre alphabétique). */
  perAccount: AccountRecency[];
  /** Ancienneté du relevé MANUEL le plus ancien (comptes sans positions) :
   *  c'est lui qui déclenche le rappel. null si aucun compte manuel saisi. */
  lastReviewDaysSince: number | null;
  /** Comptes manuels dont le relevé dépasse REVIEW_THRESHOLD_DAYS. */
  staleCount: number;
  staleForNudge: boolean;
}

/** Jours pleins entre une date ISO (YYYY-MM-DD) et `now`, en heure locale. */
export function daysSinceDate(dateStr: string, now: Date): number {
  const then = new Date(`${dateStr}T00:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.floor((today.getTime() - then.getTime()) / 86_400_000));
}

/** Durée humaine pour days >= 1 (les cas 0/null sont gérés par l'appelant). */
export function formatAgo(days: number): string {
  if (days < 7) return `${days} jour${days > 1 ? "s" : ""}`;
  if (days < 31) {
    const w = Math.round(days / 7);
    return `${w} semaine${w > 1 ? "s" : ""}`;
  }
  const m = Math.round(days / 30);
  return `${m} mois`;
}

/**
 * « Dernier point » — UNE définition pour l'accueil (phrase récit « Depuis ton
 * point du … », carte « Dernier point le … ») et le point (intro, récap) : la
 * saisie la plus récente, compte ou bien, AVANT le 1er du mois de `today`.
 * Le point est mensuel : un solde isolé saisi ce mois-ci (le 9 nov.) n'est
 * pas « un point », et une fois le point du mois fait, la phrase récit
 * raconte ce qu'il a changé depuis le précédent. null sans saisie antérieure.
 */
export function lastPointDate(entries: { date: string }[], updates: { date: string }[], today: string): string | null {
  const monthStart = `${today.slice(0, 8)}01`;
  let best: string | null = null;
  for (const { date } of [...entries, ...updates]) {
    if (date < monthStart && (best === null || date > best)) best = date;
  }
  return best;
}

export function computeReviewState(
  accounts: Account[],
  entries: Entry[],
  positions: { account_id: string; shares?: number }[],
  now: Date,
): ReviewState {
  const recencies: AccountRecency[] = accounts.map((a) => {
    // Tri chronologique explicite (les dates sont des chaînes ISO YYYY-MM-DD).
    const dates = entries.filter((e) => e.account_id === a.id).map((e) => e.date).sort((x, y) => x.localeCompare(y));
    const lastEntryDate = dates.length ? dates[dates.length - 1] : null;
    return {
      accountId: a.id,
      lastEntryDate,
      daysSince: lastEntryDate ? daysSinceDate(lastEntryDate, now) : null,
      // Une ligne vendue (0 part) ne rend pas le compte « live ».
      hasLivePositions: positions.some((p) => p.account_id === a.id && (p.shares ?? 1) > 0),
    };
  });

  const rank = (d: number | null) => (d === null ? Infinity : d);
  const manual = recencies
    .filter((r) => !r.hasLivePositions)
    .sort((a, b) => rank(b.daysSince) - rank(a.daysSince)); // plus ancien (et null) d'abord
  const live = recencies
    .filter((r) => r.hasLivePositions)
    .sort((a, b) => a.accountId.localeCompare(b.accountId));

  // Un compte manuel périmé compte même si un autre vient d'être saisi
  // (calc07) : l'ancienne règle prenait le min sur TOUS les comptes, si bien
  // qu'un PEA saisi avant-hier masquait un PER à 164 jours.
  const manualDays = manual.map((r) => r.daysSince).filter((d): d is number => d !== null);
  const lastReviewDaysSince = manualDays.length ? Math.max(...manualDays) : null;
  const staleCount = manualDays.filter((d) => d >= REVIEW_THRESHOLD_DAYS).length;

  return {
    perAccount: [...manual, ...live],
    lastReviewDaysSince,
    staleCount,
    staleForNudge: staleCount > 0,
  };
}
