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
}

export function AccountCard({ account, projection, snapshots, currency }: Props) {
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
        <span className="balance-target">{formatCurrency(account.target, currency)}</span>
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
