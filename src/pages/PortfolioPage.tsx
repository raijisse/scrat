import { useAppData } from "../AppDataContext";
import { formatCurrency } from "../utils";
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

  const allLines: FlatLine[] = Object.entries(portfolios).flatMap(([accountId, portfolio]) => {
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
  });

  const totalValue = allLines.reduce(
    (sum, l) => sum + (l.marketValue ?? l.shares * l.avgCost),
    0,
  );
  const totalGain = allLines.reduce((sum, l) => sum + (l.unrealizedGain ?? 0), 0);
  const totalCost = allLines.reduce((sum, l) => sum + l.shares * l.avgCost, 0);
  const totalGainPct = totalCost > 0 ? (totalGain / totalCost) * 100 : 0;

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
