import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { AnnualObjectives } from "../components/AnnualObjectives";
import { useAppData } from "../AppDataContext";
import "./ObjectifsPage.css";

export function ObjectifsPage() {
  const { ultimateTarget, netWorth, projection, properties, propertyUpdates, currency, accounts, reload } = useAppData();
  return (
    <div className="objectifs-page">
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
        />
      </section>
      <AnnualObjectives accounts={accounts} currency={currency} onChanged={() => reload()} />
    </div>
  );
}
