import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppData } from "../../AppDataContext";
import { invoke } from "../../invoke-adapter";
import { useScope } from "../../ScopeContext";
import type { Account, CandleSeries, MarketQuote, Portfolio, PriceAlert, WatchItem } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { alertHit, heldRows, type HeldRow } from "../../utils/market";
import { useMoney } from "../../utils/money";

/**
 * Marchés : les titres suivis, les lignes détenues et les alertes des personnes
 * du périmètre (soi en vue perso, chaque membre en foyer), lues sur les données
 * brutes de chacun comme les projets. Les bougies se lisent à part, une fois
 * par titre et par jour.
 */

export interface MarketPerson {
  profileId: string;
  name: string;
  watchlist: WatchItem[];
  alerts: PriceAlert[];
  quotes: Record<string, MarketQuote>;
  accounts: Account[];
  portfolios: Record<string, Portfolio>;
}

export interface FollowedRow {
  ticker: string;
  label: string;
  /** Qui le suit, dans l'ordre des personnes. */
  who: string[];
  /** Premier jour de suivi (le plus ancien en foyer). */
  addedAt: string;
  quote?: MarketQuote;
}

export type PersonAlert = PriceAlert & { profileId: string };

// ─── Bougies : un appel par titre et par jour ───────────────────────────────

const candleCache = new Map<string, { day: string; series?: CandleSeries; pending?: Promise<CandleSeries | undefined> }>();

/** Pour les tests : oublie les bougies lues. */
export function resetCandles(): void {
  candleCache.clear();
}

function loadCandles(ticker: string): Promise<CandleSeries | undefined> {
  const day = todayLocalIso();
  const hit = candleCache.get(ticker);
  if (hit && hit.day === day) return hit.series ? Promise.resolve(hit.series) : hit.pending!;
  const pending = invoke<CandleSeries>("get_candles", { ticker })
    .then((series) => {
      // Série vide (Yahoo injoignable) : pas gardée, la prochaine lecture redemande.
      if (series?.candles?.length) candleCache.set(ticker, { day, series });
      else candleCache.delete(ticker);
      return series;
    })
    .catch(() => {
      candleCache.delete(ticker);
      return undefined;
    });
  candleCache.set(ticker, { day, pending });
  return pending;
}

export function useCandles(tickers: string[]): Record<string, CandleSeries | undefined> {
  const key = [...new Set(tickers)].join("|");
  const [out, setOut] = useState<Record<string, CandleSeries | undefined>>(() => {
    const day = todayLocalIso();
    return Object.fromEntries(key.split("|").filter(Boolean).map((t) => {
      const hit = candleCache.get(t);
      return [t, hit?.day === day ? hit.series : undefined];
    }));
  });
  useEffect(() => {
    let live = true;
    for (const t of key.split("|").filter(Boolean)) {
      void loadCandles(t).then((series) => {
        if (live && series) setOut((o) => (o[t] === series ? o : { ...o, [t]: series }));
      });
    }
    return () => {
      live = false;
    };
  }, [key]);
  return out;
}

// ─── Données du périmètre ───────────────────────────────────────────────────

