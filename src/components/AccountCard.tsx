import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, AccountProjection, MonthlySnapshot } from "../types";
import { ProgressBar } from "./ProgressBar";
import { Sparkline } from "./Sparkline";
import { formatCurrency, themeColor } from "../utils";
import "./AccountCard.css";

interface Props {
  account: Account;
  projection: AccountProjection | undefined;
  snapshots: MonthlySnapshot[];
  currency: string;
  onTargetChanged: () => void;
}

export function AccountCard({ account, projection, snapshots, currency, onTargetChanged }: Props) {
  const [editing, setEditing] = useState(false);
  const [targetValue, setTargetValue] = useState("");

  const currentBalance = projection?.current_balance ?? account.initial_balance;
  const progressPct = (currentBalance / account.target) * 100;
  const totalContributions = snapshots.reduce((sum, s) => sum + s.total_contributions, 0);
  const totalGains = snapshots.reduce((sum, s) => sum + s.capital_gain, 0);
  const sparkData = snapshots.map((s) => s.balance);

  if (sparkData.length === 0) {
    sparkData.push(account.initial_balance);
  }

  return (
    <div className="account-card">
      <div className="account-balance">
        <span className="balance-current" style={{ color: themeColor(account.color) }}>
          {formatCurrency(currentBalance, currency)}
        </span>
        <span className="balance-separator"> / </span>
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
            <span className="balance-target">{formatCurrency(account.target, currency)}</span>
            <button className="edit-btn" onClick={() => {
              setTargetValue(String(account.target));
              setEditing(true);
            }}>✎</button>
          </>
        )}
      </div>

      <ProgressBar value={progressPct} color={themeColor(account.color)} showMilestones />

      <div className="account-details">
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
          </span>
        </div>
      </div>

      <div className="account-sparkline">
        <Sparkline data={sparkData} color={themeColor(account.color)} />
      </div>
    </div>
  );
}
