import { useState } from "react";
import { Link } from "react-router-dom";
import { joinNames, useWriteProfile } from "../ScopeContext";
import { FollowSheet } from "../components/marches/FollowSheet";
import { MarketRow } from "../components/marches/MarketRow";
import { useCandles, useMarket } from "../components/marches/useMarket";
import { Button, Card, CardHeader, Money, PageHeader, Pct } from "../components/ui";
import { fmtSince } from "../utils/perfDisplay";
import { dayChange, sinceFollowed } from "../utils/market";
import "../components/marches/marches.css";

/**
 * Marchés : les titres suivis (avant d'investir) et les lignes détenues, une
 * ligne par titre. En foyer, la page se lit seulement.
 */
export function MarchesPage() {
  const m = useMarket();
  const write = useWriteProfile();
  const [following, setFollowing] = useState(false);
  const tickers = [...m.followed.map((f) => f.ticker), ...m.held.map((h) => h.ticker)];
  const candles = useCandles(tickers);
  const names = (id: string) => m.people.find((p) => p.profileId === id)?.name ?? id;
  const series = (t: string) => candles[t]?.candles ?? [];
  const currencyOf = (t: string) => candles[t]?.currency || m.quoteOf(t)?.currency || undefined;
  const head = (extra: string) => (
    <div className="mk-head" aria-hidden="true">
      <span>Titre</span><span>1 an</span><span>Cours</span><span>Jour</span><span>{extra}</span><span>Alerte</span>
    </div>
  );

  return (
    <div className="mk-page">
      <PageHeader
        eyebrow={m.isFoyer ? `Foyer ${joinNames(m.people.map((p) => p.name))}` : m.people[0]?.name}
        title="Marchés"
        actions={write.canWrite && write.profileId ? (
          <Button variant="primary" icon="plus" onClick={() => setFollowing(true)}>Suivre un titre</Button>
        ) : write.reason === "foyer" ? (
          <Button variant="secondary" onClick={() => write.chooseProfile()}>{write.chooseLabel}</Button>
        ) : undefined}
      />
      <Card className="mk-card">
        <CardHeader title="Suivis" />
        {m.followed.length > 0 && head("Depuis le suivi")}
        <ul className="mk-rows" aria-label="Suivis">
          {m.followed.map((f) => {
            const { price, pct } = dayChange(f.quote ?? m.quoteOf(f.ticker), series(f.ticker));
            const since = sinceFollowed(series(f.ticker), f.addedAt, price);
            return (
              <MarketRow
                key={f.ticker}
                ticker={f.ticker}
                label={f.label}
                sub={<span className="num">{f.ticker}</span>}
                candles={series(f.ticker)}
                price={price}
                pct={pct}
                currency={currencyOf(f.ticker)}
                extra={since != null ? <><Pct value={since} signed tone="auto" /><small>{fmtSince(f.addedAt)}</small></> : <small>{fmtSince(f.addedAt)}</small>}
                alerts={m.alertsOf(f.ticker)}
                names={names}
                who={m.isFoyer ? f.who : undefined}
              />
            );
          })}
        </ul>
      </Card>
      {m.held.length > 0 && (
        <Card className="mk-card">
          <CardHeader title="Détenus" action={<Link to="/patrimoine" className="ui-link">Patrimoine</Link>} />
          {head("Plus-value")}
          <ul className="mk-rows" aria-label="Détenus">
            {m.held.map((h) => {
              const { price, pct } = dayChange(m.quoteOf(h.ticker), series(h.ticker));
              const owners = [...new Set(h.accounts.map((a) => a.profileId))];
              return (
                <MarketRow
                  key={h.ticker}
                  ticker={h.ticker}
                  label={h.label}
                  sub={<><span className="num">{h.ticker}</span> · {[...new Set(h.accounts.map((a) => a.short))].join(" · ")}</>}
                  candles={series(h.ticker)}
                  price={price}
                  pct={pct}
                  currency={currencyOf(h.ticker)}
                  extra={<><Money value={h.gain} signed tone="auto" />{h.gainPct != null && <small><Pct value={h.gainPct} signed /></small>}</>}
                  alerts={m.alertsOf(h.ticker)}
                  names={names}
                  who={m.isFoyer ? owners : undefined}
                  whoLabel="Détenu par"
                />
              );
            })}
          </ul>
        </Card>
      )}
      {following && write.profileId && <FollowSheet profileId={write.profileId} onClose={() => setFollowing(false)} onSaved={m.refresh} />}
    </div>
  );
}
