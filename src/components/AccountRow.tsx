import { useNavigate } from "react-router-dom";
import type { Account } from "../types";
import { themeColor } from "../utils";
import { useMoney } from "../utils/money";
import { usePerfUnit } from "../PerfUnitContext";
import { formatPerf } from "../utils/accountRows";
import "./AccountRow.css";

export interface AccountRowProps {
  account: Account;
  currentBalance: number;
  progressPct: number;
  gainEur: number;
  lifetimeVersed: number;
  ownerName: string;
  currency: string;
  mode: "progression" | "perf";
  rowRef?: (el: HTMLElement | null) => void;
}

export function AccountRow({ account, currentBalance, progressPct, gainEur, lifetimeVersed, ownerName, currency, mode, rowRef }: AccountRowProps) {
  const navigate = useNavigate();
  const money = useMoney();
  const { unit, toggleUnit } = usePerfUnit();
  const dotColor = themeColor(account.color);

  const perfLabel = formatPerf(gainEur, lifetimeVersed, unit, money, currency);
  const perfClass =
    lifetimeVersed <= 0 ? "" : gainEur >= 0 ? "positive" : "negative";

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
          <span
            className={`account-row-perf ${perfClass}`}
            role="button"
            tabIndex={0}
            title="Cliquer pour basculer % / €"
            style={{ cursor: "pointer" }}
            onClick={(e) => { e.stopPropagation(); toggleUnit(); }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); toggleUnit(); } }}
          >
            {perfLabel}
          </span>
        )}
      </span>
    </div>
  );
}
