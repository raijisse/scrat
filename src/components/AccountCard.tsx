import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "../invoke-adapter";
import type { Account, AccountProjection, EnvelopeSummary, MonthlySnapshot, Portfolio, Position } from "../types";
import { Sparkline } from "./Sparkline";
import { themeColor, startOfYearBalance } from "../utils";
import { useMoney } from "../utils/money";
import "./AccountCard.css";

interface Props {
  account: Account;
  projection: AccountProjection | undefined;
  snapshots: MonthlySnapshot[];
  portfolio: Portfolio | null;
  currency: string;
  onTargetChanged: () => void;
  portfolioSnapshots: Record<string, number>;
  positions: Position[];
  envelopeSummary?: EnvelopeSummary;
  /**
   * Per-declarant PER tax-saving data. When provided (and deductible > 0), a
   * "Versé déductible / éco. impôt" line is shown on the card.
   *
   * NOTE: This is a *per-declarant* aggregate across ALL of the declarant's PER
   * accounts. If the declarant holds multiple PERs the same figures will appear
   * on each card — acceptable V1 limitation; per-account attribution is left for
   * a future iteration.
   */
  perSaving?: { deductible: number; saving: number };
}

export function AccountCard({ account, projection, snapshots, portfolio, currency, onTargetChanged, portfolioSnapshots, envelopeSummary, perSaving }: Props) {
  const navigate = useNavigate();
  const money = useMoney();
  const [editing, setEditing] = useState(false);
  const [targetValue, setTargetValue] = useState("");
  const [editingPosition, setEditingPosition] = useState<string | null>(null);
  const [editShares, setEditShares] = useState("");
  const [editAvgCost, setEditAvgCost] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  const hasPortfolio = portfolio !== null && portfolio.lines.length > 0;
  const totalBalance = projection?.current_balance ?? account.initial_balance;
  const progressPct = (totalBalance / account.target) * 100;

  // à faire = objectif annuel depuis le début d'année (target − début),
  // cohérent avec la carte Total. On mesure l'écart entre l'objectif et
  // la balance en début d'année (snapshot de janvier ou initial_balance).
  const annualGap = Math.max(0, account.target - startOfYearBalance(account.id, account.initial_balance, snapshots, portfolioSnapshots));

  // Versé affiché = contributions de l'année en cours uniquement (annuel).
  // Plus-value affichée = gain lifetime (depuis le début du tracking).
  // Mix volontaire : annuel pour les flux ("ce que j'ai versé cette année",
  // "ce qu'il me reste pour l'objectif annuel"), lifetime pour la perf
  // ("combien mes investissements ont gagné en tout").
  const yearPrefix = String(new Date().getFullYear());
  const annualContributions = snapshots
    .filter((s) => s.month.startsWith(yearPrefix))
    .reduce((sum, s) => sum + s.total_contributions, 0);

  // Lifetime versé baseline pour la plus-value : user-curated total_deposits
  // s'il est défini (captures les versements pré-tracking), sinon
  // initial_balance + somme des contributions snapshot.
  const snapshotContributions = snapshots.reduce((sum, s) => sum + s.total_contributions, 0);
  const lifetimeVersed = account.total_deposits ?? (account.initial_balance + snapshotContributions);

  // Plus-value = (encours + espèces) - lifetime versé. Captures dividendes
  // réinvestis, intérêts capitalisés, effets de change comme partie du gain.
  const totalGains = totalBalance - lifetimeVersed;

  // Portfolio breakdown (only shown for accounts that hold positions)
  const portfolioValue = hasPortfolio ? portfolio.total_value : 0;
  const cashBalance = totalBalance - portfolioValue;

  const sparkData = snapshots.map((s) => s.balance);
  if (sparkData.length === 0) sparkData.push(account.initial_balance);
  else if (hasPortfolio) sparkData[sparkData.length - 1] = totalBalance;

  const dotColor = themeColor(account.color);
  const pctClass = progressPct >= 100 ? "done" : progressPct < 40 ? "warn" : "";

  return (
    <article className="account-card account-card-clickable" onClick={() => navigate(`/comptes/${account.id}`)}>
      <header className="account-card-head">
        <span className="account-dot" style={{ background: dotColor }} aria-hidden />
        <span className="account-name">{account.label}</span>
        {envelopeSummary && envelopeSummary.envelope_type !== "other" && (
          <span className="account-envelope-badge">{envelopeSummary.label}</span>
        )}
        {envelopeSummary?.near_limit && (
          <span className="account-envelope-warn">Plafond à {envelopeSummary.pct.toFixed(0)}%</span>
        )}
        <span className={`account-pct ${pctClass}`}>{progressPct.toFixed(0)}%</span>
      </header>

      <div className="account-balance">
        {totalBalance >= 0 ? money(totalBalance, currency) : "—"}
        <span className="account-balance-target"> / {money(account.target, currency)}</span>
        {!editing && (
          <button
            className="edit-btn"
            onClick={(e) => { e.stopPropagation(); setTargetValue(String(account.target)); setEditing(true); }}
            aria-label="Modifier l'objectif"
          >
            ✎
          </button>
        )}
      </div>

      {editing && (
        <form
          className="inline-edit"
          onClick={(e) => e.stopPropagation()}
          onSubmit={async (e) => {
            e.preventDefault();
            const parsed = parseFloat(targetValue);
            if (isNaN(parsed)) return;
            await invoke("set_account_target", { accountId: account.id, target: parsed });
            setEditing(false);
            onTargetChanged();
          }}
        >
          <input
            type="number"
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            className="inline-edit-input"
            autoFocus
            required
          />
          <button type="submit" className="inline-edit-ok">OK</button>
          <button type="button" className="inline-edit-cancel" onClick={() => setEditing(false)}>✕</button>
        </form>
      )}

      <div className="account-bar">
        <div className="account-bar-fill" style={{ width: `${Math.min(progressPct, 100)}%` }} />
      </div>

      {envelopeSummary?.plafond != null && (
        <div className="account-plafond">
          <div className="account-plafond-label">
            Plafond légal — {money(envelopeSummary.plafond, currency)}
          </div>
          <div className="account-plafond-bar">
            <div className="account-plafond-fill" style={{ width: `${Math.min(envelopeSummary.pct, 100)}%` }} />
          </div>
          <div className="account-plafond-rest">
            Reste {money(envelopeSummary.remaining, currency)}
          </div>
        </div>
      )}

      <div className="account-meta">
        <span>
          <b>{annualContributions >= 0 ? "+" : ""}{money(annualContributions, currency)}</b> versé
          {" · "}<span className="account-meta-faint">{money(lifetimeVersed, currency)} depuis l'ouverture</span>
        </span>
        <span>
          <b className={totalGains >= 0 ? "positive" : "negative"}>
            {totalGains >= 0 ? "+" : ""}{money(totalGains, currency)}
          </b> plus-value
        </span>
        <span>
          {annualGap > 0
            ? <><b>{money(annualGap, currency)}</b> à faire</>
            : "objectif atteint"}
        </span>
      </div>

      {perSaving && perSaving.deductible > 0 && (
        <div className="account-per-saving">
          Versé déductible : {money(perSaving.deductible, currency)} · éco. impôt − {money(perSaving.saving, currency)}
        </div>
      )}

      {hasPortfolio && (
        <div className="account-meta account-meta-secondary">
          <span><b>{money(cashBalance, currency)}</b> espèces</span>
          <span><b>{money(portfolioValue, currency)}</b> portefeuille</span>
        </div>
      )}

      {hasPortfolio && (
        <details className="account-portfolio" onClick={(e) => e.stopPropagation()}>
          <summary className="account-portfolio-toggle">
            Positions ({portfolio.lines.length})
            <span className={`account-portfolio-gain ${portfolio.total_gain >= 0 ? "positive" : "negative"}`}>
              {portfolio.total_gain >= 0 ? "+" : ""}{money(portfolio.total_gain, currency)}
              {" "}({portfolio.total_gain_pct.toFixed(1)}%)
            </span>
          </summary>

          {portfolio.lines.map((line) => (
            <div key={line.position.id} className="portfolio-line-wrapper">
              {editingPosition === line.position.id ? (
                <form
                  className="portfolio-edit-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const s = parseFloat(editShares);
                    const c = parseFloat(editAvgCost);
                    if (!s || !c) return;
                    await invoke("update_position", { positionId: line.position.id, shares: s, avgCost: c });
                    setEditingPosition(null);
                    onTargetChanged();
                  }}
                >
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <input type="number" step="any" value={editShares} onChange={(e) => setEditShares(e.target.value)} className="inline-edit-input" placeholder="Parts" required />
                  <input type="number" step="any" value={editAvgCost} onChange={(e) => setEditAvgCost(e.target.value)} className="inline-edit-input" placeholder="PRU" required />
                  <button type="submit" className="inline-edit-ok">OK</button>
                  <button type="button" className="inline-edit-cancel" onClick={() => setEditingPosition(null)}>✕</button>
                </form>
              ) : (
                <div className="portfolio-line">
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <span className="portfolio-shares">{line.position.shares}</span>
                  <span className="portfolio-value">{money(line.market_value ?? line.position.shares * line.position.avg_cost, currency)}</span>
                  <span className={`portfolio-gain ${(line.unrealized_gain ?? 0) >= 0 ? "positive" : "negative"}`}>
                    {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{money(line.unrealized_gain ?? 0, currency)}
                    {line.unrealized_gain_pct != null && ` (${line.unrealized_gain_pct.toFixed(1)}%)`}
                  </span>
                  {line.change_pct != null && (
                    <span className={`portfolio-day ${line.change_pct >= 0 ? "positive" : "negative"}`}>
                      {line.change_pct >= 0 ? "+" : ""}{line.change_pct.toFixed(2)}%
                    </span>
                  )}
                  <span className="portfolio-actions">
                    <button className="edit-btn" onClick={() => { setEditShares(String(line.position.shares)); setEditAvgCost(String(line.position.avg_cost)); setEditingPosition(line.position.id); }}>✎</button>
                    {confirmingDelete === line.position.id ? (
                      <>
                        <button className="edit-btn confirm-delete" onClick={async () => { await invoke("delete_position", { positionId: line.position.id }); setConfirmingDelete(null); onTargetChanged(); }}>✓</button>
                        <button className="edit-btn" onClick={() => setConfirmingDelete(null)}>✕</button>
                      </>
                    ) : (
                      <button className="edit-btn" onClick={() => setConfirmingDelete(line.position.id)}>✕</button>
                    )}
                  </span>
                </div>
              )}
            </div>
          ))}
        </details>
      )}

      <div className="account-sparkline">
        <Sparkline data={sparkData} color={dotColor} />
      </div>

    </article>
  );
}
