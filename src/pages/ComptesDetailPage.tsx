import { useState, useRef } from "react";
import { useParams, Navigate, Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { accountTitleLayoutId, routeTransition } from "../motion";
import { useAppData } from "../AppDataContext";
import { invoke } from "../invoke-adapter";
import { accountEntriesNewestFirst } from "../utils/accountHistory";
import { sidebarSection } from "../utils";
import { useMoney } from "../utils/money";
import { lastCash } from "../utils/cash";
import { PositionEditor } from "../components/PositionEditor";
import { PositionForm } from "../components/PositionForm";
import { CashEditor } from "../components/CashEditor";
import { EntryForm } from "../components/EntryForm";
import { buildChartPoints, formatCumulative, formatAnnualized, showAnnualized, returnSpanLabel } from "../utils/chartSeries";
import { sortPositionLines, nextPositionSort, type PositionSort, type SortCol } from "../utils/portfolioSort";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { ProgressBar } from "../components/ProgressBar";
import { AccountEditModal } from "../components/AccountEditModal";
import { DeleteAccountModal } from "../components/DeleteAccountModal";
import { FoyerPanel } from "../components/FoyerPanel";
import { HouseholdModal } from "../components/HouseholdModal";
import { GeoDonut } from "../components/GeoDonut";
import { GeoMap } from "../components/GeoMap";
import { GeoZoneEditor } from "../components/GeoZoneEditor";
import { computeGeoBreakdown } from "../utils/geo";
import { resolveZones, type ZoneWeight } from "../utils/tickerGeo";
import { loadOverrides, saveOverride, clearOverride, type Overrides } from "../utils/geoOverrides";
import type { MaturityStatus, TaxSaving } from "../types";
import "./ComptesDetailPage.css";
import "./section-page.css";
import { Icon } from "../components/icons/Icon";
import { fmtDate, fmtNumber, fmtPct } from "../utils/format";

// En-têtes cliquables du tableau de positions (ordre = colonnes affichées).
const POSITION_HEADERS: { col: SortCol; label: string; numeric?: boolean }[] = [
  { col: "name", label: "Ligne" },
  { col: "shares", label: "Parts", numeric: true },
  { col: "weight", label: "Poids" },
  { col: "value", label: "Valeur", numeric: true },
  { col: "gain", label: "+/−", numeric: true },
  { col: "day", label: "Jour", numeric: true },
];

export function ComptesDetailPage() {
  const money = useMoney();
  const navigate = useNavigate();
  const { accountId } = useParams();
  const { accounts, entries, snapshots, projection, currency, deleteEntry, reload, maturities, households, currentProfile, taxSavings, ceilingStatus, profiles, portfolios, accountHistory, accountReturns } = useAppData();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [envelopeEditing, setEnvelopeEditing] = useState(false);
  const [overrides, setOverrides] = useState<Overrides>(() => loadOverrides());
  const [editingTicker, setEditingTicker] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: "buy" | "sell" | "correct"; positionId: string } | null>(null);
  const [addingPosition, setAddingPosition] = useState(false);
  // Tri des positions, persisté par appareil (Poids décroissant par défaut).
  const [sort, setSort] = useState<PositionSort>(() => {
    try {
      const raw = localStorage.getItem("scrat.positions.sort");
      if (raw) {
        const p = JSON.parse(raw);
        const cols = ["name", "shares", "weight", "value", "gain", "day"];
        if (p && cols.includes(p.col) && (p.dir === "asc" || p.dir === "desc")) return p as PositionSort;
      }
    } catch { /* ancienne valeur / corrompue → défaut */ }
    return { col: "weight", dir: "desc" };
  });
  const toggleSort = (col: SortCol) => setSort((prev) => {
    const next = nextPositionSort(prev, col);
    try { localStorage.setItem("scrat.positions.sort", JSON.stringify(next)); } catch { /* best-effort */ }
    return next;
  });
  const [addingEntry, setAddingEntry] = useState(false);
  const [objEditing, setObjEditing] = useState(false);
  const [objDraft, setObjDraft] = useState("");
  const [foyerEditing, setFoyerEditing] = useState(false);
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
  const section = sidebarSection(account);
  // A crypto account holds positions like an investment account — it must still
  // render its portfolio/positions/CashEditor (only invest vs. livret differ).
  const isInvestmentAccount = section === "investissements" || section === "crypto";
  const hasPositions = isInvestmentAccount && portfolio !== null && portfolio.lines.length > 0;

  // Money-weighted return (XIRR): cumulative + span is the primary value,
  // same v2 convention as the Hero (annualized secondary only past 1 year).
  // Distinct metric from portfolio.total_gain below (unrealized gain on
  // current positions) — hence the explicit tooltip.
  const accStat = isInvestmentAccount ? accountReturns[account.id] : undefined;
  const accCumul = formatCumulative(accStat);
  const accAnnual = showAnnualized(accStat) ? formatAnnualized(accStat) : undefined;
  const accSpan = returnSpanLabel(accStat);
  const sortedLines = hasPositions ? sortPositionLines(portfolio.lines, sort.col, sort.dir) : [];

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

  const backPath =
    section === "investissements" ? "/investissements" :
    section === "crypto" ? "/crypto" :
    "/livrets";
  const backLabel =
    section === "investissements" ? "Actions & Fonds" :
    section === "crypto" ? "Crypto" :
    "Livrets";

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
          <span className="account-dot" style={{ background: section === "investissements" ? "var(--section-invest)" : section === "crypto" ? "var(--section-crypto)" : "var(--section-livrets)" }} aria-hidden />
          {/* L'autre extrémité du fil : même layoutId que le libellé de la ligne
              dans AccountRow. Voir src/motion.ts. */}
          <motion.h1 layoutId={accountTitleLayoutId(account.id)} transition={routeTransition}>
            {account.label}
          </motion.h1>
          {maturity && (
            <div className="compte-detail-maturity">
              {maturity.needs_opening_date ? (
                <button className="edit-btn" onClick={() => setEnvelopeEditing(true)}>{maturityLine(maturity)}</button>
              ) : (
                <span>{maturityLine(maturity)}</span>
              )}
            </div>
          )}
          <button className="edit-btn compte-detail-envelope-btn" title="Éditer le compte" aria-label="Éditer le compte" onClick={() => setEnvelopeEditing(true)}><Icon name="edit" /></button>
        </header>
      </div>

      {/* ÉTAGE 1b — les mesures. Sorties du héros : la courbe y est une couche
          de fond en position absolue, et elle passait DERRIÈRE les tuiles, ce
          qui brouillait les deux. */}
      <div className="compte-detail-summary">
          <div><span className="cd-label">Solde</span><b>{money(current, currency)}</b></div>
          {accCumul && (
            <div
              className="compte-detail-return"
              title="Rendement money-weighted (XIRR) depuis l'ouverture du compte — inclut le timing des versements"
            >
              <span className="cd-label">Rendement</span>
              <b className={accCumul.startsWith("+") ? "positive" : "negative"}>{accCumul}{accSpan ? ` · ${accSpan}` : ""}</b>
              {accAnnual && <small style={{ opacity: 0.7, marginLeft: 6 }}>{accAnnual}</small>}
            </div>
          )}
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
                <button className="edit-btn" aria-label="Modifier l'objectif" onClick={() => { setObjDraft(String(account.target)); setObjEditing(true); }}><Icon name="edit" /></button>
                {account.target > 0 && (
                  <button className="edit-btn" aria-label="Supprimer l'objectif" onClick={async () => {
                    await invoke("set_account_target", { accountId: account.id, target: 0 });
                    await reload();
                  }}><Icon name="close" /></button>
                )}
              </b>
            )}
          </div>
          <div><span className="cd-label">Reste à faire</span><b>{aFaire > 0 ? money(aFaire, currency) : <span className="cd-done">objectif atteint</span>}</b></div>
      </div>

      {account.target > 0 && (
        <div className="compte-detail-progress">
          {/* ProgressBar renders its own % label — no extra caption needed */}
          <ProgressBar value={(current / account.target) * 100} color="var(--violet)" />
        </div>
      )}

      {foyerEditing && (
        <HouseholdModal
          profiles={profiles}
          household={perHousehold ?? null}
          onClose={() => setFoyerEditing(false)}
          onSaved={() => { setFoyerEditing(false); reload(); }}
        />
      )}

      {/* ÉTAGE 2 — « de quoi c'est fait ». Le portefeuille prend la largeur,
          l'enveloppe et le foyer fiscal tiennent la colonne étroite. La classe
          --solo retombe sur une colonne quand il n'y a rien à droite. */}
      <div className={`compte-detail-cols${account.envelope_type === "per" ? "" : " compte-detail-cols--solo"}`}>
        <div className="compte-detail-col">
      {isInvestmentAccount && (
        <CashEditor
          accountId={account.id}
          currentCash={currentCash}
          currency={currency}
          positions={(portfolio?.lines ?? []).map((l) => ({ id: l.position.id, ticker: l.position.ticker, label: l.position.label, shares: l.position.shares, avgCost: l.position.avg_cost, currentPrice: l.current_price }))}
          isPer={account.envelope_type === "per"}
          onDone={() => reload()}
        />
      )}

      {hasPositions && (
        <details className="compte-detail-portfolio" open>
          <summary className="compte-detail-portfolio-toggle">
            Positions ({portfolio.lines.length})
            <span className={`compte-detail-portfolio-gain ${portfolio.total_gain >= 0 ? "positive" : "negative"}`}>
              {portfolio.total_gain >= 0 ? "+" : ""}{money(portfolio.total_gain, currency)}
              {" "}({fmtPct(portfolio.total_gain_pct)})
            </span>
          </summary>
          <div className="compte-detail-portfolio-header">
            {POSITION_HEADERS.map(({ col, label, numeric }) => (
              <button
                key={label}
                type="button"
                className={`pf-th${numeric ? " pf-num" : ""}${sort.col === col ? " active" : ""}`}
                aria-pressed={sort.col === col}
                aria-label={`Trier par ${label}`}
                onClick={() => toggleSort(col)}
              >
                {label}{sort.col === col ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
              </button>
            ))}
          </div>
          {sortedLines.map((line) => {
            const value = line.market_value ?? line.position.shares * line.position.avg_cost;
            const weightPct = portfolio.total_value > 0 ? (value / portfolio.total_value) * 100 : 0;
            return (
              <div key={line.position.id} className="compte-detail-portfolio-row">
                <div className="compte-detail-portfolio-line">
                  <span className="portfolio-name">
                    <span className="portfolio-ticker">{line.position.ticker}</span>
                    <span className="portfolio-label">{line.position.label}</span>
                  </span>
                  <span className="portfolio-shares pf-num">{fmtNumber(line.position.shares, { maxDecimals: 6 })}</span>
                  <span className="portfolio-weight">
                    <span className="pf-weight-pct">{fmtPct(weightPct, { decimals: 0 })}</span>
                    <span className="pf-weight-bar"><span style={{ width: `${Math.min(100, weightPct)}%` }} /></span>
                  </span>
                  <span className="portfolio-value pf-num">{money(value, currency)}</span>
                  <span className={`portfolio-gain pf-num ${(line.unrealized_gain ?? 0) >= 0 ? "positive" : "negative"}`}>
                    {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{money(line.unrealized_gain ?? 0, currency)}
                    {line.unrealized_gain_pct != null && ` (${fmtPct(line.unrealized_gain_pct)})`}
                  </span>
                  {line.change_pct != null ? (
                    <span className={`portfolio-day pf-num ${line.change_pct >= 0 ? "positive" : "negative"}`}>
                      {fmtPct(line.change_pct, { decimals: 2, signed: true })}
                    </span>
                  ) : (
                    <span className="portfolio-day pf-num">—</span>
                  )}
                </div>
                <span className="portfolio-actions">
                  <button aria-label={`Acheter ${line.position.ticker}`} onClick={() => setEditor({ mode: "buy", positionId: line.position.id })}>Acheter</button>
                  <button aria-label={`Vendre ${line.position.ticker}`} onClick={() => setEditor({ mode: "sell", positionId: line.position.id })}>Vendre</button>
                  <button aria-label={`Corriger ${line.position.ticker}`} onClick={() => setEditor({ mode: "correct", positionId: line.position.id })}>⋯</button>
                </span>
                {editor?.positionId === line.position.id && (
                  <PositionEditor
                    accountId={account.id}
                    mode={editor.mode}
                    position={line.position}
                    livePrice={line.current_price}
                    currentCash={currentCash}
                    currency={currency}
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
      {isInvestmentAccount && (
        addingPosition ? (
          <div className="compte-detail-add-position">
            <div className="compte-detail-add-head">
              <span>Acheter une position</span>
              <button className="edit-btn" aria-label="Fermer" onClick={() => setAddingPosition(false)}><Icon name="close" /></button>
            </div>
            <PositionForm accounts={[account]} portfolios={portfolio ? { [account.id]: portfolio } : {}} onPositionAdded={() => { setAddingPosition(false); reload(); }} />
          </div>
        ) : (
          <button className="compte-detail-add-btn" onClick={() => setAddingPosition(true)}>+ Acheter une position</button>
        )
      )}

        </div>

        {account.envelope_type === "per" && (
          <aside className="compte-detail-col compte-detail-aside">
            {perHousehold && perSaving ? (
              <FoyerPanel
                household={perHousehold}
                saving={perSaving}
                ceiling={ceilingStatus.find((c) => c.household_id === perHousehold.id)}
                profiles={profiles}
                currency={currency}
                onEdit={() => setFoyerEditing(true)}
              />
            ) : (
              <button className="section-page-add" onClick={() => setFoyerEditing(true)}>+ Configurer mon foyer fiscal</button>
            )}
          </aside>
        )}
      </div>

      {/* ÉTAGE 3 — « où c'est investi ». Pleine largeur : la carte est dessinée
          en 480×250 et était écrasée dans une demi-colonne de 720px. */}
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
                    {label} <Icon name="edit" size={12} />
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
              <span className="op-date">{fmtDate(e.date)}</span>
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
                  <button className="op-confirm-no" aria-label="Annuler la suppression" onClick={() => setConfirmingId(null)}><Icon name="close" /></button>
                </span>
              ) : (
                <button className="op-delete" aria-label="Supprimer l'opération" onClick={() => setConfirmingId(e.id)}><Icon name="trash" /></button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isInvestmentAccount && (
        <div className="compte-detail-add-entry">
          {addingEntry ? (
            <EntryForm accounts={[account]} onEntryAdded={() => { setAddingEntry(false); reload(); }} />
          ) : (
            <button className="section-page-add" data-tour="add-entry" onClick={() => setAddingEntry(true)}>+ Opération</button>
          )}
        </div>
      )}

      <div className="compte-detail-danger">
        <button className="compte-detail-delete-btn" onClick={() => setConfirmingDelete(true)}>Supprimer ce compte</button>
      </div>

      {confirmingDelete && (
        <DeleteAccountModal
          accountLabel={account.label}
          onClose={() => setConfirmingDelete(false)}
          onConfirm={async () => {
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
          }}
        />
      )}

      {envelopeEditing && (
        <AccountEditModal
          account={account}
          onClose={() => setEnvelopeEditing(false)}
          onSaved={() => reload()}
        />
      )}
    </div>
  );
}
