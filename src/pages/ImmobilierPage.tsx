import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { PropertyCard } from "../components/PropertyCard";
import { PropertyForm } from "../components/PropertyForm";
import { NetWorthCard } from "../components/NetWorthCard";
import { useReadOnly } from "../utils/offline";
import "./ImmobilierPage.css";
import "./section-page.css";
import { Icon } from "../components/icons/Icon";

export function ImmobilierPage() {
  const { netWorth, currency, properties, reload, isCumul } = useAppData();
  // Formulaire ouvert : null = fermé ; sinon mode + bien présélectionné.
  const [form, setForm] = useState<{ mode: "update" | "new"; propertyId?: string } | null>(null);
  const readOnly = useReadOnly();

  return (
    <div className="patrimoine-page">
      <h1 className="page-title">Immobilier</h1>
      {/* ── Propriétés immobilières ── */}
      {netWorth && netWorth.properties.length > 0 && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider">
            <span>Immobilier</span>
          </header>
          <div className="patrimoine-properties-grid">
            {netWorth.properties.map((prop) => (
              <div key={prop.property_id} className="patrimoine-property-wrap">
                <div className="patrimoine-property-label">
                  <span>{prop.label}</span>
                  <button
                    className="edit-btn"
                    disabled={readOnly}
                    aria-label={`Mettre à jour ${prop.label}`}
                    title="Mettre à jour la valeur / le CRD"
                    onClick={() => setForm({ mode: "update", propertyId: prop.property_id })}
                  >
                    <Icon name="edit" />
                  </button>
                </div>
                <PropertyCard property={prop} currency={currency} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Mise à jour / nouveau bien ── */}
      <section className="patrimoine-section">
        {/* Lecture seule (cumul / offline) : un formulaire déjà ouvert n'est plus rendu
            (il soumettrait add_property_update avec un id préfixé). */}
        {form && !readOnly ? (
          <div className="patrimoine-form-wrap">
            <button className="edit-btn patrimoine-form-close" aria-label="Fermer" onClick={() => setForm(null)}><Icon name="close" /></button>
            <PropertyForm
              properties={properties}
              initialMode={form.mode}
              initialPropertyId={form.propertyId}
              onUpdated={() => { setForm(null); reload(); }}
            />
          </div>
        ) : isCumul ? null : (
          <button className="section-page-add" disabled={readOnly} onClick={() => setForm({ mode: "new" })}>+ Nouveau bien</button>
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
