import { ProgressBar } from "./ProgressBar";
import type { PropertySummary } from "../types";
import { Money } from "./Money";
import "./PropertyCard.css";

const PROPERTY_COLOR = "var(--section-immo)";

interface Props {
  property: PropertySummary;
  currency: string;
}

export function PropertyCard({ property, currency }: Props) {
  const ownershipPct = property.estimated_value > 0
    ? (property.equity / property.estimated_value) * 100
    : 0;

  return (
    <div className="property-card">
      <div className="property-row">
        <span className="property-label">Valeur</span>
        <Money value={property.estimated_value} currency={currency} className="property-value" />
      </div>
      <div className="property-row">
        <span className="property-label">CRD</span>
        <Money value={-property.crd} currency={currency} className="property-value property-negative" />
      </div>
      <div className="property-separator" />
      <div className="property-row">
        <span className="property-label">Equity ({Math.round(property.share * 100)}%)</span>
        <Money value={property.equity} currency={currency} className="property-value property-equity" />
      </div>
      <ProgressBar value={ownershipPct} color={PROPERTY_COLOR} />
      <div className="property-row property-meta">
        <span className="property-label">Achat</span>
        <Money value={property.purchase_price} currency={currency} className="property-value" />
      </div>
    </div>
  );
}
