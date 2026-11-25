import type { Account, EnvelopeType, Entry } from "../types";

/** Assurance-vie et PER : la part en euros du contrat est son fonds euros. */
export function hasEuroFund(envelope: EnvelopeType | undefined): boolean {
  return envelope === "assurance_vie" || envelope === "per";
}

/**
 * Libellé de la part en espèces d'un compte à lignes : « Fonds euros » sur une
 * assurance-vie ou un PER, « Liquidités » ailleurs. `lower` : dans une phrase.
 */
export function cashLabel(envelope: EnvelopeType | undefined, { lower = false }: { lower?: boolean } = {}): string {
  const label = hasEuroFund(envelope) ? "Fonds euros" : "Liquidités";
  return lower ? label.toLowerCase() : label;
}

/** Cash balance of an account = its latest entry balance, else initial_balance.
 *  Same-date entries: the last one in the array wins (insertion order — an edit keeps
 *  its slot), exactly like the server's latest_balance and history curve. Tie-breaking
 *  on `modified_at` made an edited older entry overtake the newer one on this screen only. */
export function lastCash(accountId: string, entries: Entry[], accounts: Account[]): number {
  // Array.prototype.sort is stable: same-date entries keep their array order.
  const accountEntries = entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}
