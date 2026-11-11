import type { NetWorth } from "../types";
import { Money } from "./Money";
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
        <Money value={netWorth.total_savings} currency={currency} className="nw-value" />
      </div>
      <div className="nw-row">
        <span className="nw-label">Equity immo</span>
        <Money value={netWorth.total_equity} currency={currency} className="nw-value nw-equity" />
      </div>
      <div className="nw-separator" />
      <div className="nw-row nw-total">
        <span className="nw-label">TOTAL</span>
        <Money value={netWorth.total} currency={currency} className="nw-value" />
      </div>
    </div>
  );
}
