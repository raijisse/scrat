import type { AccountRowData } from "../utils/accountRows";
import { AccountRow } from "./AccountRow";
import { useMoney } from "../utils/money";
import type { MetricMode } from "./MetricToggle";
import "./AccountRow.css";

interface Props {
  label: string;
  rows: AccountRowData[];
  currency: string;
  mode: MetricMode;
}

export function AccountRowGroup({ label, rows, currency, mode }: Props) {
  const money = useMoney();
  const subtotal = rows.reduce((sum, r) => sum + r.currentBalance, 0);

  return (
    <div className="account-row-group">
      <div className="account-group-head">
        <span>{label}</span>
        <span className="account-group-head-subtotal">{money(subtotal, currency)}</span>
      </div>
      {rows.map((r) => (
        <AccountRow
          key={r.account.id}
          {...r}
          currency={currency}
          mode={mode}
        />
      ))}
    </div>
  );
}
