import { useState, useRef } from "react";
import { useParams, Navigate, Link } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { accountEntriesNewestFirst } from "../utils/accountHistory";
import { startOfYearBalance, themeColor } from "../utils";
import { useMoney } from "../utils/money";
import { isTauri } from "../platform";
import { Sparkline } from "../components/Sparkline";
import { EnvelopeEditModal } from "../components/EnvelopeEditModal";
import type { MaturityStatus } from "../types";
import "./ComptesDetailPage.css";

export function ComptesDetailPage() {
  const money = useMoney();
  const { accountId } = useParams();
  const { accounts, entries, projection, snapshots, portfolioSnapshots, currency, deleteEntry, reload, maturities, households, currentProfile } = useAppData();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [envelopeEditing, setEnvelopeEditing] = useState(false);
  const deletingRef = useRef(false);

  const account = accounts.find((a) => a.id === accountId);
  if (!account) return <Navigate to="/comptes" replace />;

  const maturity = maturities.find((m) => m.account_id === account.id);
  const inCouple = households.some(
    (h) => h.declarants.length >= 2 && h.declarants.some((d) => d.profile_id === currentProfile)
  );

  function maturityLine(m: MaturityStatus): string {
    const isAv = m.envelope_type === "assurance_vie";
    if (m.needs_opening_date) return "Date d'ouverture à renseigner";
    if (m.matured) {
      return isAv
        ? `Abattement actif ✓${m.opening_year ? ` (depuis ${m.opening_year})` : ""}`
        : `Exonéré d'IR ✓${m.opening_year ? ` depuis ${m.opening_year}` : ""}`;
    }
    const total = m.months_remaining ?? 0;
    const y = Math.floor(total / 12);
    const mo = total % 12;
    const when =
      [y > 0 ? `${y} an${y > 1 ? "s" : ""}` : "", mo > 0 ? `${mo} mois` : ""].filter(Boolean).join(" ") ||
      "moins d'un mois";
    if (isAv) {
      const ab = inCouple ? "9 200 € (couple)" : "4 600 €";
      return `Abattement ${ab} dans ${when}`;
    }
    return `Exonération d'IR dans ${when}`;
  }

  const proj = projection?.per_account.find((p) => p.account_id === account.id);
  const current = proj?.current_balance ?? account.initial_balance;
  const soy = startOfYearBalance(account.id, account.initial_balance, snapshots, portfolioSnapshots);
  const aFaire = Math.max(account.target - soy, 0);

  const ops = accountEntriesNewestFirst(entries, account.id);
  const chartData = ops.map((e) => e.balance).reverse();

  return (
    <div className="compte-detail">
      <Link to="/comptes" className="compte-detail-back">← Comptes</Link>

      <header className="compte-detail-head">
        <span className="account-dot" style={{ background: themeColor(account.color) }} aria-hidden />
        <h1>{account.label}</h1>
        {isTauri && (
          <button
            className="edit-btn"
            title="Modifier l'enveloppe fiscale"
            aria-label="Modifier l'enveloppe fiscale"
            onClick={() => setEnvelopeEditing(true)}
          >
            ✎ enveloppe
          </button>
        )}
      </header>

      {maturity && (
        <div className="compte-detail-maturity">
          {maturity.needs_opening_date && isTauri ? (
            <button className="edit-btn" onClick={() => setEnvelopeEditing(true)}>
              {maturityLine(maturity)}
            </button>
          ) : (
            <span>{maturityLine(maturity)}</span>
          )}
        </div>
      )}

      <div className="compte-detail-summary">
        <div><span className="cd-label">Solde</span><b>{money(current, currency)}</b></div>
        <div><span className="cd-label">Objectif</span><b>{money(account.target, currency)}</b></div>
        <div><span className="cd-label">À faire</span><b>{aFaire > 0 ? money(aFaire, currency) : "objectif atteint"}</b></div>
      </div>

      {chartData.length >= 2 && (
        <div className="compte-detail-chart">
          <Sparkline data={chartData} color={themeColor(account.color)} width={320} height={64} />
        </div>
      )}

      <h2 className="compte-detail-ops-title">Opérations</h2>
      {ops.length === 0 ? (
        <p className="compte-detail-empty">Aucune opération.</p>
      ) : (
        <ul className="compte-detail-ops">
          {ops.map((e) => (
            <li key={e.id} className="compte-detail-op" data-testid="op-row">
              <span className="op-date">{e.date}</span>
              <span className="op-contrib">{e.contribution >= 0 ? "+" : ""}{money(e.contribution, currency)}</span>
              <span className="op-balance">{money(e.balance, currency)}</span>
              {confirmingId === e.id ? (
                <span className="op-confirm">
                  <button className="op-confirm-yes" onClick={async () => {
                    if (deletingRef.current) return;
                    deletingRef.current = true;
                    setConfirmingId(null);
                    try { await deleteEntry(e.id); } finally { deletingRef.current = false; }
                  }}>Confirmer</button>
                  <button className="op-confirm-no" aria-label="Annuler la suppression" onClick={() => setConfirmingId(null)}>✕</button>
                </span>
              ) : (
                <button className="op-delete" aria-label="Supprimer l'opération" onClick={() => setConfirmingId(e.id)}>🗑</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {envelopeEditing && (
        <EnvelopeEditModal
          account={account}
          onClose={() => setEnvelopeEditing(false)}
          onSaved={() => reload()}
        />
      )}
    </div>
  );
}
