import type { ReactNode } from "react";
import "./KeyValueList.css";

/** Liste clé-valeur (régime fiscal d'un compte, détail d'un impôt) : libellé
 *  à gauche, valeur à droite, filets ; la ligne `total` sur un filet fort. */
export interface KeyValueRow {
  label: ReactNode;
  value: ReactNode;
  total?: boolean;
}

export function KeyValueList({ rows }: { rows: KeyValueRow[] }) {
  return (
    <dl className="ui-kv">
      {rows.map((r, i) => (
        <div key={i} className={r.total ? "ui-kv-row ui-kv-row--total" : "ui-kv-row"}>
          <dt>{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
