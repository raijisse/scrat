import type { AccountRowData } from "../utils/accountRows";
import { AccountRow } from "./AccountRow";
import { useMoney } from "../utils/money";
import "./AccountRow.css";

interface Props {
  label: string;
  rows: AccountRowData[];
  currency: string;
  rowRef?: (accountId: string, el: HTMLElement | null) => void;
}

export function AccountRowGroup({ label, rows, currency, rowRef }: Props) {
  const money = useMoney();
  const subtotal = rows.reduce((sum, r) => sum + r.currentBalance, 0);

  return (
    <div className="account-row-group">
      <div className="account-group-head">
        <span>{label}</span>
        <span className="account-group-head-subtotal">{money(subtotal, currency)}</span>
      </div>
      {rows.map(({ perfPct: _perfPct, ...r }, i) => (
        <AccountRow
          key={r.account.id}
          {...r}
          index={i}
          currency={currency}
          rowRef={rowRef ? (el) => rowRef(r.account.id, el) : undefined}
        />
      ))}
    </div>
  );
}
