import type { Candle, MarketQuote } from "../types";

/**
 * Démo de Marchés : des bougies quotidiennes inventées mais stables (même
 * ticker, même jour → mêmes bougies), qui finissent au cours de référence du
 * titre. Aucun appel réseau.
 */

/** Cours de référence des titres suivis de la démo (ceux des lignes détenues viennent des fixtures). */
export const DEMO_PRICES: Record<string, number> = {
  "SU.PA": 238.45,
  "TTE.PA": 54.62,
  "ESE.PA": 27.84,
  "ASML.AS": 742.3,
  "AIR.PA": 214.6,
  "OR.PA": 372.45,
};

function seedOf(ticker: string): number {
  let h = 2166136261;
  for (const c of ticker) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Un an de séances (jours ouvrés) jusqu'à `today`, la dernière clôture valant `anchor`. */
export function syntheticCandles(ticker: string, anchor: number, today: string): Candle[] {
  const days: string[] = [];
  const d = new Date(`${today}T12:00:00Z`);
  while (days.length < 260) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) days.unshift(iso(d));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  const r = rng(seedOf(ticker));
  // Marche aléatoire en rendements, recalée pour finir sur le cours de référence.
  const steps = days.map(() => (r() - 0.48) * 0.03);
  const closes: number[] = [];
  let level = 1;
  for (const s of steps) {
    level *= 1 + s;
    closes.push(level);
  }
  const k = anchor / closes[closes.length - 1];
  const round = (x: number) => Math.round(x * 100) / 100;
  return days.map((date, i) => {
    const close = round(closes[i] * k);
    const prev = i > 0 ? closes[i - 1] * k : close;
    const open = round(prev * (1 + (r() - 0.5) * 0.01));
    const high = round(Math.max(open, close) * (1 + r() * 0.012));
    const low = round(Math.min(open, close) * (1 - r() * 0.012));
    return { date, open, high, low, close };
  });
}

/** Cours du jour et variation, comme le cache de cours du serveur. */
export function quoteOf(candles: Candle[], currency = "EUR"): MarketQuote | undefined {
  if (candles.length < 2) return undefined;
  const last = candles[candles.length - 1].close;
  const prev = candles[candles.length - 2].close;
  return { price: last, change_pct: ((last - prev) / prev) * 100, currency, updated_at: "17:35:00" };
}