export function useMarket(): {
  people: MarketPerson[];
  isFoyer: boolean;
  selfId: string;
  followed: FollowedRow[];
  held: HeldRow[];
  alertsOf: (ticker: string) => PersonAlert[];
  quoteOf: (ticker: string) => MarketQuote | undefined;
  refresh: () => Promise<void>;
} {
  const { scopeParts = [], profiles, reload } = useAppData();
  const { scope, isFoyer } = useScope();
  const selfId = scope.kind === "profile" ? scope.id : (scopeParts[0]?.profileId ?? "");

  const people = useMemo<MarketPerson[]>(
    () =>
      scopeParts
        .filter((p) => isFoyer || p.profileId === selfId)
        .map(({ profileId, data }) => ({
          profileId,
          name: profiles.find((p) => p.id === profileId)?.name ?? profileId,
          watchlist: data.watchlist ?? [],
          alerts: data.price_alerts ?? [],
          quotes: data.market_quotes ?? {},
          accounts: data.accounts,
          portfolios: data.portfolios ?? {},
        })),
    [scopeParts, profiles, isFoyer, selfId],
  );

  const followed = useMemo(() => {
    const rows = new Map<string, FollowedRow>();
    for (const p of people) {
      for (const w of p.watchlist) {
        const row = rows.get(w.ticker);
        if (row) {
          row.who.push(p.profileId);
          if (w.added_at < row.addedAt) row.addedAt = w.added_at;
        } else {
          rows.set(w.ticker, { ticker: w.ticker, label: w.label, who: [p.profileId], addedAt: w.added_at, quote: p.quotes[w.ticker] });
        }
      }
    }
    return [...rows.values()];
  }, [people]);

  const held = useMemo(() => heldRows(people), [people]);

  const alertsOf = useCallback(
    (ticker: string) => people.flatMap((p) => p.alerts.filter((a) => a.ticker === ticker).map((a) => ({ ...a, profileId: p.profileId }))),
    [people],
  );

  const quoteOf = useCallback(
    (ticker: string): MarketQuote | undefined => {
      for (const p of people) {
        if (p.quotes[ticker]) return p.quotes[ticker];
        for (const pf of Object.values(p.portfolios)) {
          const l = pf.lines.find((x) => x.position.ticker === ticker && x.current_price != null);
          if (l) return { price: l.current_price!, change_pct: l.change_pct ?? 0, currency: "EUR", updated_at: "" };
        }
      }
      return undefined;
    },
    [people],
  );

  const refresh = useCallback(async () => {
    await reload();
  }, [reload]);

  return { people, isFoyer, selfId, followed, held, alertsOf, quoteOf, refresh };
}

// ─── Accueil et notification : les titres du moment et les seuils atteints ──

export interface MarketSummaryRow {
  ticker: string;
  label: string;
  price: number | null;
  pct: number | null;
  hit: boolean;
  threshold?: number;
  currency?: string;
}

/** Les titres suivis et détenus avec leur cours, les alertes (pour « À
 *  surveiller ») et celles atteintes (pour la notification Mac). */
export function useMarketSummary(): {
  rows: MarketSummaryRow[];
  market: { alerts: (PersonAlert & { label: string; currency?: string })[]; prices: Record<string, number> };
  hits: { key: string; title: string; body: string }[];
} {
  const m = useMarket();
  const money = useMoney();
  return useMemo(() => {
    const labels = new Map<string, string>();
    for (const f of m.followed) labels.set(f.ticker, f.label);
    for (const h of m.held) if (!labels.has(h.ticker)) labels.set(h.ticker, h.label);
    const prices: Record<string, number> = {};
    const rows: MarketSummaryRow[] = [...labels].map(([ticker, label]) => {
      const q = m.quoteOf(ticker);
      if (q) prices[ticker] = q.price;
      const alerts = m.alertsOf(ticker);
      return {
        ticker, label, price: q?.price ?? null, pct: q?.change_pct ?? null, currency: q?.currency,
        hit: q != null && alerts.some((a) => alertHit(a, q.price)), threshold: alerts[0]?.price,
      };
    });
    const alerts = m.people.flatMap((p) =>
      p.alerts.map((a) => ({ ...a, profileId: p.profileId, label: labels.get(a.ticker) ?? a.ticker, currency: m.quoteOf(a.ticker)?.currency })),
    );
    const hits = alerts
      .filter((a) => prices[a.ticker] != null && alertHit(a, prices[a.ticker]))
      .map((a) => ({
        key: `price-alert:${a.profileId}:${a.ticker}#${a.direction}${a.price}`,
        title: `${a.label} ${a.direction === "below" ? "sous" : "au-dessus de"} ${money(a.price, a.currency, { decimals: 2 })}`,
        body: money(prices[a.ticker], a.currency, { decimals: 2 }),
      }));
    return { rows, market: { alerts, prices }, hits };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- m.people porte tout ; ses dérivés sont mémorisés dessus.
  }, [m.people, m.followed, m.held, m.alertsOf, m.quoteOf, money]);
}
