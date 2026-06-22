import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { PropertyCard } from "../components/PropertyCard";
import { PropertyForm } from "../components/PropertyForm";
import { NetWorthCard } from "../components/NetWorthCard";
import { useReadOnly } from "../utils/offline";
import "./ImmobilierPage.css";
import "./section-page.css";

export function ImmobilierPage() {
  const { netWorth, currency, properties, reload } = useAppData();
  const [adding, setAdding] = useState(false);
  const readOnly = useReadOnly();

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

      {/* ── Ajouter un bien ── */}
      <section className="patrimoine-section">
        {adding ? (
          <PropertyForm properties={properties} onUpdated={() => { setAdding(false); reload(); }} />
        ) : (
          <button className="section-page-add" disabled={readOnly} onClick={() => setAdding(true)}>+ Ajouter un bien</button>
        )}
      </section>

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
