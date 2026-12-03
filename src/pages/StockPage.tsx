import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useWriteProfile } from "../ScopeContext";
import { invoke } from "../invoke-adapter";
import { operationError } from "../utils/operations";
import { AlertSheet } from "../components/marches/AlertSheet";
import { CandleChart } from "../components/marches/CandleChart";
import { Bell } from "../components/marches/MarketSpark";
import { useCandles, useMarket } from "../components/marches/useMarket";
import { accountPath } from "../components/shell/routes";
import { Button, Card, CardHeader, Chip, Money, PageHeader, Pct, Segmented } from "../components/ui";
import { fmtSince } from "../utils/perfDisplay";
import { alertHit, dayChange, sinceFollowed, yearStats } from "../utils/market";
import "../components/marches/marches.css";

const RANGES = [
  { value: "1M", label: "1M", days: 22 },
  { value: "3M", label: "3M", days: 66 },
  { value: "6M", label: "6M", days: 130 },
  { value: "1A", label: "1A", days: 260 },
] as const;
type Range = (typeof RANGES)[number]["value"];

/**
 * La page d'un titre, détenu ou suivi : chandeliers et moyennes mobiles,
 * chiffres sur un an, alerte de seuil, une carte par compte qui le détient, et
 * le suivi. En foyer, elle se lit seulement.
 */
