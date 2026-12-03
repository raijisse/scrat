import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Candle } from "../../types";
import { alertHit, yearStats } from "../../utils/market";
import { Avatar, Money, Pct } from "../ui";
import { Bell, MarketSpark } from "./MarketSpark";
import type { PersonAlert } from "./useMarket";

interface Props {
  ticker: string;
  label: string;
  /** Sous le nom : le ticker, et les comptes pour une ligne détenue. */
  sub: ReactNode;
  candles: Candle[];
  price: number | null;
  pct: number | null;
  currency?: string;
  /** 5e colonne : « Depuis le suivi » ou la plus-value. */
  extra: ReactNode;
  alerts: PersonAlert[];
  names: (profileId: string) => string;
  /** Vue foyer : qui suit ou détient le titre. */
  who?: string[];
  whoLabel?: string;
}

/** Une ligne de Marchés : toute la ligne ouvre la page du titre. */
export function MarketRow({ ticker, label, sub, candles, price, pct, currency, extra, alerts, names, who, whoLabel = "Suivi par" }: Props) {
  const year = yearStats(candles, price);
  return (
    <li>
      <Link to={`/marches/${encodeURIComponent(ticker)}`} className="mk-row">
        <span className="mk-name">
          <span className="mk-label">
            {who && who.length > 0 && (
              <span className="mk-who" role="img" aria-label={`${whoLabel} ${who.map(names).join(" et ")}`}>
                {who.map((id) => <Avatar key={id} name={names(id)} size={22} />)}
              </span>
            )}
            {label}
          </span>
          <span className="mk-sub">{sub}</span>
        </span>
        <span className="mk-year">
          <MarketSpark candles={candles} threshold={alerts[0]?.price} />
          {year.change != null && <Pct value={year.change} signed className="mk-year-pct" />}
        </span>
        <span className="mk-price">{price != null ? <Money value={price} currency={currency} decimals={2} /> : "—"}</span>
        <span className="mk-day">{pct != null ? <Pct value={pct} signed tone="auto" decimals={2} /> : "—"}</span>
        <span className="mk-extra">{extra}</span>
        <span className="mk-alert">
          {alerts.length === 0
            ? <span className="mk-alert-none">—</span>
            : alerts.map((a) => {
                const hit = alertHit(a, price);
                return (
                  <span key={a.profileId} className={hit ? "mk-alert-line mk-alert-line--hit" : "mk-alert-line"}>
                    {who && who.length > 0 && <Avatar name={names(a.profileId)} size={22} />}
                    <Bell />
                    {a.direction === "below" ? "Sous " : "Au-dessus de "}
                    <Money value={a.price} currency={currency} decimals={2} />
                    {hit ? <b className="mk-hit">Atteinte</b> : price != null && <Pct value={((a.price - price) / price) * 100} signed decimals={1} />}
                  </span>
                );
              })}
        </span>
      </Link>
    </li>
  );
}
