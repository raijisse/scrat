import type { Account, Candle, MarketQuote, Portfolio, PriceAlert } from "../types";
import { ENVELOPE_LABELS } from "../utils";

/**
 * Marchés : les chiffres d'un titre, purs et sans réseau. Un titre sans cours
 * ou sans bougies donne des valeurs nulles, jamais d'erreur.
 */

/** Moyenne mobile des `n` dernières clôtures ; null tant qu'il n'y en a pas `n`. */
export function movingAverage(closes: number[], n: number): (number | null)[] {
  let sum = 0;
  return closes.map((c, i) => {
    sum += c;
    if (i >= n) sum -= closes[i - n];
    return i >= n - 1 ? sum / n : null;
  });
}

/** Cours du moment et variation du jour : le cours en direct, sinon les deux dernières clôtures. */
export function dayChange(q: MarketQuote | undefined, candles: Candle[]): { price: number | null; pct: number | null } {
  if (q) return { price: q.price, pct: q.change_pct };
  if (candles.length < 2) return { price: candles[0]?.close ?? null, pct: null };
  const last = candles[candles.length - 1].close;
  const prev = candles[candles.length - 2].close;
  return { price: last, pct: prev > 0 ? ((last - prev) / prev) * 100 : null };
}

/** Variation depuis la clôture du jour d'ajout (ou de la séance suivante). */
export function sinceFollowed(candles: Candle[], addedAt: string, price: number | null): number | null {
  const base = candles.find((c) => c.date >= addedAt)?.close;
  if (price == null || !base) return null;
  return ((price - base) / base) * 100;
}

/** Sur l'année des bougies : variation, plus haut, plus bas, écart à la moyenne 50 jours. */
export function yearStats(
  candles: Candle[],
  price: number | null,
): { change: number | null; high: Candle | null; low: Candle | null; vsMa50: number | null } {
  if (candles.length === 0) return { change: null, high: null, low: null, vsMa50: null };
  const first = candles[0].close;
  const high = candles.reduce((a, c) => (c.high > a.high ? c : a));
  const low = candles.reduce((a, c) => (c.low < a.low ? c : a));
  const mas = movingAverage(candles.map((c) => c.close), 50);
  const ma50 = mas[mas.length - 1] ?? null;
  return {
    change: price != null && first > 0 ? ((price - first) / first) * 100 : null,
    high,
    low,
    vsMa50: price != null && ma50 ? ((price - ma50) / ma50) * 100 : null,
  };
}

/** Alerte atteinte : le cours est au seuil ou au-delà, dans son sens. */
export function alertHit(a: Pick<PriceAlert, "direction" | "price"> & Partial<PriceAlert>, price: number | null): boolean {
  if (price == null) return false;
  return a.direction === "below" ? price <= a.price : price >= a.price;
}

/** Une ligne détenue, tous comptes réunis (même code exact de titre). */
export interface HeldRow {
  ticker: string;
  label: string;
  accounts: { profileId: string; accountId: string; label: string; short: string }[];
  shares: number;
  value: number;
  gain: number;
  gainPct: number | null;
}

/** Les lignes détenues, une par titre, dans l'ordre d'arrivée (personne, compte, ligne). */
export function heldRows(
  people: { profileId: string; accounts: Account[]; portfolios: Record<string, Portfolio> }[],
): HeldRow[] {
  const rows = new Map<string, HeldRow & { cost: number }>();
  for (const p of people) {
    for (const a of p.accounts) {
      for (const l of p.portfolios[a.id]?.lines ?? []) {
        const pos = l.position;
        const row = rows.get(pos.ticker) ?? { ticker: pos.ticker, label: pos.label, accounts: [], shares: 0, value: 0, gain: 0, gainPct: null, cost: 0 };
        const short = a.envelope_type === "other" ? a.label : ENVELOPE_LABELS[a.envelope_type];
        if (!row.accounts.some((x) => x.profileId === p.profileId && x.accountId === a.id)) {
          row.accounts.push({ profileId: p.profileId, accountId: a.id, label: a.label, short });
        }
        const cost = pos.shares * pos.avg_cost;
        row.shares += pos.shares;
        row.value += l.market_value ?? cost;
        row.gain += l.unrealized_gain ?? 0;
        row.cost += cost;
        rows.set(pos.ticker, row);
      }
    }
  }
  return [...rows.values()].map(({ cost, ...r }) => ({ ...r, gainPct: cost > 0 ? (r.gain / cost) * 100 : null }));
}

/** Carte Marchés de l'Accueil : alertes atteintes d'abord, puis les plus fortes variations ; 4 au plus. */
export function homeRows<T extends { pct: number | null; hit: boolean }>(rows: T[]): T[] {
  return [...rows]
    .sort((a, b) => Number(b.hit) - Number(a.hit) || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0))
    .slice(0, 4);
}
