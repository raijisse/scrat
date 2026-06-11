import { useNavigate } from "react-router-dom";
import type { Account } from "../types";
import { themeColor } from "../utils";
import { useMoney } from "../utils/money";
import "./AccountRow.css";

export interface AccountRowProps {
  account: Account;
  currentBalance: number;
  progressPct: number;
  perfPct: number | null;
  ownerName: string;
  currency: string;
  mode: "progression" | "perf";
  rowRef?: (el: HTMLElement | null) => void;
}

export function AccountRow({ account, currentBalance, progressPct, perfPct, ownerName, currency, mode, rowRef }: AccountRowProps) {
  const navigate = useNavigate();
  const money = useMoney();
  const dotColor = themeColor(account.color);

  const perfLabel =
    perfPct == null
      ? "—"
      : (perfPct >= 0 ? "+" : "") + perfPct.toFixed(1) + "%";
  const perfClass = perfPct == null ? "" : perfPct >= 0 ? "positive" : "negative";

  return (
    <div
      ref={rowRef}
      className="account-row"
      role="button"
      tabIndex={0}
      onClick={() => navigate(`/comptes/${account.id}`)}
      onKeyDown={(e) => e.key === "Enter" && navigate(`/comptes/${account.id}`)}
    >
      <span className="account-row-dot" style={{ background: dotColor }} aria-hidden />
      <span className="account-row-info">
        <span className="account-row-name">{account.label}</span>
        <span className="account-row-owner">{ownerName}</span>
      </span>
      <span className="account-row-value">{money(currentBalance, currency)}</span>
      <span className="account-row-metric">
        {mode === "progression" ? (
          <>
            <span className="account-row-gauge" aria-hidden>
              <span className="account-row-gauge-fill" style={{ width: `${Math.min(progressPct, 100)}%` }} />
            </span>
            <span className="account-row-pct violet">{progressPct.toFixed(0)}%</span>
          </>
        ) : (
          <span className={`account-row-perf ${perfClass}`}>{perfLabel}</span>
        )}
      </span>
    </div>
  );
}
