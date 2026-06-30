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
  /** min(daysSince) sur tous les comptes = entry la plus récente, null si aucune. */
  lastReviewDaysSince: number | null;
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

export function computeReviewState(
  accounts: Account[],
  entries: Entry[],
  positions: { account_id: string }[],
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
      hasLivePositions: positions.some((p) => p.account_id === a.id),
    };
  });

  const rank = (d: number | null) => (d === null ? Infinity : d);
  const manual = recencies
    .filter((r) => !r.hasLivePositions)
    .sort((a, b) => rank(b.daysSince) - rank(a.daysSince)); // plus ancien (et null) d'abord
  const live = recencies
    .filter((r) => r.hasLivePositions)
    .sort((a, b) => a.accountId.localeCompare(b.accountId));

  const allDays = recencies.map((r) => r.daysSince).filter((d): d is number => d !== null);
  const lastReviewDaysSince = allDays.length ? Math.min(...allDays) : null;

  return {
    perAccount: [...manual, ...live],
    lastReviewDaysSince,
    staleForNudge: lastReviewDaysSince !== null && lastReviewDaysSince >= REVIEW_THRESHOLD_DAYS,
  };
}
