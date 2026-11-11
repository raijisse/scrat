import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { accountTitleLayoutId, routeTransition, staggerDelay, uiTransition } from "../motion";
import type { Account } from "../types";
import { sidebarSection } from "../utils";
import { useMoney } from "../utils/money";
import { usePerfUnit } from "../PerfUnitContext";
import { formatPerf } from "../utils/accountRows";
import "./AccountRow.css";
import { Money } from "./Money";
import { Sparkline } from "./Sparkline";
import type { DailyPoint } from "../types";
import { fmtPct } from "../utils/format";

export interface AccountRowProps {
  account: Account;
  currentBalance: number;
  progressPct: number;
  gainEur: number;
  lifetimeVersed: number;
  ownerName: string;
  currency: string;
  rowRef?: (el: HTMLElement | null) => void;
  /** Rang dans la liste — donne son délai à la cascade d'entrée. */
  index?: number;
  /** Historique journalier du compte, pour le sparkline. */
  history?: DailyPoint[];
  /** Part de ce compte dans le total de la page. Absent = colonne masquée. */
  weightPct?: number;
  /** Cumul (lecture seule) : ligne agrégée, ni cliquable ni navigable. */
  linkless?: boolean;
}

export function AccountRow({ account, currentBalance, progressPct, gainEur, lifetimeVersed, ownerName, currency, rowRef, index = 0, history, weightPct, linkless }: AccountRowProps) {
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
    <motion.div
      ref={rowRef}
      className={`account-row${linkless ? " linkless" : ""}`}
      onClick={linkless ? undefined : open}
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...uiTransition, delay: staggerDelay(index) }}
    >
      <span className="account-row-dot" style={{ background: dotColor }} aria-hidden />
      <span className="account-row-info">
        {/* layoutId : ce libellé et le <h1> de ComptesDetailPage sont le MÊME
            objet aux yeux de framer-motion. À la navigation, il se déplace et
            change d'échelle au lieu de disparaître pour être remplacé — c'est
            ce qui fait qu'on ne perd pas des yeux le compte qu'on vient
            d'ouvrir. Un compte n'est rendu que par une seule page à la fois
            (/investissements, /livrets ou /crypto), donc l'id reste unique. */}
        {linkless ? (
          <span className="account-row-name">{account.label}</span>
        ) : (
          <motion.button
            layoutId={accountTitleLayoutId(account.id)}
            transition={routeTransition}
            type="button"
            className="account-row-name"
            onClick={(e) => { e.stopPropagation(); open(); }}
          >
            {account.label}
          </motion.button>
        )}
        <span className="account-row-owner">{ownerName}</span>
      </span>
      {history && history.length > 1 && (
        <span className="account-row-spark" aria-hidden>
          <Sparkline points={history} />
        </span>
      )}
      <button type="button" className="account-row-value" title="Cliquer pour basculer % / €" onClick={toggle}>
        <Money value={currentBalance} currency={currency} className="num-sm" />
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
            <span className={`account-row-pct num${progressPct >= 100 ? " reached" : ""}`}>
              {fmtPct(progressPct, { decimals: 0 })}
            </span>
          </>
        ) : (
          <span className="account-row-pct num">—</span>
        )}
        <button type="button" className={`account-row-perf num ${perfClass}`} title="Cliquer pour basculer % / €" onClick={toggle}>
          {perfLabel}
        </button>
        {weightPct != null && (
          <span className="account-row-weight num" title="Part de ce compte dans la section">
            {fmtPct(weightPct, { decimals: 0 })}
          </span>
        )}
      </span>
    </motion.div>
  );
}
