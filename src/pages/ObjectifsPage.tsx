import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { AnnualObjectives } from "../components/AnnualObjectives";
import { useAppData } from "../AppDataContext";
import { computeAnnualProgress } from "../utils";
import "./ObjectifsPage.css";

export function ObjectifsPage() {
  const {
    ultimateTarget,
    netWorth,
    projection,
    properties,
    propertyUpdates,
    currency,
    projectionInterestEnabled,
    projectionInterestRate,
    accounts,
    snapshots,
    portfolioSnapshots,
    allPositions,
    reload,
  } = useAppData();

  const annual = computeAnnualProgress(accounts, projection, snapshots, portfolioSnapshots, allPositions);

  return (
    <div className="objectifs-page">
      <h1 className="page-title">Objectifs</h1>
      <section className="objectifs-section">
        <header className="dashboard-divider"><span>Objectif long terme</span></header>
        <UltimateTargetCard
          ultimateTarget={ultimateTarget}
          netWorth={netWorth}
          projection={projection}
          properties={properties}
          propertyUpdates={propertyUpdates}
          onTargetSet={() => reload()}
          currency={currency}
          interestEnabled={projectionInterestEnabled}
          interestRate={projectionInterestRate}
        />
      </section>

      {annual && annual.target > 0 && (
        <section className="objectifs-section">
          <header className="dashboard-divider"><span>Objectif court terme</span></header>
          <AnnualTargetCard progress={annual} currency={currency} year={new Date().getFullYear()} />
        </section>
      )}

      <AnnualObjectives accounts={accounts} currency={currency} onChanged={() => reload()} />
    </div>
  );
}
