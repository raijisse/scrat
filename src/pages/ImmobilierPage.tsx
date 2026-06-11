import { useAppData } from "../AppDataContext";
import { PropertyCard } from "../components/PropertyCard";
import { NetWorthCard } from "../components/NetWorthCard";
import "./ImmobilierPage.css";

export function ImmobilierPage() {
  const { netWorth, currency } = useAppData();

  return (
    <div className="patrimoine-page">
      {/* ── Propriétés immobilières ── */}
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

      {/* ── Patrimoine net ── */}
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
