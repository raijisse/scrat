import type { Account, ProjectPart } from "../types";
import { round2 } from "./operations";

/**
 * Projets : répartition de l'argent déclaré d'une personne entre sa réserve,
 * ses parts mises de côté et ce qui reste disponible (spec projets §5.2).
 *
 * Rien n'est stocké ici : tout se recalcule à l'affichage depuis les soldes
 * du moment. La réserve se compte d'abord, sur le groupe des livrets (pas
 * compte par compte) ; puis les parts, du projet le plus proche au plus
 * lointain, jamais au-delà de l'argent déclaré. Ce qui manque est rendu à
 * part (`shortfall`), sans choisir quel projet réduire. Aucun montant n'est
 * négatif.
 */

/** Comptes où vit la réserve : livrets réglementés et « autre » en espèces. Pas le PEL (bloqué). */
export function inReserve(a: Pick<Account, "envelope_type" | "asset_class">): boolean {
  if (a.envelope_type === "livret_a" || a.envelope_type === "ldds" || a.envelope_type === "lep") return true;
  return a.envelope_type === "other" && a.asset_class === "cash";
}

/** Clé d'un projet, de la même forme que les ids du foyer (« profil:id »). */
export function projectKey(profileId: string, projectId: string): string {
  return `${profileId}:${projectId}`;
}

/** Mois entiers de « AAAA-MM » à « AAAA-MM », jamais moins de 0. */
export function monthsBetween(from: string, to: string): number {
  const n = (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7));
  return Math.max(0, n);
}

/** Part prévue : le montant de départ, plus la mise de côté mensuelle de
 *  chaque mois écoulé jusqu'à la dernière saisie du compte (pas au-delà :
 *  l'argent non déclaré n'est pas disponible). */
export function plannedPart(
  part: Pick<ProjectPart, "base_amount" | "base_month" | "monthly">,
  lastReading: string | null,
): number {
  if (!lastReading) return part.base_amount;
  return round2(part.base_amount + part.monthly * monthsBetween(part.base_month, lastReading.slice(0, 7)));
}

/** Ce qu'un projet demande sur un compte. */
export interface Claim {
  projectKey: string;
  accountId: string;
  planned: number;
}

/** Ce que porte un compte : réserve, parts par projet, et le reste. */
export interface AccountSplit {
  reserve: number;
  parts: Record<string, number>;
  available: number;
}

/** Répartition d'une personne, et ce qui manque (réserve et parts des
 *  livrets ensemble, puis par compte hors livrets). */
export interface PersonSplit {
  accounts: Record<string, AccountSplit>;
  shortfall: { livrets: number; byAccount: Record<string, number> };
}

/** Répartit l'argent d'une personne. `claims` arrivent par priorité (le
 *  projet le plus proche d'abord). */
export function allocate(input: {
  accounts: Pick<Account, "id" | "envelope_type" | "asset_class">[];
  balance: Record<string, number>;
  reserve: number;
  claims: Claim[];
}): PersonSplit {
  const reserve = Math.max(0, input.reserve);
  const left: Record<string, number> = {};
  const parts: Record<string, Record<string, number>> = {};
  const group = new Set<string>();
  for (const a of input.accounts) {
    left[a.id] = Math.max(0, input.balance[a.id] ?? 0);
    parts[a.id] = {};
    if (inReserve(a)) group.add(a.id);
  }
  const groupTotal = [...group].reduce((t, id) => t + left[id], 0);
  let budget = Math.max(0, groupTotal - reserve);
  const shortfall = { livrets: 0, byAccount: {} as Record<string, number> };

  for (const c of input.claims) {
    if (!(c.accountId in left)) continue;
    const inGroup = group.has(c.accountId);
    const planned = Math.max(0, c.planned);
    const amount = Math.min(planned, left[c.accountId], inGroup ? budget : Infinity);
    left[c.accountId] -= amount;
    if (inGroup) budget -= amount;
    parts[c.accountId][c.projectKey] = (parts[c.accountId][c.projectKey] ?? 0) + amount;
    const missing = planned - amount;
    if (missing > 0) {
      if (inGroup) shortfall.livrets += missing;
      else shortfall.byAccount[c.accountId] = (shortfall.byAccount[c.accountId] ?? 0) + missing;
    }
  }

  const toCover = Math.min(reserve, groupTotal);
  shortfall.livrets += reserve - toCover;
  let remaining = toCover;
  const reserveOf: Record<string, number> = {};
  for (const a of input.accounts) {
    if (!group.has(a.id)) continue;
    const r = Math.min(left[a.id], remaining);
    reserveOf[a.id] = r;
    left[a.id] -= r;
    remaining -= r;
  }

  const accounts: Record<string, AccountSplit> = {};
  for (const a of input.accounts) {
    accounts[a.id] = {
      reserve: round2(reserveOf[a.id] ?? 0),
      parts: Object.fromEntries(Object.entries(parts[a.id]).map(([k, v]) => [k, round2(v)])),
      available: round2(left[a.id]),
    };
  }
  shortfall.livrets = round2(shortfall.livrets);
  for (const k of Object.keys(shortfall.byAccount)) shortfall.byAccount[k] = round2(shortfall.byAccount[k]);
  return { accounts, shortfall };
}
