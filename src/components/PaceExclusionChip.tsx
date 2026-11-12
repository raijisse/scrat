import { invoke } from "../invoke-adapter";
import type { PaceMonth } from "../types";
import { Money } from "./ui";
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

const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function labelMonth(month: string): string {
  const [y, m] = month.split("-");
  const name = MONTHS_FR[parseInt(m, 10) - 1];
  return name ? `${name} ${y}` : month;
}

/**
 * Mois écartés du rythme (un versement exceptionnel ne dit rien du rythme
 * habituel) : on le montre, et on peut le rétablir.
 */
export function PaceExclusionChip({ items, currency, onChange }: Props) {
  const excluded = items.filter((it) => it.pm.excluded);
  if (excluded.length === 0) return null;

  const restore = async (it: PaceExclusionItem) => {
    await invoke("set_pace_override", { accountId: it.accountId, month: it.pm.month, included: true });
    onChange();
  };

  return (
    <ul className="pace-ex">
      {excluded.map((it) => (
        <li key={`${it.accountId}-${it.pm.month}`} className="pace-ex-item">
          <span>
            Hors rythme : versement exceptionnel de {labelMonth(it.pm.month)},{" "}
            <Money value={it.pm.contribution} signed currency={currency} />
          </span>
          <button type="button" className="ui-link pace-ex-restore" onClick={() => void restore(it)}>
            rétablir
          </button>
        </li>
      ))}
    </ul>
  );
}
