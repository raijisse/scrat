import { formatEuro } from "../utils";
import type { NetWorth } from "../types";
import "./NetWorthCard.css";

interface Props {
  netWorth: NetWorth;
}

export function NetWorthCard({ netWorth }: Props) {
  return (
    <div className="net-worth-card">
      <div className="nw-row">
        <span className="nw-label">Épargne</span>
        <span className="nw-value">{formatEuro(netWorth.total_savings)}</span>
      </div>
      <div className="nw-row">
        <span className="nw-label">Equity immo ({Math.round(netWorth.property_share * 100)}%)</span>
        <span className="nw-value nw-equity">{formatEuro(netWorth.total_equity)}</span>
      </div>
      <div className="nw-separator" />
      <div className="nw-row nw-total">
        <span className="nw-label">TOTAL</span>
        <span className="nw-value">{formatEuro(netWorth.total)}</span>
      </div>
    </div>
  );
}
