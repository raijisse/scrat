import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { PropertyCard } from "../components/PropertyCard";
import { NetWorthCard } from "../components/NetWorthCard";
import { FoyerPanel } from "../components/FoyerPanel";
import { HouseholdModal } from "../components/HouseholdModal";
import { YearlyCheckpoints } from "../components/YearlyCheckpoints";
import { computeUltimateMonthlyGrowth, computeYearlyCheckpoints } from "../utils/projections";
import { isTauri } from "../platform";
import type { Household } from "../types";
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
    households,
    taxSavings,
    ceilingStatus,
    profiles,
  } = useAppData();

  const [showHouseholdModal, setShowHouseholdModal] = useState(false);
  const [editingHousehold, setEditingHousehold] = useState<Household | null>(null);

  // ── Yearly checkpoints derivation ──────────────────────────────────────────
  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;
  const monthlyGrowth = computeUltimateMonthlyGrowth(projection, properties, propertyUpdates);
  const ultimateCheckpoints = ultimateTarget
    ? computeYearlyCheckpoints(netWorthValue, monthlyGrowth, ultimateTarget.amount)
    : [];

  return (
    <div className="patrimoine-page">
      {/* ── Foyer fiscal / économie d'impôt ── */}
      {isTauri && households.length === 0 && (
        <section className="patrimoine-section">
          <button
            className="patrimoine-fiscal-cta"
            onClick={() => setShowHouseholdModal(true)}
          >
            Configurer mon foyer fiscal
          </button>
        </section>
      )}

      {households.length > 0 && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider">
            <span>Foyer fiscal · économie d&apos;impôt</span>
          </header>
          <div className="patrimoine-foyer-grid">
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
                <div key={h.id} className="patrimoine-foyer-item">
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

      {/* ── Objectif long terme ── */}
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

      {/* ── Jalons annuels ── */}
      {ultimateTarget && ultimateCheckpoints.length > 0 && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider">
            <span>Projections au rythme actuel</span>
          </header>
          <YearlyCheckpoints
            checkpoints={ultimateCheckpoints}
            currency={currency}
            max={6}
          />
        </section>
      )}

      {/* ── Immobilier ── */}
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

      {/* ── Modals ── */}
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
          onSaved={() => {
            setEditingHousehold(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
