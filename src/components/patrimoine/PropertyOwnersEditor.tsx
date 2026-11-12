import { AmountInput, Avatar } from "../ui";
import { useOwners } from "./AccountCells";
import { sharePct, type OwnerRow } from "../../utils/propertyOwners";
import "./PropertySheets.css";

/** « Propriétaires » : la part de chaque membre du foyer, en %, et le total.
 *  Une part vide ou nulle = pas propriétaire. */
export function PropertyOwnersEditor({ rows, total, onChange }: { rows: OwnerRow[]; total: number; onChange: (rows: OwnerRow[]) => void }) {
  const owners = useOwners();
  return (
    <fieldset className="prop-owners">
      <legend>Propriétaires</legend>
      {rows.map((r, i) => {
        const o = owners(r.profileId);
        return (
          <label key={r.profileId} className="prop-owner">
            <Avatar name={o.name} size={28} variant={o.variant} />
            <span className="prop-owner-name">{o.name}</span>
            <span className="prop-owner-pct">
              <AmountInput
                className="pat-input"
                value={r.pct}
                placeholder="0"
                aria-label={`Part de ${o.name} (%)`}
                onChange={(raw) => onChange(rows.map((x, k) => (k === i ? { ...x, pct: raw } : x)))}
              />
              <span aria-hidden="true">%</span>
            </span>
          </label>
        );
      })}
      {rows.length > 1 && (
        <div className="prop-owner-total">
          <span>Total</span>
          <span className="num">{sharePct(total)}</span>
        </div>
      )}
    </fieldset>
  );
}
