import type { EffortRow } from "../../utils/effort";
import { Money, Pct } from "../ui";
import "./EffortTable.css";

interface Props {
  rows: EffortRow[];
  currency: string;
  /** La part des revenus déclarés (revenus annuels) : sur l'année ou 12 mois. */
  showPct?: boolean;
  className?: string;
}

/**
 * L'effort d'épargne de chacun (vue foyer) : épargne versée, prêt remboursé,
 * leur somme et, quand les revenus sont connus, leur part dans ces revenus.
 * Une personne par colonne, comme « Parts du foyer ».
 */
export function EffortTable({ rows, currency, showPct, className }: Props) {
  if (rows.length < 2) return null;
  const hasPret = rows.some((r) => r.pret !== 0);
  const lines: { label: string; value: (r: EffortRow) => number }[] = [
    { label: "Épargne versée", value: (r) => r.verse },
    ...(hasPret ? [{ label: "Prêt remboursé", value: (r: EffortRow) => r.pret }] : []),
  ];
  return (
    <div className={className ? `effort ${className}` : "effort"}>
      <div className="label-micro effort-title">Par personne</div>
      <table className="effort-table">
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Poste</span>
            </th>
            {rows.map((r) => (
              <th key={r.id} scope="col" className="label-micro">
                {r.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label}>
              <th scope="row">{l.label}</th>
              {rows.map((r) => (
                <td key={r.id}>
                  <Money value={l.value(r)} currency={currency} />
                </td>
              ))}
            </tr>
          ))}
          <tr className="effort-strong">
            <th scope="row">Effort</th>
            {rows.map((r) => (
              <td key={r.id}>
                <Money value={r.effort} currency={currency} />
                {showPct && r.pct != null && (
                  <small className="effort-pct">
                    <Pct value={r.pct} decimals={0} /> des revenus déclarés
                  </small>
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
