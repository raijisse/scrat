import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useReadOnly } from "../utils/offline";
import { useMoney } from "../utils/money";
import { lastCash } from "../utils/cash";
import { computeReviewState, formatAgo } from "../utils/accountRecency";
import { CashEditor } from "../components/CashEditor";
import { sidebarSection } from "../utils";
import "./FaireLePointPage.css";
import "./section-page.css";

function recencyTint(days: number | null): "fresh" | "warm" | "faded" {
  if (days == null) return "faded";
  if (days < 30) return "fresh";
  if (days < 90) return "warm";
  return "faded";
}

function recencyLabel(daysSince: number | null, hasLivePositions: boolean): string {
  if (hasLivePositions) return "auto — valeur en temps réel";
  if (daysSince == null) return "jamais saisi";
  if (daysSince === 0) return "à jour aujourd'hui";
  return `dernière MAJ il y a ${formatAgo(daysSince)}`;
}

export function FaireLePointPage() {
  const { accounts, entries, allPositions, currency, reload, projection } = useAppData();
  const money = useMoney();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const [openId, setOpenId] = useState<string | null>(null);

  const now = useMemo(() => new Date(), []); // figé au montage (cohérent avec le nudge)
  const { perAccount } = computeReviewState(accounts, entries, allPositions, now);

  return (
    <div className="point-page">
      <div className="section-page-header">
        <h1>Faire le point</h1>
      </div>

      {perAccount.length === 0 ? (
        <p className="section-page-empty">Aucun compte</p>
      ) : (
        <ul className="point-list">
          {perAccount.map((r) => {
            const account = accounts.find((a) => a.id === r.accountId);
            if (!account) return null;
            const cashValue = lastCash(account.id, entries, accounts);
            const displayValue =
              projection?.per_account.find((p) => p.account_id === account.id)?.current_balance ?? cashValue;
            const open = openId === account.id;
            return (
              <li key={r.accountId} className="point-row">
                <div className="point-row-head">
                  <div className="point-row-info">
                    <span className="point-row-label">{account.label}</span>
                    <span className={`point-row-recency point-recency-${recencyTint(r.daysSince)}`}>
                      {recencyLabel(r.daysSince, r.hasLivePositions)}
                    </span>
                  </div>
                  <span className="point-row-value">{money(displayValue, currency)}</span>
                  {r.hasLivePositions ? (
                    <button
                      type="button"
                      className="point-row-action"
                      onClick={() => navigate(`/comptes/${account.id}`)}
                    >
                      Ouvrir le détail →
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="point-row-action"
                      disabled={readOnly}
                      onClick={() => setOpenId(open ? null : account.id)}
                    >
                      {open ? "Fermer" : "Mettre à jour"}
                    </button>
                  )}
                </div>
                {open && !r.hasLivePositions && (
                  <CashEditor
                    accountId={account.id}
                    currentCash={cashValue}
                    currency={currency}
                    positions={[]}
                    isPer={account.envelope_type === "per"}
                    isInterest={sidebarSection(account.envelope_type) === "livrets"}
                    initialCorrectBalance={cashValue}
                    onDone={() => { setOpenId(null); reload(); }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
