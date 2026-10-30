import type { AccountRowData } from "../utils/accountRows";
import { AccountRow } from "./AccountRow";
import { useMoney } from "../utils/money";
import type { DailyPoint } from "../types";
import "./AccountRow.css";

interface Props {
  label: string;
  rows: AccountRowData[];
  currency: string;
  rowRef?: (accountId: string, el: HTMLElement | null) => void;
  /** Historiques journaliers par compte, pour les sparklines. */
  histories?: Record<string, DailyPoint[]>;
  /** Total de la SECTION, pas du patrimoine : le poids répond à « qu'est-ce qui
   *  pèse ici », pas « quelle part de tout ». Absent = colonne masquée. */
  sectionTotal?: number;
  /** Cumul (lecture seule) : lignes sans navigation vers le détail. */
  linkless?: boolean;
}

export function AccountRowGroup({ label, rows, currency, rowRef, histories, sectionTotal, linkless }: Props) {
  const money = useMoney();
  const subtotal = rows.reduce((sum, r) => sum + r.currentBalance, 0);

  return (
    <div className="account-row-group">
      <div className="account-group-head">
        <span>{label}</span>
        <span className="account-group-head-subtotal">{money(subtotal, currency)}</span>
      </div>
      {/* En-têtes de colonnes. Sans eux, la ligne aligne trois nombres en
          pourcentage — objectif, performance, poids — que rien ne distingue.
          C'est ce qui manquait par rapport à la maquette, où c'était un tableau. */}
      <div className="account-row-heads" aria-hidden>
        <span className="account-row-head-name">Compte</span>
        {histories && <span className="account-row-head-spark">Tendance</span>}
        <span className="account-row-head-value">Valeur</span>
        <span className="account-row-head-metric">
          <span>Objectif</span>
          <span>Perf</span>
          {sectionTotal != null && <span>Poids</span>}
        </span>
      </div>
      {rows.map(({ perfPct: _perfPct, ...r }, i) => (
        <AccountRow
          key={r.account.id}
          {...r}
          index={i}
          linkless={linkless}
          currency={currency}
          history={histories?.[r.account.id]}
          weightPct={sectionTotal && sectionTotal > 0 ? (r.currentBalance / sectionTotal) * 100 : undefined}
          rowRef={rowRef ? (el) => rowRef(r.account.id, el) : undefined}
        />
      ))}
    </div>
  );
}
