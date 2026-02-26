import { ProgressBar } from "./ProgressBar";
import { formatEuro } from "../utils";
import type { PropertySummary } from "../types";
import "./PropertyCard.css";

const PROPERTY_COLOR = "#4a9eff";

interface Props {
  property: PropertySummary;
}

export function PropertyCard({ property }: Props) {
  const ownershipPct = property.estimated_value > 0
    ? (property.equity / property.estimated_value) * 100
    : 0;

  return (
    <div className="property-card">
      <div className="property-row">
        <span className="property-label">Valeur</span>
        <span className="property-value">{formatEuro(property.estimated_value)}</span>
      </div>
      <div className="property-row">
        <span className="property-label">CRD</span>
        <span className="property-value property-negative">-{formatEuro(property.crd)}</span>
      </div>
      <div className="property-separator" />
      <div className="property-row">
        <span className="property-label">Equity ({Math.round(property.share * 100)}%)</span>
        <span className="property-value property-equity">{formatEuro(property.equity)}</span>
      </div>
      <ProgressBar value={ownershipPct} color={PROPERTY_COLOR} />
      <div className="property-row property-meta">
        <span className="property-label">Achat</span>
        <span className="property-value">{formatEuro(property.purchase_price)}</span>
      </div>
    </div>
  );
}
