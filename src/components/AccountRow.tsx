import { useNavigate } from "react-router-dom";
import type { Account } from "../types";
import { sidebarSection } from "../utils";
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
  rowRef?: (el: HTMLElement | null) => void;
}

export function AccountRow({ account, currentBalance, progressPct, gainEur, lifetimeVersed, ownerName, currency, rowRef }: AccountRowProps) {
  const navigate = useNavigate();
  const money = useMoney();
  const { unit, toggleUnit } = usePerfUnit();
  const section = sidebarSection(account);
  const dotColor =
    section === "investissements" ? "var(--section-invest)" :
    section === "crypto" ? "var(--section-crypto)" :
    "var(--section-livrets)";
  const perfLabel = formatPerf(gainEur, lifetimeVersed, unit, money, currency);
  const perfClass = lifetimeVersed <= 0 ? "" : gainEur >= 0 ? "positive" : "negative";
  const toggle = (e: React.MouseEvent) => { e.stopPropagation(); toggleUnit(); };

  return (
    <div ref={rowRef} className="account-row" role="button" tabIndex={0}
      onClick={() => navigate(`/comptes/${account.id}`)}
      onKeyDown={(e) => e.key === "Enter" && navigate(`/comptes/${account.id}`)}>
      <span className="account-row-dot" style={{ background: dotColor }} aria-hidden />
      <span className="account-row-info">
        <span className="account-row-name">{account.label}</span>
        <span className="account-row-owner">{ownerName}</span>
      </span>
      <span className="account-row-value" title="Cliquer pour basculer % / €" style={{ cursor: "pointer" }} onClick={toggle}>
        {money(currentBalance, currency)}
      </span>
      <span className="account-row-metric">
        {account.target > 0 ? (
          <>
            <span className="account-row-gauge" aria-hidden>
              <span className="account-row-gauge-fill" style={{ width: `${Math.min(progressPct, 100)}%` }} />
            </span>
            <span className="account-row-pct violet">{progressPct.toFixed(0)}%</span>
          </>
        ) : (
          <span className="account-row-pct">—</span>
        )}
        <span className={`account-row-perf ${perfClass}`} title="Cliquer pour basculer % / €" style={{ cursor: "pointer" }} onClick={toggle}>
          {perfLabel}
        </span>
      </span>
    </div>
  );
}
