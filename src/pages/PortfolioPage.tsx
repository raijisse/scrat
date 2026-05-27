import { useMemo, useState } from "react";
import { useAppData } from "../AppDataContext";
import { formatCurrency } from "../utils";
import { computeGeoBreakdown } from "../utils/geo";
import { resolveZones, type ZoneWeight } from "../utils/tickerGeo";
import { loadOverrides, saveOverride, clearOverride, type Overrides } from "../utils/geoOverrides";
import { GeoDonut } from "../components/GeoDonut";
import { GeoMap } from "../components/GeoMap";
import { GeoZoneEditor } from "../components/GeoZoneEditor";
import "./PortfolioPage.css";

interface FlatLine {
  accountId: string;
  accountLabel: string;
  ticker: string;
  shares: number;
  avgCost: number;
  currentPrice: number | null;
  marketValue: number | null;
  unrealizedGain: number | null;
  unrealizedGainPct: number | null;
  changePct: number | null;
}

export function PortfolioPage() {
  const { accounts, portfolios, currency } = useAppData();

  const allLines: FlatLine[] = useMemo(
    () =>
      Object.entries(portfolios).flatMap(([accountId, portfolio]) => {
        const account = accounts.find((a) => a.id === accountId);
        const accountLabel = account?.label ?? accountId;
        return portfolio.lines.map((line) => ({
          accountId,
          accountLabel,
          ticker: line.position.ticker,
          shares: line.position.shares,
          avgCost: line.position.avg_cost,
          currentPrice: line.current_price,
          marketValue: line.market_value,
          unrealizedGain: line.unrealized_gain,
          unrealizedGainPct: line.unrealized_gain_pct,
          changePct: line.change_pct,
        }));
      }),
    [portfolios, accounts],
  );

  const totalValue = allLines.reduce(
    (sum, l) => sum + (l.marketValue ?? l.shares * l.avgCost),
    0,
  );
  const totalGain = allLines.reduce((sum, l) => sum + (l.unrealizedGain ?? 0), 0);
  const totalCost = allLines.reduce((sum, l) => sum + l.shares * l.avgCost, 0);
  const totalGainPct = totalCost > 0 ? (totalGain / totalCost) * 100 : 0;

  const [overrides, setOverrides] = useState<Overrides>(() => loadOverrides());
  const [editing, setEditing] = useState<string | null>(null);

  const resolve = useMemo(() => (t: string) => resolveZones(t, overrides), [overrides]);

  const geo = useMemo(
    () =>
      computeGeoBreakdown(
        allLines.map((l) => ({
          ticker: l.ticker,
          marketValue: l.marketValue,
          shares: l.shares,
          avgCost: l.avgCost,
        })),
        resolve,
      ),
    [allLines, resolve],
  );

  const uniqueTickers = useMemo(
    () => [...new Map(allLines.map((l) => [l.ticker, l])).values()],
    [allLines],
  );

  const handleSave = (ticker: string, weights: ZoneWeight[]) => setOverrides(saveOverride(ticker, weights));
  const handleReset = (ticker: string) => setOverrides(clearOverride(ticker));

  if (allLines.length === 0) {
    return (
      <div className="portfolio-page">
        <div className="portfolio-empty">
          <span className="portfolio-empty-icon">📈</span>
          <p className="portfolio-empty-text">Aucune position enregistrée</p>
          <p className="portfolio-empty-sub">Ajoutez des positions depuis la page Comptes</p>
        </div>
      </div>
    );
  }

  return (
    <div className="portfolio-page">
      <div className="portfolio-summary">
        <div className="portfolio-summary-item">
          <span className="portfolio-summary-label">Valeur totale</span>
          <span className="portfolio-summary-value">{formatCurrency(totalValue, currency)}</span>
        </div>
        <div className="portfolio-summary-item">
          <span className="portfolio-summary-label">+/- global</span>
          <span className={`portfolio-summary-value ${totalGain >= 0 ? "gain-positive" : "gain-negative"}`}>
            {totalGain >= 0 ? "+" : ""}{formatCurrency(totalGain, currency)}
            <span className="portfolio-summary-pct">
              {" "}({totalGainPct >= 0 ? "+" : ""}{totalGainPct.toFixed(2)}%)
            </span>
          </span>
        </div>
      </div>

      <section className="portfolio-geo">
        <h2 className="portfolio-geo-title">Origine géographique</h2>
        <div className="portfolio-geo-grid">
          <GeoDonut breakdown={geo} currency={currency} />
          <GeoMap breakdown={geo} />
        </div>
        <ul className="geo-assets">
          {uniqueTickers.map((l) => {
            const zones = resolve(l.ticker);
            const label = zones.length === 1 ? zones[0].zone : `${zones.length} zones`;
            return (
              <li key={l.ticker} className="geo-asset-row">
                <span className="geo-asset-ticker">{l.ticker}</span>
                <button className="geo-asset-badge" onClick={() => setEditing(l.ticker)}>
                  {label} ✎
                </button>
                {editing === l.ticker && (
                  <GeoZoneEditor
                    ticker={l.ticker}
                    current={zones}
                    onSave={handleSave}
                    onReset={handleReset}
                    onClose={() => setEditing(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="portfolio-table-wrap">
        <table className="portfolio-table">
          <thead>
            <tr>
              <th scope="col">Ticker</th>
              <th scope="col">Compte</th>
              <th scope="col" className="col-num">Parts</th>
              <th scope="col" className="col-num">PRU</th>
              <th scope="col" className="col-num">Valeur</th>
              <th scope="col" className="col-num">+/-</th>
              <th scope="col" className="col-num">Day%</th>
            </tr>
          </thead>
          <tbody>
            {allLines.map((line, idx) => {
              const gain = line.unrealizedGain;
              const gainPct = line.unrealizedGainPct;
              const dayPct = line.changePct;
              return (
                <tr key={`${line.accountId}-${line.ticker}-${idx}`}>
                  <td className="col-ticker">{line.ticker}</td>
                  <td className="col-account">{line.accountLabel}</td>
                  <td className="col-num">{line.shares.toFixed(4)}</td>
                  <td className="col-num">{formatCurrency(line.avgCost, currency)}</td>
                  <td className="col-num">
                    {line.marketValue !== null ? formatCurrency(line.marketValue, currency) : "—"}
                  </td>
                  <td className={`col-num ${gain !== null ? (gain >= 0 ? "gain-positive" : "gain-negative") : ""}`}>
                    {gain !== null
                      ? `${gain >= 0 ? "+" : ""}${formatCurrency(gain, currency)} (${gainPct !== null ? `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(2)}%` : "—"})`
                      : "—"}
                  </td>
                  <td className={`col-num ${dayPct !== null ? (dayPct >= 0 ? "gain-positive" : "gain-negative") : ""}`}>
                    {dayPct !== null ? `${dayPct >= 0 ? "+" : ""}${dayPct.toFixed(2)}%` : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
