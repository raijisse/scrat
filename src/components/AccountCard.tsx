import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, AccountProjection, MonthlySnapshot, Portfolio, Position } from "../types";
import { ProgressBar } from "./ProgressBar";
import { Sparkline } from "./Sparkline";
import { formatCurrency, themeColor, startOfYearBalance } from "../utils";
import "./AccountCard.css";

interface Props {
  account: Account;
  projection: AccountProjection | undefined;
  snapshots: MonthlySnapshot[];
  portfolio: Portfolio | null;
  currency: string;
  onTargetChanged: () => void;
  portfolioSnapshots: Record<string, number>;
  positions: Position[];
}

export function AccountCard({ account, projection, snapshots, portfolio, currency, onTargetChanged, portfolioSnapshots, positions }: Props) {
  const [editing, setEditing] = useState(false);
  const [targetValue, setTargetValue] = useState("");
  const [editingPosition, setEditingPosition] = useState<string | null>(null);
  const [editShares, setEditShares] = useState("");
  const [editAvgCost, setEditAvgCost] = useState("");
  const [portfolioCollapsed, setPortfolioCollapsed] = useState(true);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  // projection.current_balance already includes portfolio value from backend
  const hasPortfolio = portfolio !== null && portfolio.lines.length > 0;
  const portfolioValue = hasPortfolio ? portfolio.total_value : 0;
  const totalBalance = projection?.current_balance ?? account.initial_balance;
  const cashBalance = totalBalance - portfolioValue;
  const progressPct = (totalBalance / account.target) * 100;
  const soyBalance = startOfYearBalance(account.id, account.initial_balance, snapshots, portfolioSnapshots, positions);
  const annualGap = account.target - soyBalance;
  const annualDone = totalBalance - soyBalance;
  const annualPct = annualGap > 0 ? (annualDone / annualGap) * 100 : (totalBalance >= account.target ? 100 : 0);
  const totalContributions = snapshots.reduce((sum, s) => sum + s.total_contributions, 0);
  // When total_deposits is set, use it for accurate gain: total - deposits
  // Otherwise fall back to portfolio gain (positions only) or snapshot sums
  const totalGains = account.total_deposits != null
    ? totalBalance - account.total_deposits
    : hasPortfolio
      ? portfolio.total_gain
      : snapshots.reduce((sum, s) => sum + s.capital_gain, 0);
  const sparkData = snapshots.map((s) => s.balance);

  if (sparkData.length === 0) {
    sparkData.push(account.initial_balance);
  } else if (hasPortfolio) {
    // Replace last point with total balance (cash + portfolio) for visual consistency
    sparkData[sparkData.length - 1] = totalBalance;
  }

  return (
    <div className="account-card">
      <div className="account-annual">
        <span className="annual-done" style={{ color: themeColor(account.color) }}>
          {annualDone >= 0 ? "+" : ""}{formatCurrency(annualDone, currency)}
        </span>
        <span className="annual-sep"> / </span>
        <span className="annual-gap">{formatCurrency(annualGap > 0 ? annualGap : 0, currency)} à faire</span>
      </div>

      <ProgressBar value={Math.min(annualPct, 100)} color={themeColor(account.color)} showMilestones />

      <div className="account-total">
        {editing ? (
          <form className="inline-edit" onSubmit={async (e) => {
            e.preventDefault();
            const parsed = parseFloat(targetValue);
            if (!parsed) return;
            await invoke("set_account_target", { accountId: account.id, target: parsed });
            setEditing(false);
            onTargetChanged();
          }}>
            <input type="number" value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
              className="inline-edit-input" autoFocus required />
            <button type="submit" className="inline-edit-ok">OK</button>
            <button type="button" className="inline-edit-cancel" onClick={() => setEditing(false)}>✕</button>
          </form>
        ) : (
          <>
            {formatCurrency(totalBalance, currency)}
            <span className="balance-separator"> / </span>
            <span className="balance-target">{formatCurrency(account.target, currency)}</span>
            <span className="total-pct">({progressPct.toFixed(0)}%)</span>
            <button className="edit-btn" onClick={() => {
              setTargetValue(String(account.target));
              setEditing(true);
            }}>✎</button>
          </>
        )}
      </div>

      <div className="account-details">
        {hasPortfolio && (
          <>
            <div className="detail-row">
              <span className="detail-label">espèces</span>
              <span className="detail-value" style={{ color: "var(--text-bright)" }}>
                {formatCurrency(cashBalance, currency)}
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-label">portefeuille</span>
              <span className="detail-value" style={{ color: "var(--text-bright)" }}>
                {formatCurrency(portfolioValue, currency)}
              </span>
            </div>
          </>
        )}
        <div className="detail-row">
          <span className="detail-label">versé</span>
          <span className="detail-value" style={{ color: "var(--text-bright)" }}>
            +{formatCurrency(totalContributions, currency)}
          </span>
        </div>
        <div className="detail-row">
          <span className="detail-label">plus-value</span>
          <span
            className="detail-value"
            style={{ color: totalGains >= 0 ? "var(--green)" : "var(--red)" }}
          >
            {totalGains >= 0 ? "+" : ""}{formatCurrency(totalGains, currency)}
            {account.total_deposits != null && account.total_deposits > 0 &&
              ` (${totalGains >= 0 ? "+" : ""}${(totalGains / account.total_deposits * 100).toFixed(1)}%)`}
          </span>
        </div>
      </div>

      <div className="account-sparkline">
        <Sparkline data={sparkData} color={themeColor(account.color)} />
      </div>

      {hasPortfolio && (
        <div className="portfolio-section">
          <div className="portfolio-toggle" onClick={() => setPortfolioCollapsed(!portfolioCollapsed)}>
            <span className="portfolio-toggle-arrow">{portfolioCollapsed ? "▸" : "▾"}</span>
            <span className="portfolio-toggle-label">Positions ({portfolio.lines.length})</span>
            <span className={`portfolio-toggle-gain ${portfolio.total_gain >= 0 ? "positive" : "negative"}`}>
              {portfolio.total_gain >= 0 ? "+" : ""}{formatCurrency(portfolio.total_gain, currency)}
              {" "}({portfolio.total_gain_pct.toFixed(1)}%)
            </span>
          </div>
          {!portfolioCollapsed && portfolio.lines.map((line) => (
            <div key={line.position.id} className="portfolio-line-wrapper">
              {editingPosition === line.position.id ? (
                <form className="portfolio-edit-form" onSubmit={async (e) => {
                  e.preventDefault();
                  const s = parseFloat(editShares);
                  const c = parseFloat(editAvgCost);
                  if (!s || !c) return;
                  await invoke("update_position", { positionId: line.position.id, shares: s, avgCost: c });
                  setEditingPosition(null);
                  onTargetChanged();
                }}>
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <input type="number" step="any" value={editShares} onChange={(e) => setEditShares(e.target.value)}
                    className="inline-edit-input" placeholder="Parts" required />
                  <input type="number" step="any" value={editAvgCost} onChange={(e) => setEditAvgCost(e.target.value)}
                    className="inline-edit-input" placeholder="PRU" required />
                  <button type="submit" className="inline-edit-ok">OK</button>
                  <button type="button" className="inline-edit-cancel" onClick={() => setEditingPosition(null)}>✕</button>
                </form>
              ) : (
                <div className="portfolio-line">
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <span className="portfolio-shares">{line.position.shares}</span>
                  <span className="portfolio-value">{formatCurrency(line.market_value ?? line.position.shares * line.position.avg_cost, currency)}</span>
                  <span className={`portfolio-gain ${(line.unrealized_gain ?? 0) >= 0 ? "positive" : "negative"}`}>
                    {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{formatCurrency(line.unrealized_gain ?? 0, currency)}
                    {line.unrealized_gain_pct != null && ` (${line.unrealized_gain_pct.toFixed(1)}%)`}
                  </span>
                  {line.change_pct != null && (
                    <span className={`portfolio-day ${line.change_pct >= 0 ? "positive" : "negative"}`}>
                      {line.change_pct >= 0 ? "+" : ""}{line.change_pct.toFixed(2)}%
                    </span>
                  )}
                  <span className="portfolio-actions">
                    <button className="edit-btn" onClick={() => {
                      setEditShares(String(line.position.shares));
                      setEditAvgCost(String(line.position.avg_cost));
                      setEditingPosition(line.position.id);
                    }}>✎</button>
                    {confirmingDelete === line.position.id ? (
                      <>
                        <button className="edit-btn confirm-delete" onClick={async () => {
                          await invoke("delete_position", { positionId: line.position.id });
                          setConfirmingDelete(null);
                          onTargetChanged();
                        }}>✓</button>
                        <button className="edit-btn" onClick={() => setConfirmingDelete(null)}>✕</button>
                      </>
                    ) : (
                      <button className="edit-btn" onClick={() => setConfirmingDelete(line.position.id)}>✕</button>
                    )}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
