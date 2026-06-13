import { ProgressBar } from "./ProgressBar";
import { useMoney } from "../utils/money";
import type { PropertySummary } from "../types";
import "./PropertyCard.css";

const PROPERTY_COLOR = "var(--section-immo)";

interface Props {
  property: PropertySummary;
  currency: string;
}

export function PropertyCard({ property, currency }: Props) {
  const money = useMoney();
  const ownershipPct = property.estimated_value > 0
    ? (property.equity / property.estimated_value) * 100
    : 0;

  return (
    <div className="property-card">
      <div className="property-row">
        <span className="property-label">Valeur</span>
        <span className="property-value">{money(property.estimated_value, currency)}</span>
      </div>
      <div className="property-row">
        <span className="property-label">CRD</span>
        <span className="property-value property-negative">-{money(property.crd, currency)}</span>
      </div>
      <div className="property-separator" />
      <div className="property-row">
        <span className="property-label">Equity ({Math.round(property.share * 100)}%)</span>
        <span className="property-value property-equity">{money(property.equity, currency)}</span>
      </div>
      <ProgressBar value={ownershipPct} color={PROPERTY_COLOR} />
      <div className="property-row property-meta">
        <span className="property-label">Achat</span>
        <span className="property-value">{money(property.purchase_price, currency)}</span>
      </div>
    </div>
  );
}