export function StockPage() {
  const { ticker = "" } = useParams();
  const m = useMarket();
  const write = useWriteProfile();
  const canWrite = write.canWrite && !!write.profileId && !m.isFoyer;
  const series = useCandles([ticker])[ticker];
  const candles = series?.candles ?? [];
  const [range, setRange] = useState<Range>("3M");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const followed = m.followed.find((f) => f.ticker === ticker);
  const held = m.held.find((h) => h.ticker === ticker);
  const label = followed?.label ?? held?.label ?? ticker;
  const currency = series?.currency || m.quoteOf(ticker)?.currency || undefined;
  const { price, pct } = dayChange(followed?.quote ?? m.quoteOf(ticker), candles);
  const year = yearStats(candles, price);
  const alerts = m.alertsOf(ticker);
  const mine = alerts.find((a) => a.profileId === m.selfId);
  const names = (id: string) => m.people.find((p) => p.profileId === id)?.name ?? id;
  const holdings = m.people.flatMap((p) =>
    p.accounts.flatMap((a) =>
      (p.portfolios[a.id]?.lines ?? [])
        .filter((l) => l.position.ticker === ticker)
        .map((l) => ({ profileId: p.profileId, account: a, line: l })),
    ),
  );
  const shares = holdings.reduce((t, h) => t + h.line.position.shares, 0);
  const cost = shares > 0 ? holdings.reduce((t, h) => t + h.line.position.shares * h.line.position.avg_cost, 0) / shares : undefined;
  const days = RANGES.find((r) => r.value === range)!.days;

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      await m.refresh();
    } catch (err) {
      setError(operationError(err, "Rien n'a été enregistré. Réessaie."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mk-page">
      <PageHeader
        crumbs={[{ label: "Marchés", href: "/marches" }]}
        title={label}
        chips={<Chip>{ticker}</Chip>}
      />
      <div className="mk-stock">
        <Card className="mk-card mk-stock-main">
          <div className="mk-quote">
            <span className="mk-quote-price">{price != null ? <Money value={price} currency={currency} decimals={2} size="lg" /> : "—"}</span>
            {pct != null && <Pct value={pct} signed tone="auto" decimals={2} />}
            <Segmented<Range>
              label="Période"
              variant="ui"
              value={range}
              onChange={setRange}
              options={RANGES.map((r) => ({ value: r.value, label: r.label }))}
            />
          </div>
          <CandleChart candles={candles} days={days} threshold={mine?.price ?? alerts[0]?.price} cost={cost} currency={currency} />
          <dl className="mk-stats">
            <div><dt>1 an</dt><dd>{year.change != null ? <Pct value={year.change} signed tone="auto" /> : "—"}</dd></div>
            <div><dt>Haut 1 an</dt><dd>{year.high ? <><Money value={year.high.high} currency={currency} decimals={2} /><small>{fmtSince(year.high.date)}</small></> : "—"}</dd></div>
            <div><dt>Bas 1 an</dt><dd>{year.low ? <><Money value={year.low.low} currency={currency} decimals={2} /><small>{fmtSince(year.low.date)}</small></> : "—"}</dd></div>
            <div><dt>Écart MM 50</dt><dd>{year.vsMa50 != null ? <Pct value={year.vsMa50} signed /> : "—"}</dd></div>
          </dl>
        </Card>
        <div className="mk-stock-side">
          <Card className="mk-card">
            <CardHeader title="Alerte" />
            {alerts.length > 0 ? (
              <ul className="mk-alerts">
                {alerts.map((a) => (
                  <li key={a.profileId} className={alertHit(a, price) ? "mk-alert-line mk-alert-line--hit" : "mk-alert-line"}>
                    <Bell />
                    {m.isFoyer && <span>{names(a.profileId)}</span>}
                    {a.direction === "below" ? "Sous " : "Au-dessus de "}
                    <Money value={a.price} currency={currency} decimals={2} />
                    {alertHit(a, price) ? <b className="mk-hit">Atteinte</b> : price != null && <Pct value={((a.price - price) / price) * 100} signed />}
                  </li>
                ))}
              </ul>
            ) : null}
            {canWrite && (mine || followed || held) && (
              <div className="mk-actions">
                {mine ? (
                  <>
                    <Button variant="ghost" onClick={() => setEditing(true)}>Modifier</Button>
                    <Button variant="ghost" disabled={busy} onClick={() => void act(() => invoke("delete_price_alert", { profileId: write.profileId, ticker }))}>Retirer</Button>
                  </>
                ) : (
                  <Button variant="ghost" icon="plus" onClick={() => setEditing(true)}>Ajouter une alerte</Button>
                )}
              </div>
            )}
          </Card>
          {holdings.map((h) => {
            const pos = h.line.position;
            const gain = h.line.unrealized_gain ?? 0;
            const costOf = pos.shares * pos.avg_cost;
            const id = m.isFoyer ? `${h.profileId}:${h.account.id}` : h.account.id;
            const posId = m.isFoyer ? `${h.profileId}:${pos.id}` : pos.id;
            return (
              <Card key={`${h.profileId}:${h.account.id}`} className="mk-card">
                <CardHeader
                  title={m.isFoyer ? `Ligne de ${names(h.profileId)}` : "Ta ligne"}
                  action={<Link className="ui-link" to={accountPath(id, { position: posId })}>{h.account.label}</Link>}
                />
                <dl className="mk-kv">
                  <div><dt>Plus-value</dt><dd><Money value={gain} signed tone="auto" />{costOf > 0 && <Pct value={(gain / costOf) * 100} signed />}</dd></div>
                  <div><dt>Valeur</dt><dd><Money value={h.line.market_value ?? costOf} /></dd></div>
                  <div><dt>Parts</dt><dd className="num">{pos.shares.toLocaleString("fr-FR", { maximumFractionDigits: 4 })}</dd></div>
                  <div><dt>Prix de revient</dt><dd><Money value={pos.avg_cost} decimals={2} /></dd></div>
                </dl>
              </Card>
            );
          })}
          {(followed || (canWrite && !held)) && (
            <Card className="mk-card">
              <CardHeader title="Suivi" />
              {followed && (
                <dl className="mk-kv">
                  <div>
                    <dt>Depuis le suivi</dt>
                    <dd>{(() => {
                      const s = sinceFollowed(candles, followed.addedAt, price);
                      return s != null ? <Pct value={s} signed tone="auto" /> : "—";
                    })()}<small>{fmtSince(followed.addedAt)}</small></dd>
                  </div>
                </dl>
              )}
              {canWrite && (
                <div className="mk-actions">
                  {followed?.who.includes(m.selfId) ? (
                    <Button variant="ghost" disabled={busy} onClick={() => void act(() => invoke("unfollow_stock", { profileId: write.profileId, ticker }))}>Ne plus suivre</Button>
                  ) : (
                    <Button variant="ghost" icon="plus" disabled={busy} onClick={() => void act(() => invoke("follow_stock", { profileId: write.profileId, ticker, label }))}>Suivre</Button>
                  )}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
      {error && <p className="pat-field-error" role="alert">{error}</p>}
      {editing && write.profileId && (
        <AlertSheet ticker={ticker} profileId={write.profileId} alert={mine} price={price} onClose={() => setEditing(false)} onSaved={m.refresh} />
      )}
    </div>
  );
}
