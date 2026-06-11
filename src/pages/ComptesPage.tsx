import { useEffect, useRef, useState } from "react";
import { TotalCard } from "../components/TotalCard";
import { AccountCard } from "../components/AccountCard";
import { CollapsedAccountsBanner } from "../components/CollapsedAccountsBanner";
import { MonthlyChart } from "../components/MonthlyChart";
import { useAppData } from "../AppDataContext";
import { sortAccountsByProgressAsc, partitionAccountsByCompletion } from "../utils/accounts";
import { themeColor } from "../utils";
import "./ComptesPage.css";

export function ComptesPage() {
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, entries, currency, envelopeSummaries, households, taxSavings,
    currentProfile, reload, lastChangedAccountId, clearLastChanged,
  } = useAppData();

  // Derive the current declarant's PER tax-saving row (per-declarant aggregate).
  const currentHousehold = households.find((h) =>
    h.declarants.some((d) => d.profile_id === currentProfile),
  );
  const currentTaxSaving = currentHousehold
    ? taxSavings.find((ts) => ts.household_id === currentHousehold.id)
    : undefined;
  const currentPerDeclarant = currentTaxSaving?.per_declarant.find(
    (d) => d.profile_id === currentProfile,
  );

  const [expandedCompleted, setExpandedCompleted] = useState(false);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!lastChangedAccountId) return;
    const card = cardRefs.current[lastChangedAccountId];
    if (!card) return;
    requestAnimationFrame(() => {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      const account = accounts.find((a) => a.id === lastChangedAccountId);
      if (account) {
        card.style.setProperty("--highlight-color", themeColor(account.color));
      }
      card.classList.remove("card-highlight");
      void card.getBoundingClientRect(); // force reflow so the animation restarts
      card.classList.add("card-highlight");
    });
    const t = setTimeout(() => clearLastChanged(), 1100);
    return () => clearTimeout(t);
  }, [lastChangedAccountId, clearLastChanged, accounts]);

  const perAccount = projection?.per_account ?? [];
  const { active, completed } = partitionAccountsByCompletion(accounts, perAccount);
  const sortedActive = sortAccountsByProgressAsc(active, perAccount);
  const sortedCompleted = sortAccountsByProgressAsc(completed, perAccount);

  const visible = expandedCompleted ? [...sortedActive, ...sortedCompleted] : sortedActive;

  return (
    <div className="comptes-page">
      {projection && (
        <TotalCard
          projection={projection}
          snapshots={snapshots}
          currency={currency}
          accounts={accounts}
          portfolioSnapshots={portfolioSnapshots}
          livePortfolioValues={Object.fromEntries(
            Object.entries(portfolios).map(([id, p]) => [id, p.total_value])
          )}
          positions={allPositions}
        />
      )}

      <header className="section-divider">
        <span>Comptes</span>
        <span className="section-sort">tri: <b>% asc</b></span>
      </header>

      <div className="comptes-grid">
        {visible.map((account) => {
          const acctProj = perAccount.find((p) => p.account_id === account.id);
          const acctSnaps = snapshots.filter((s) => s.account_id === account.id);
          return (
            <div
              key={account.id}
              ref={(el) => { cardRefs.current[account.id] = el; }}
            >
              <AccountCard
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
                  currentPerDeclarant &&
                  currentPerDeclarant.deductible > 0
                    ? { deductible: currentPerDeclarant.deductible, saving: currentPerDeclarant.saving }
                    : undefined
                }
              />
            </div>
          );
        })}
      </div>

      <CollapsedAccountsBanner
        accounts={sortedCompleted}
        expanded={expandedCompleted}
        onToggle={() => setExpandedCompleted((v) => !v)}
      />

      <header className="section-divider">
        <span>Évolution mensuelle</span>
      </header>
      <div className="comptes-chart-wrap">
        <MonthlyChart
          accounts={accounts}
          snapshots={snapshots}
          entries={entries}
          totalTarget={projection?.total_target ?? 0}
          currency={currency}
          portfolios={portfolios}
          portfolioSnapshots={portfolioSnapshots}
        />
      </div>
    </div>
  );
}
