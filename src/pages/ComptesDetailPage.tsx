import { useState, useRef } from "react";
import { useParams, Navigate, Link, useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { invoke } from "../invoke-adapter";
import { accountEntriesNewestFirst } from "../utils/accountHistory";
import { sidebarSection } from "../utils";
import { useMoney } from "../utils/money";
import { lastCash } from "../utils/cash";
import { isTauri } from "../platform";
import { PositionEditor } from "../components/PositionEditor";
import { PositionForm } from "../components/PositionForm";
import { buildChartPoints } from "../utils/chartSeries";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { ProgressBar } from "../components/ProgressBar";
import { EnvelopeEditModal } from "../components/EnvelopeEditModal";
import { FoyerPanel } from "../components/FoyerPanel";
import { GeoDonut } from "../components/GeoDonut";
import { GeoMap } from "../components/GeoMap";
import { GeoZoneEditor } from "../components/GeoZoneEditor";
import { computeGeoBreakdown } from "../utils/geo";
import { resolveZones, type ZoneWeight } from "../utils/tickerGeo";
import { loadOverrides, saveOverride, clearOverride, type Overrides } from "../utils/geoOverrides";
import type { MaturityStatus, TaxSaving } from "../types";
import "./ComptesDetailPage.css";

export function ComptesDetailPage() {
  const money = useMoney();
  const navigate = useNavigate();
  const { accountId } = useParams();
  const { accounts, entries, snapshots, projection, currency, deleteEntry, reload, maturities, households, currentProfile, taxSavings, ceilingStatus, profiles, portfolios, accountHistory } = useAppData();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [envelopeEditing, setEnvelopeEditing] = useState(false);
  const [overrides, setOverrides] = useState<Overrides>(() => loadOverrides());
  const [editingTicker, setEditingTicker] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: "buy" | "sell" | "correct"; positionId: string } | null>(null);
  const [addingPosition, setAddingPosition] = useState(false);
  const [cashEditing, setCashEditing] = useState(false);
  const [cashDraft, setCashDraft] = useState("");
  const [objEditing, setObjEditing] = useState(false);
  const [objDraft, setObjDraft] = useState("");
  const deletingRef = useRef(false);

  const account = accounts.find((a) => a.id === accountId);
  if (!account) return <Navigate to="/" replace />;

  const currentCash = lastCash(account.id, entries, accounts);

  const maturity = maturities.find((m) => m.account_id === account.id);

  // PER fiscal panel: find the household containing currentProfile
  const perHousehold = households.find((h) =>
    h.declarants.some((d) => d.profile_id === currentProfile)
  );
  const perSaving: TaxSaving | null = perHousehold
    ? (taxSavings.find((s) => s.household_id === perHousehold.id) ?? {
        household_id: perHousehold.id,
        total_deductible: 0,
        total_saving: 0,
        per_declarant: [],
        marginal_rate: 0,
        complete: false,
      })
    : null;

  // Portfolio positions for investment accounts
  const portfolio = portfolios[account.id] ?? null;
  const isInvestmentAccount = sidebarSection(account.envelope_type) === "investissements";
  const hasPositions = isInvestmentAccount && portfolio !== null && portfolio.lines.length > 0;

  // Geographic repartition, scoped to this account's lines
  const resolve = (t: string) => resolveZones(t, overrides);
  const geo = hasPositions
    ? computeGeoBreakdown(
        portfolio.lines.map((l) => ({
          ticker: l.position.ticker,
          marketValue: l.market_value,
          shares: l.position.shares,
          avgCost: l.position.avg_cost,
        })),
        resolve,
      )
    : null;
  const uniqueTickers = hasPositions ? [...new Set(portfolio.lines.map((l) => l.position.ticker))] : [];
  const handleGeoSave = (ticker: string, weights: ZoneWeight[]) => setOverrides(saveOverride(ticker, weights));
  const handleGeoReset = (ticker: string) => setOverrides(clearOverride(ticker));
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

  const backPath = sidebarSection(account.envelope_type) === "investissements" ? "/investissements" : "/livrets";
  const backLabel = sidebarSection(account.envelope_type) === "investissements" ? "Actions & Fonds" : "Livrets";

  const proj = projection?.per_account.find((p) => p.account_id === account.id);
  const current = proj?.current_balance ?? account.initial_balance;
  const aFaire = Math.max(account.target - current, 0);

  // Total versé = total_deposits override, else initial + Σ monthly contributions
  // (same formula as buildAccountRows, kept consistent across the app).
  const versed =
    account.total_deposits ??
    account.initial_balance +
      snapshots.filter((s) => s.account_id === account.id).reduce((sum, s) => sum + s.total_contributions, 0);

  const ops = accountEntriesNewestFirst(entries, account.id);
  const accountChartPoints = buildChartPoints(accountHistory[account.id] ?? []);
  const hasHeroChart = accountChartPoints.length >= 2;

  return (
    <div className="compte-detail">
      <Link to={backPath} className="compte-detail-back">← {backLabel}</Link>

      <div className={hasHeroChart ? "compte-detail-hero compte-detail-hero--with-chart" : "compte-detail-hero"}>
        {hasHeroChart && (
          <div className="compte-detail-hero-chart">
            <NetWorthAreaChart data={accountChartPoints} currency={currency} background />
          </div>
        )}

        <header className="compte-detail-head">
          <span className="account-dot" style={{ background: sidebarSection(account.envelope_type) === "investissements" ? "var(--section-invest)" : "var(--section-livrets)" }} aria-hidden />
          <h1>{account.label}</h1>
          {maturity && (
            <div className="compte-detail-maturity">
              {maturity.needs_opening_date && isTauri ? (
                <button className="edit-btn" onClick={() => setEnvelopeEditing(true)}>{maturityLine(maturity)}</button>
              ) : (
                <span>{maturityLine(maturity)}</span>
              )}
            </div>
          )}
          {isTauri && (
            <button className="edit-btn compte-detail-envelope-btn" title="Modifier l'enveloppe fiscale" aria-label="Modifier l'enveloppe fiscale" onClick={() => setEnvelopeEditing(true)}>✎</button>
          )}
        </header>

        <div className="compte-detail-summary">
          <div><span className="cd-label">Solde</span><b>{money(current, currency)}</b></div>
          <div><span className="cd-label">Total versé</span><b>{money(versed, currency)}</b></div>
          <div>
            <span className="cd-label">Objectif</span>
            {objEditing ? (
              <span className="cd-obj-edit">
                <input className="form-input" type="number" step="any" aria-label="Objectif" value={objDraft} onChange={(e) => setObjDraft(e.target.value)} />
                <button className="form-submit" onClick={async () => {
                  const v = parseFloat(objDraft);
                  if (!Number.isFinite(v) || v < 0) { setObjDraft(String(account.target)); return; }
                  await invoke("set_account_target", { accountId: account.id, target: v });
                  await reload();
                  setObjEditing(false);
                }}>OK</button>
              </span>
            ) : (
              <b>
                {money(account.target, currency)}
                {isTauri && <button className="edit-btn" aria-label="Modifier l'objectif" onClick={() => { setObjDraft(String(account.target)); setObjEditing(true); }}>✎</button>}
                {isTauri && account.target > 0 && (
                  <button className="edit-btn" aria-label="Supprimer l'objectif" onClick={async () => {
                    await invoke("set_account_target", { accountId: account.id, target: 0 });
                    await reload();
                  }}>✕</button>
                )}
              </b>
            )}
          </div>
          <div><span className="cd-label">Reste à faire</span><b>{aFaire > 0 ? money(aFaire, currency) : <span className="cd-done">objectif atteint</span>}</b></div>
        </div>
      </div>

      {account.target > 0 && (
        <div className="compte-detail-progress">
          {/* ProgressBar renders its own % label — no extra caption needed */}
          <ProgressBar value={(current / account.target) * 100} color="var(--violet)" />
        </div>
      )}

      {account.envelope_type === "per" && perHousehold && perSaving && (
        <div className="compte-detail-foyer">
          <FoyerPanel
            household={perHousehold}
            saving={perSaving}
            ceiling={ceilingStatus.find((c) => c.household_id === perHousehold.id)}
            profiles={profiles}
            currency={currency}
          />
        </div>
      )}

      {isInvestmentAccount && (
        <div className="compte-detail-cash">
          <span className="cd-label">Cash disponible</span>
          {cashEditing ? (
            <span className="compte-detail-cash-edit">
              <input className="form-input" type="number" step="any" aria-label="Cash disponible" value={cashDraft} onChange={(e) => setCashDraft(e.target.value)} />
              <button className="form-submit" onClick={async () => {
                const v = parseFloat(cashDraft);
                if (!Number.isFinite(v)) { setCashDraft(String(currentCash)); return; }
                await invoke("add_entry", { accountId: account.id, date: new Date().toISOString().slice(0, 10), contribution: 0, balance: v, deductible: false });
                await reload();
                setCashEditing(false);
              }}>OK</button>
            </span>
          ) : (
            <>
              <b>{money(currentCash, currency)}</b>
              {isTauri && <button className="edit-btn" aria-label="Modifier le cash" onClick={() => { setCashDraft(String(currentCash)); setCashEditing(true); }}>✎</button>}
            </>
          )}
        </div>
      )}

      {hasPositions && (
        <details className="compte-detail-portfolio" open>
          <summary className="compte-detail-portfolio-toggle">
            Positions ({portfolio.lines.length})
            <span className={`compte-detail-portfolio-gain ${portfolio.total_gain >= 0 ? "positive" : "negative"}`}>
              {portfolio.total_gain >= 0 ? "+" : ""}{money(portfolio.total_gain, currency)}
              {" "}({portfolio.total_gain_pct.toFixed(1)}%)
            </span>
          </summary>
          <div className="compte-detail-portfolio-header" aria-hidden>
            <span>Ligne</span>
            <span className="pf-num">Parts</span>
            <span>Poids</span>
            <span className="pf-num">Valeur</span>
            <span className="pf-num">+/−</span>
            <span className="pf-num">Jour</span>
          </div>
          {portfolio.lines.map((line) => {
            const value = line.market_value ?? line.position.shares * line.position.avg_cost;
            const weightPct = portfolio.total_value > 0 ? (value / portfolio.total_value) * 100 : 0;
            return (
              <div key={line.position.id} className="compte-detail-portfolio-row">
                <div className="compte-detail-portfolio-line">
                  <span className="portfolio-name">
                    <span className="portfolio-ticker">{line.position.ticker}</span>
                    <span className="portfolio-label">{line.position.label}</span>
                  </span>
                  <span className="portfolio-shares pf-num">{line.position.shares}</span>
                  <span className="portfolio-weight">
                    <span className="pf-weight-pct">{weightPct.toFixed(0)} %</span>
                    <span className="pf-weight-bar"><span style={{ width: `${Math.min(100, weightPct)}%` }} /></span>
                  </span>
                  <span className="portfolio-value pf-num">{money(value, currency)}</span>
                  <span className={`portfolio-gain pf-num ${(line.unrealized_gain ?? 0) >= 0 ? "positive" : "negative"}`}>
                    {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{money(line.unrealized_gain ?? 0, currency)}
                    {line.unrealized_gain_pct != null && ` (${line.unrealized_gain_pct.toFixed(1)}%)`}
                  </span>
                  {line.change_pct != null ? (
                    <span className={`portfolio-day pf-num ${line.change_pct >= 0 ? "positive" : "negative"}`}>
                      {line.change_pct >= 0 ? "+" : ""}{line.change_pct.toFixed(2)}%
                    </span>
                  ) : (
                    <span className="portfolio-day pf-num">—</span>
                  )}
                </div>
                {isTauri && (
                  <span className="portfolio-actions">
                    <button aria-label={`Acheter ${line.position.ticker}`} onClick={() => setEditor({ mode: "buy", positionId: line.position.id })}>Acheter</button>
                    <button aria-label={`Vendre ${line.position.ticker}`} onClick={() => setEditor({ mode: "sell", positionId: line.position.id })}>Vendre</button>
                    <button aria-label={`Corriger ${line.position.ticker}`} onClick={() => setEditor({ mode: "correct", positionId: line.position.id })}>⋯</button>
                  </span>
                )}
                {editor?.positionId === line.position.id && (
                  <PositionEditor
                    accountId={account.id}
                    mode={editor.mode}
                    position={line.position}
                    livePrice={line.current_price}
                    currentCash={currentCash}
                    onDone={() => reload()}
                    onClose={() => setEditor(null)}
                  />
                )}
              </div>
            );
          })}
          <div className="compte-detail-portfolio-total">
            <span className="cd-label">Total portefeuille</span>
            <b>{money(portfolio.total_value, currency)}</b>
          </div>
        </details>
      )}

      {/* Add-position affordance: available for any investment account, even
          one with no positions yet (the global portfolio tab was removed). */}
      {isInvestmentAccount && isTauri && (
        addingPosition ? (
          <div className="compte-detail-add-position">
            <div className="compte-detail-add-head">
              <span>Acheter une position</span>
              <button className="edit-btn" aria-label="Fermer" onClick={() => setAddingPosition(false)}>✕</button>
            </div>
            <PositionForm accounts={[account]} portfolios={portfolio ? { [account.id]: portfolio } : {}} onPositionAdded={() => { setAddingPosition(false); reload(); }} />
          </div>
        ) : (
          <button className="compte-detail-add-btn" onClick={() => setAddingPosition(true)}>+ Acheter une position</button>
        )
      )}

      {hasPositions && geo && (
        <section className="compte-detail-geo">
          <h2 className="compte-detail-geo-title">Répartition géographique</h2>
          <div className="compte-detail-geo-grid">
            <GeoDonut breakdown={geo} currency={currency} />
            <GeoMap breakdown={geo} />
          </div>
          <ul className="geo-assets">
            {uniqueTickers.map((ticker) => {
              const zones = resolve(ticker);
              const label = zones.length === 1 ? zones[0].zone : `${zones.length} zones`;
              return (
                <li key={ticker} className="geo-asset-row">
                  <span className="geo-asset-ticker">{ticker}</span>
                  <button className="geo-asset-badge" onClick={() => setEditingTicker(ticker)}>
                    {label} ✎
                  </button>
                  {editingTicker === ticker && (
                    <GeoZoneEditor
                      ticker={ticker}
                      current={zones}
                      onSave={handleGeoSave}
                      onReset={handleGeoReset}
                      onClose={() => setEditingTicker(null)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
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

      {isTauri && (
        <div className="compte-detail-danger">
          {confirmingDelete ? (
            <span className="compte-detail-danger-confirm">
              Supprimer {account.label} et tout son historique ? Irréversible.
              <button className="op-confirm-yes" onClick={async () => {
                try {
                  await invoke("delete_account", { accountId: account.id });
                  // Navigate BEFORE reload: reload() drops the deleted account from
                  // state, and this page's `if (!account) return <Navigate to="/">`
                  // guard would fire first, landing on the dashboard instead of the
                  // section. Leaving the page first avoids that stale-account render.
                  navigate(backPath);
                  reload();
                } catch {
                  setConfirmingDelete(false); // backend failed — don't leave the confirm UI stuck
                }
              }}>Confirmer</button>
              <button className="op-confirm-no" aria-label="Annuler" onClick={() => setConfirmingDelete(false)}>✕</button>
            </span>
          ) : (
            <button className="compte-detail-delete-btn" onClick={() => setConfirmingDelete(true)}>Supprimer ce compte</button>
          )}
        </div>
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
