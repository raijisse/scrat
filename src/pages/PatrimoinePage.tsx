import { useAppData } from "../AppDataContext";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { PropertyCard } from "../components/PropertyCard";
import { NetWorthCard } from "../components/NetWorthCard";
import "./PatrimoinePage.css";

export function PatrimoinePage() {
  const {
    ultimateTarget,
    netWorth,
    projection,
    properties,
    propertyUpdates,
    currency,
    reload,
  } = useAppData();

  return (
    <div className="patrimoine-page">
      <section className="patrimoine-section">
        <header className="patrimoine-divider">
          <span>Objectif long terme</span>
        </header>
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

      {netWorth && netWorth.properties.length > 0 && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider">
            <span>Immobilier</span>
          </header>
          <div className="patrimoine-properties-grid">
            {netWorth.properties.map((prop) => (
              <div key={prop.property_id} className="patrimoine-property-wrap">
                <div className="patrimoine-property-label">{prop.label}</div>
                <PropertyCard property={prop} currency={currency} />
              </div>
            ))}
          </div>
        </section>
      )}

      {netWorth && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider">
            <span>Patrimoine net</span>
          </header>
          <NetWorthCard netWorth={netWorth} currency={currency} />
        </section>
      )}
    </div>
  );
}
