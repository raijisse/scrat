import type { Household } from "../../types";
import { isSeparate } from "../../utils/foyerFiscal";
import { fmtNumber, fmtPct } from "../../utils/format";
import { joinNames } from "../../ScopeContext";
import { Avatar, Button, Card, CardHeader, KeyValueList, Money, StackedBar, type BarKind } from "../ui";
import type { PerModel, ShareRow } from "./fiscalModel";

const SEQ: BarKind[] = ["seq-3", "seq-5", "seq-2", "seq-6", "seq-4", "seq-1"];

/** Parts du foyer : qui détient quoi (vue foyer). */
export function HouseholdSharesCard({
  rows,
  propertyLabel,
  year,
  currency,
  className,
}: {
  rows: ShareRow[];
  propertyLabel: string;
  year: string;
  currency: string;
  className?: string;
}) {
  const hasProperty = rows.some((r) => r.property > 0.5);
  const hasIncome = rows.some((r) => r.income != null && r.income > 0);
  const lines: { label: string; strong?: boolean; value: (r: ShareRow) => number | null }[] = [
    { label: "Épargne et placements", value: (r) => r.savings },
    ...(hasProperty ? [{ label: propertyLabel, value: (r: ShareRow) => r.property }] : []),
    { label: "Patrimoine", strong: true, value: (r) => r.net },
    { label: `Versé en ${year}`, value: (r) => r.versedYear },
    ...(hasIncome ? [{ label: "Revenu imposable déclaré", value: (r: ShareRow) => r.income }] : []),
  ];
  const pair = rows.length === 2;
  return (
    <Card stretch className={className}>
      <CardHeader title="Parts du foyer" />
      {pair ? (
        <div className="fisc-share-top">
          <span>
            <Avatar name={rows[0].name} size={22} />
            <span className="num fisc-share-pct">{fmtPct(rows[0].pct, { decimals: 0 })}</span>
          </span>
          <span>
            <span className="num fisc-share-pct">{fmtPct(rows[1].pct, { decimals: 0 })}</span>
            <Avatar name={rows[1].name} size={22} variant="soft" />
          </span>
        </div>
      ) : null}
      <StackedBar
        className="fisc-share-bar"
        height={14}
        label={rows.map((r) => `${r.name} ${fmtPct(r.pct, { decimals: 0 })}`).join(", ")}
        segments={rows.map((r, i) => ({ value: Math.max(0, r.net), kind: SEQ[i % SEQ.length], label: r.name }))}
      />
      <div className="fisc-share-table-wrap">
        <table className="fisc-share-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Poste</span>
              </th>
              {rows.map((r) => (
                <th key={r.id} scope="col" className="label-micro">
                  {r.name}
                  {!pair && <span className="fisc-share-pct-sm"> · {fmtPct(r.pct, { decimals: 0 })}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.label} className={l.strong ? "fisc-share-strong" : undefined}>
                <th scope="row">{l.label}</th>
                {rows.map((r) => {
                  const v = l.value(r);
                  return <td key={r.id}>{v == null ? <span className="u-faint">—</span> : <Money value={v} currency={currency} />}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Vue profil : le foyer fiscal en clair, et le passage à la vue foyer.
 *  `household` : le foyer ; `unit` : le foyer fiscal du profil (le même,
 *  sauf en couple, où chacun a le sien). */
export function FoyerSummaryCard({
  household,
  unit,
  per,
  names,
  currency,
  onShowFoyer,
  onEdit,
  className,
}: {
  household: Household | null;
  unit?: Household | null;
  per: PerModel | null;
  names: (id: string) => string;
  currency: string;
  onShowFoyer?: () => void;
  onEdit?: () => void;
  className?: string;
}) {
  if (!household) {
    return (
      <Card stretch className={className}>
        <CardHeader title="Foyer fiscal" sub="Aucun foyer configuré." />
        {onEdit && (
          <Button variant="primary" onClick={onEdit} icon="users">
            Configurer le foyer
          </Button>
        )}
      </Card>
    );
  }
  const fiscal = unit ?? household;
  const separate = isSeparate(household);
  const income = fiscal.declarants.reduce((t, d) => t + d.taxable_income, 0);
  return (
    <Card stretch className={className}>
      <CardHeader title="Foyer fiscal" sub={household.label} />
      <KeyValueList
        rows={[
          ...(household.declarants.length > 1
            ? [{ label: "Couple", value: separate ? "En couple" : "Mariés ou pacsés" }]
            : []),
          { label: separate ? "Déclarant" : "Déclarants", value: joinNames(fiscal.declarants.map((d) => names(d.profile_id))) },
          { label: "Parts", value: <span className="num">{fmtNumber(fiscal.parts)}</span> },
          { label: "Revenus imposables", value: <Money value={income} currency={currency} /> },
          {
            label: "TMI",
            value: per?.tmi != null ? <span className="num">{fmtPct(per.tmi, { ratio: true, decimals: 0 })}</span> : "à calculer",
          },
          ...(household.declarants.length > 1 && !separate
            ? [{ label: "Plafonds PER mutualisés", value: household.mutualize_ceilings ? "oui" : "non" }]
            : []),
        ]}
      />
      {onShowFoyer && (
        <div className="ui-card-foot">
          <Button variant="secondary" icon="users" onClick={onShowFoyer}>
            Voir la vue foyer
          </Button>
        </div>
      )}
    </Card>
  );
}
