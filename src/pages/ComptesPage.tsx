import { useRef, useState } from "react";
import { TotalCard } from "../components/TotalCard";
import { AccountCard } from "../components/AccountCard";
import { CollapsedAccountsBanner } from "../components/CollapsedAccountsBanner";
import { MonthlyChart } from "../components/MonthlyChart";
import { useAppData } from "../AppDataContext";
import { sortAccountsByProgressAsc, partitionAccountsByCompletion } from "../utils/accounts";
import "./ComptesPage.css";

export function ComptesPage() {
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, entries, currency, reload,
  } = useAppData();

  const [expandedCompleted, setExpandedCompleted] = useState(false);
  // Card refs map — reserved for smart scroll after entry add (wired in Task 14).
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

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
        />
      </div>
    </div>
  );
}
