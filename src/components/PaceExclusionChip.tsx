import { invoke } from "../invoke-adapter";
import { useMoney } from "../utils/money";
import type { PaceMonth } from "../types";
import "./PaceExclusionChip.css";

export interface PaceExclusionItem {
  accountId: string;
  pm: PaceMonth;
}

interface Props {
  items: PaceExclusionItem[];
  currency: string;
  onChange: () => void;
}

const MONTHS_FR = [
  "janv.", "févr.", "mars", "avr.", "mai", "juin",
  "juil.", "août", "sept.", "oct.", "nov.", "déc.",
];

function labelMonth(month: string): string {
  const [, m] = month.split("-");
  const idx = parseInt(m, 10) - 1;
  return MONTHS_FR[idx] ?? month;
}

export function PaceExclusionChip({ items, currency, onChange }: Props) {
  const money = useMoney();
  const excluded = items.filter((it) => it.pm.excluded);
  if (excluded.length === 0) return null;

  const restore = async (it: PaceExclusionItem) => {
    await invoke("set_pace_override", {
      accountId: it.accountId,
      month: it.pm.month,
      included: true,
    });
    onChange();
  };

  return (
    <div className="pace-exclusion-chip">
      {excluded.map((it) => (
        <span key={`${it.accountId}-${it.pm.month}`} className="pace-exclusion-line">
          hors 1 mois exceptionnel · {labelMonth(it.pm.month)} +{money(it.pm.contribution, currency)}
          <button
            type="button"
            className="pace-exclusion-restore"
            onClick={() => restore(it)}
          >
            rétablir
          </button>
        </span>
      ))}
    </div>
  );
}
