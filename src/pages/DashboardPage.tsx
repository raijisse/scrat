import { useState } from "react";
import { Link } from "react-router-dom";
import { Hero } from "../components/Hero";
import { AccountCard } from "../components/AccountCard";
import { CompactBarChart } from "../components/CompactBarChart";
import { YearlyCheckpoints } from "../components/YearlyCheckpoints";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { HouseholdModal } from "../components/HouseholdModal";
import { FoyerPanel } from "../components/FoyerPanel";
import { useAppData } from "../AppDataContext";
import { sortAccountsByProgressAsc, partitionAccountsByCompletion } from "../utils/accounts";
import { computeUltimateMonthlyGrowth, computeYearlyCheckpoints } from "../utils/projections";
import { startOfYearBalance } from "../utils";
import { useMoney } from "../utils/money";
import { isTauri } from "../platform";
import type { Household } from "../types";
import "./DashboardPage.css";

const TOP_N = 3;

export function DashboardPage() {
  const money = useMoney();
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, currency, ultimateTarget, netWorth, properties, propertyUpdates,
    envelopeSummaries, households, taxSavings, ceilingStatus, profiles, currentProfile, reload,
  } = useAppData();

  // Derive the current declarant's PER tax-saving row (per-declarant aggregate).
  const dashCurrentHousehold = households.find((h) =>
    h.declarants.some((d) => d.profile_id === currentProfile),
  );
  const dashCurrentTaxSaving = dashCurrentHousehold
    ? taxSavings.find((ts) => ts.household_id === dashCurrentHousehold.id)
    : undefined;
  const dashCurrentPerDeclarant = dashCurrentTaxSaving?.per_declarant.find(
    (d) => d.profile_id === currentProfile,
  );
  const [showHouseholdModal, setShowHouseholdModal] = useState(false);
  const [editingHousehold, setEditingHousehold] = useState<Household | null>(null);

  const perAccount = projection?.per_account ?? [];
  const { active } = partitionAccountsByCompletion(accounts, perAccount);
  const sorted = sortAccountsByProgressAsc(active, perAccount);
  const top = sorted.slice(0, TOP_N);
  const remaining = sorted.length - top.length;

  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;
  const totalSoy = accounts.reduce(
    (sum, a) => sum + startOfYearBalance(a.id, a.initial_balance, snapshots, portfolioSnapshots, allPositions),
    0,
  );
  const annualGap = projection ? projection.total_target - totalSoy : 0;
  const annualDone = projection ? projection.total_current - totalSoy : 0;
  const annualPctText = projection
    ? annualGap > 0
      ? `${Math.max(0, (annualDone / annualGap) * 100).toFixed(0)}%`
      : "100%"
    : "—";
  // Ultimate-target projection: when will the user reach their long-term goal?
  // Either the user-set deadline year, or compute it at current monthly pace.
  const monthlyGrowth = computeUltimateMonthlyGrowth(projection, properties, propertyUpdates);
  const ultimateCheckpoints = ultimateTarget
    ? computeYearlyCheckpoints(netWorthValue, monthlyGrowth, ultimateTarget.amount)
    : [];
  const objectiveLabel = ultimateTarget?.target_date
    ? new Date(ultimateTarget.target_date).getFullYear().toString()
    : ultimateCheckpoints.length > 0
      ? ultimateCheckpoints[ultimateCheckpoints.length - 1].year.toString()
      : "—";

  // 12-month chart: snapshot.balance is cash-only; we add the portfolio snapshot
  // for that month to get the real total per account. For the latest month we
  // override with projection.total_current to reflect live portfolio prices.
  const MONTH_FR = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Aoû", "Sep", "Oct", "Nov", "Déc"];
  const monthData: { label: string; value: number }[] = (() => {
    const months = [...new Set(snapshots.map((s) => s.month))].sort();
    if (months.length === 0) return [];
    const lastMonth = months[months.length - 1];
    return months.slice(-12).map((m) => {
      const [, mm] = m.split("-");
      const idx = parseInt(mm, 10) - 1;
      let value: number;
      if (m === lastMonth && projection) {
        value = projection.total_current;
      } else {
        value = accounts.reduce((sum, a) => {
          const snap = snapshots.find((s) => s.month === m && s.account_id === a.id);
          const cash = snap?.balance ?? 0;
          const portfolioValue = portfolioSnapshots[`${m}_${a.id}`] ?? 0;
          return sum + cash + portfolioValue;
        }, 0);
      }
      return { label: MONTH_FR[idx] ?? m, value };
    });
  })();

  // Delta this month (approx): last snapshot total minus previous
  let monthDelta: number | undefined;
  if (monthData.length >= 2) {
    monthDelta = monthData[monthData.length - 1].value - monthData[monthData.length - 2].value;
  }

  return (
    <div className="dashboard-page">
      <Hero
        netWorth={netWorthValue}
        currency={currency}
        annualPctText={annualPctText}
        objectiveLabel={objectiveLabel}
        monthDelta={monthDelta}
      />

      {isTauri && households.length === 0 && (
        <div className="dashboard-section">
          <button
            className="dashboard-fiscal-cta"
            onClick={() => setShowHouseholdModal(true)}
          >
            Configurer mon foyer fiscal
          </button>
        </div>
      )}

      {households.length > 0 && (
        <section className="dashboard-section">
          <header className="section-divider">
            <span>Foyer fiscal · économie d'impôt</span>
          </header>
          <div className="dashboard-foyer-grid">
            {households.map((h) => {
              const saving = taxSavings.find((s) => s.household_id === h.id) ?? {
                household_id: h.id,
                total_deductible: 0,
                total_saving: 0,
                per_declarant: [],
                marginal_rate: 0,
                complete: false,
              };
              return (
                <div key={h.id} className="dashboard-foyer-item">
                  <FoyerPanel
                    household={h}
                    saving={saving}
                    profiles={profiles}
                    currency={currency}
                    ceiling={ceilingStatus.find((c) => c.household_id === h.id)}
                  />
                  {isTauri && (
                    <button
                      className="edit-btn foyer-edit-btn"
                      aria-label={`Modifier ${h.label}`}
                      onClick={() => setEditingHousehold(h)}
                    >
                      ✎
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="dashboard-section">
        <header className="section-divider">
          <span>Comptes · attention</span>
          <span className="section-sort">tri: <b>% asc</b></span>
        </header>
        <EnvelopeTypingBanner accounts={accounts} onChanged={() => reload()} />
        <div className="dashboard-cards-grid">
          {top.map((account) => {
            const acctProj = perAccount.find((p) => p.account_id === account.id);
            const acctSnaps = snapshots.filter((s) => s.account_id === account.id);
            return (
              <AccountCard
                key={account.id}
                account={account}
                projection={acctProj}
                snapshots={acctSnaps}
                portfolio={portfolios[account.id] ?? null}
                currency={currency}
                onTargetChanged={() => reload()}
                portfolioSnapshots={portfolioSnapshots}
                positions={allPositions}
                envelopeSummary={envelopeSummaries.find((s) => s.account_id === account.id)}
                perSaving={
                  account.envelope_type === "per" &&
                  dashCurrentPerDeclarant &&
                  dashCurrentPerDeclarant.deductible > 0
                    ? { deductible: dashCurrentPerDeclarant.deductible, saving: dashCurrentPerDeclarant.saving }
                    : undefined
                }
              />
            );
          })}
        </div>
        {remaining > 0 && (
          <Link to="/comptes" className="dashboard-more">
            + {remaining} autre{remaining > 1 ? "s" : ""} compte{remaining > 1 ? "s" : ""} ▸
          </Link>
        )}
      </section>

      <section className="dashboard-section">
        <header className="section-divider">
          <span>Évolution · 12 mois</span>
          {monthDelta !== undefined && (
            <span className={`section-delta ${monthDelta >= 0 ? "positive" : "negative"}`}>
              {monthDelta >= 0 ? "+" : ""}{money(monthDelta, currency)}
            </span>
          )}
        </header>
        <div className="dashboard-chart-wrap">
          <CompactBarChart data={monthData} currency={currency} ariaLabel="Évolution sur 12 mois" />
        </div>
      </section>

      {ultimateTarget && (
        <>
          <div className="dashboard-ultimate">
            <Link to="/patrimoine" className="dashboard-ultimate-link" aria-label="Voir l'objectif long-terme">
              <span className="ultimate-label">Objectif long-terme</span>
              <span className="ultimate-value">
                {money(netWorthValue, currency)} / {money(ultimateTarget.amount, currency)}
              </span>
              <span className="ultimate-pct">
                {((netWorthValue / ultimateTarget.amount) * 100).toFixed(0)}%
              </span>
            </Link>
            <Link
              to="/patrimoine"
              className="dashboard-ultimate-edit"
              aria-label="Modifier l'objectif long-terme"
              title="Modifier"
            >
              ✎
            </Link>
          </div>

          {ultimateCheckpoints.length > 0 && (
            <section className="dashboard-section">
              <header className="section-divider">
                <span>Projections au rythme actuel</span>
              </header>
              <YearlyCheckpoints
                checkpoints={ultimateCheckpoints}
                currency={currency}
                max={6}
              />
            </section>
          )}
        </>
      )}
      {showHouseholdModal && (
        <HouseholdModal
          profiles={profiles}
          household={null}
          onClose={() => setShowHouseholdModal(false)}
          onSaved={() => reload()}
        />
      )}
      {editingHousehold && (
        <HouseholdModal
          profiles={profiles}
          household={editingHousehold}
          onClose={() => setEditingHousehold(null)}
          onSaved={() => { setEditingHousehold(null); reload(); }}
        />
      )}
    </div>
  );
}
