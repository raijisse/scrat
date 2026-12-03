import { Link } from "react-router-dom";
import type { Candle } from "../../types";
import { homeRows } from "../../utils/market";
import { Bell, MarketSpark } from "../marches/MarketSpark";
import { Card, CardHeader, Glyph, Money, Pct } from "../ui";
import "../marches/marches.css";

export interface MarketCardRow {
  ticker: string;
  label: string;
  price: number | null;
  pct: number | null;
  hit: boolean;
  candles: Candle[];
  threshold?: number;
  currency?: string;
}

/** Accueil : quatre titres au plus (alertes atteintes, puis les plus fortes variations du jour). */
export function MarketCard({ rows, className }: { rows: MarketCardRow[]; className?: string }) {
  const shown = homeRows(rows);
  if (shown.length === 0) return null;
  return (
    <Card className={className ? `mk-home ${className}` : "mk-home"}>
      <CardHeader
        title="Marchés"
        action={<Link to="/marches" className="ui-link mk-home-all">Marchés<Glyph name="right" size={16} /></Link>}
      />
      <ul className="mk-home-rows" aria-label="Marchés">
        {shown.map((r) => (
          <li key={r.ticker}>
            <Link to={`/marches/${encodeURIComponent(r.ticker)}`} className="mk-home-row">
              <span className="mk-label">{r.hit && <span className="mk-alert-line--hit"><Bell /></span>}{r.label}</span>
              <MarketSpark candles={r.candles} threshold={r.threshold} width={64} height={20} />
              <span className="mk-price">{r.price != null ? <Money value={r.price} currency={r.currency} decimals={2} /> : "—"}</span>
              <span className="mk-day">{r.pct != null ? <Pct value={r.pct} signed tone="auto" decimals={2} /> : "—"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
