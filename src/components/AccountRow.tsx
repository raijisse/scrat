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
  const open = () => navigate(`/comptes/${account.id}`);

  // La ligne portait role="button" + tabIndex sur sa div. Depuis que la bascule
  // % / € est un vrai <button>, ce montage imbriquait de l'interactif dans de
  // l'interactif — invalide, et les lecteurs d'écran n'en tirent rien de bon.
  // Le libellé du compte porte désormais l'action : c'est lui qu'on atteint au
  // clavier. Le clic sur toute la ligne reste, en confort souris uniquement.
  return (
    <div ref={rowRef} className="account-row" onClick={open}>
      <span className="account-row-dot" style={{ background: dotColor }} aria-hidden />
      <span className="account-row-info">
        <button
          type="button"
          className="account-row-name"
          onClick={(e) => { e.stopPropagation(); open(); }}
        >
          {account.label}
        </button>
        <span className="account-row-owner">{ownerName}</span>
      </span>
      <button type="button" className="account-row-value" title="Cliquer pour basculer % / €" onClick={toggle}>
        {money(currentBalance, currency)}
      </button>
      <span className="account-row-metric">
        {account.target > 0 ? (
          <>
            <span className="account-row-gauge" aria-hidden>
              <span
                className="account-row-gauge-fill"
                style={{ transform: `scaleX(${Math.min(progressPct, 100) / 100})` }}
              />
            </span>
            <span className="account-row-pct violet">{progressPct.toFixed(0)}%</span>
          </>
        ) : (
          <span className="account-row-pct">—</span>
        )}
        <button type="button" className={`account-row-perf ${perfClass}`} title="Cliquer pour basculer % / €" onClick={toggle}>
          {perfLabel}
        </button>
      </span>
    </div>
  );
}
