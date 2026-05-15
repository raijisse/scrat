import type { Account, AccountProjection } from "../types";

function progressPct(account: Account, projs: AccountProjection[]): number {
  const proj = projs.find((p) => p.account_id === account.id);
  if (!proj || proj.target <= 0) return Number.POSITIVE_INFINITY;
  return (proj.current_balance / proj.target) * 100;
}

export function sortAccountsByProgressAsc(
  accounts: Account[],
  projections: AccountProjection[],
): Account[] {
  return [...accounts].sort((a, b) => {
    return progressPct(a, projections) - progressPct(b, projections);
  });
}

/**
 * Partition accounts into active (not 100%) and completed (>= 100%) buckets.
 * Preserves the input order within each bucket. Callers that want a specific
 * ordering (e.g. % asc for the active bucket) should pre- or post-sort using
 * sortAccountsByProgressAsc.
 */
export function partitionAccountsByCompletion(
  accounts: Account[],
  projections: AccountProjection[],
): { active: Account[]; completed: Account[] } {
  const active: Account[] = [];
  const completed: Account[] = [];
  for (const account of accounts) {
    const proj = projections.find((p) => p.account_id === account.id);
    if (proj && proj.target > 0 && proj.current_balance / proj.target >= 1) {
      completed.push(account);
    } else {
      active.push(account);
    }
  }
  return { active, completed };
}
