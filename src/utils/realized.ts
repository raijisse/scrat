import type { Account, OperationRecord, Portfolio, Position } from "../types";

/**
 * Compte-titres : plus et moins-values réalisées, dividendes encaissés, et
 * moins-values en report, lus dans le journal des opérations. Une vente rend
 * parts × (cours − PRU) ; le PRU est celui du jour de la vente, que l'effet
 * « avg_cost » de l'opération garde (operations.rs : une vente ne change pas
 * le PRU). Les ventes d'avant le journal sont inconnues.
 *
 * Report (art. 150-0 D, 11 du CGI) : la moins-value nette d'une année
 * s'impute sur les plus-values des dix années suivantes, les plus anciennes
 * d'abord. Les cessions se compensent au niveau du foyer fiscal : le report se
 * calcule sur les comptes affichés (le foyer en vue foyer).
 * Sources (consultées le 2026-11-25) :
 * - https://www.service-public.gouv.fr/particuliers/vosdroits/F21618
 * - https://bofip.impots.gouv.fr/bofip/5797-PGP.html (BOI-RPPM-PVBMI-20-10-40)
 */

export const LOSS_CARRY_YEARS = 10;

export interface Realized {
  /** Plus-values (≥ 0) et moins-values (≥ 0, en valeur absolue) des ventes. */
  gains: number;
  losses: number;
  dividends: number;
}

const EMPTY: Realized = { gains: 0, losses: 0, dividends: 0 };

/** Résultat d'une vente : parts × (cours − PRU du jour). null : pas une vente. */
export function saleResult(op: OperationRecord, positions: Pick<Position, "id" | "avg_cost">[] = []): number | null {
  const r = op.request;
  if (r.kind !== "sell") return null;
  const pru = op.effects.find((e) => e.type === "avg_cost" && e.position_id === r.position_id);
  const cost = pru && pru.type === "avg_cost" ? pru.before : positions.find((p) => p.id === r.position_id)?.avg_cost;
  return cost == null ? null : r.shares * (r.price - cost);
}

/** Réalisé de l'année `year` par compte-titres (id de compte → montants). */
export function realizedByAccount(
  accounts: Pick<Account, "id" | "envelope_type">[],
  operations: OperationRecord[],
  year: string,
  positions: Pick<Position, "id" | "avg_cost">[] = [],
): Map<string, Realized> {
  const cto = new Set(accounts.filter((a) => a.envelope_type === "cto").map((a) => a.id));
  const out = new Map<string, Realized>();
  for (const op of operations) {
    if (!op.account_id || !cto.has(op.account_id) || op.date.slice(0, 4) !== year) continue;
    const cur = { ...(out.get(op.account_id) ?? EMPTY) };
    const r = op.request;
    if (r.kind === "dividend") cur.dividends += r.amount;
    const result = saleResult(op, positions);
    if (result != null) {
      if (result >= 0) cur.gains += result;
      else cur.losses -= result;
    }
    out.set(op.account_id, cur);
  }
  return out;
}

/**
 * Moins-values en report au 1er janvier de `year` : chaque année nette en
 * perte crée un report, imputé sur les années nettes en gain suivantes (les
 * plus anciens d'abord), perdu après dix ans.
 */
export function lossCarryForward(
  accounts: Pick<Account, "id" | "envelope_type">[],
  operations: OperationRecord[],
  year: number,
  positions: Pick<Position, "id" | "avg_cost">[] = [],
): number {
  const cto = new Set(accounts.filter((a) => a.envelope_type === "cto").map((a) => a.id));
  const net = new Map<number, number>();
  for (const op of operations) {
    if (!op.account_id || !cto.has(op.account_id)) continue;
    const y = +op.date.slice(0, 4);
    const result = y < year ? saleResult(op, positions) : null;
    if (result != null) net.set(y, (net.get(y) ?? 0) + result);
  }
  const vintages: { year: number; left: number }[] = [];
  for (const y of [...net.keys()].sort((a, b) => a - b)) {
    let n = net.get(y)!;
    if (n < 0) {
      vintages.push({ year: y, left: -n });
      continue;
    }
    for (const v of vintages) {
      if (n <= 0) break;
      if (y - v.year > LOSS_CARRY_YEARS) continue;
      const used = Math.min(v.left, n);
      v.left -= used;
      n -= used;
    }
  }
  return vintages.filter((v) => year - v.year <= LOSS_CARRY_YEARS).reduce((t, v) => t + v.left, 0);
}

/** Moins-values latentes des lignes des comptes-titres (≥ 0). */
export function ctoLatentLosses(accounts: Pick<Account, "id" | "envelope_type">[], portfolios: Record<string, Pick<Portfolio, "lines">>): number {
  let total = 0;
  for (const a of accounts) {
    if (a.envelope_type !== "cto") continue;
    for (const l of portfolios[a.id]?.lines ?? []) {
      if (l.position.shares > 0 && l.unrealized_gain != null && l.unrealized_gain < 0) total -= l.unrealized_gain;
    }
  }
  return total;
}
