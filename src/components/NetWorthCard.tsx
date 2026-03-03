import { formatCurrency } from "../utils";
import type { NetWorth } from "../types";
import "./NetWorthCard.css";

interface Props {
  netWorth: NetWorth;
  currency: string;
}

export function NetWorthCard({ netWorth, currency }: Props) {
  return (
    <div className="net-worth-card">
      <div className="nw-row">
        <span className="nw-label">Épargne</span>
        <span className="nw-value">{formatCurrency(netWorth.total_savings, currency)}</span>
      </div>
      <div className="nw-row">
        <span className="nw-label">Equity immo</span>
        <span className="nw-value nw-equity">{formatCurrency(netWorth.total_equity, currency)}</span>
      </div>
      <div className="nw-separator" />
      <div className="nw-row nw-total">
        <span className="nw-label">TOTAL</span>
        <span className="nw-value">{formatCurrency(netWorth.total, currency)}</span>
      </div>
    </div>
  );
}
