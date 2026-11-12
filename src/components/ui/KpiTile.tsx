import type { ReactNode } from "react";
import { Card } from "./Card";
import { InfoTip } from "./InfoTip";
import "./KpiTile.css";

/**
 * Indicateurs clés. Deux formes :
 * - KpiStrip : une seule carte, cellules séparées par un filet (fiche compte) —
 *   jamais des cartes empilées pour quatre chiffres voisins ;
 * - KpiTile  : une carte par indicateur (rangée de 4 sur Fiscalité).
 * `value` est un ReactNode : passer un <Money size="lg"> pour un montant.
 * `info` : la définition du chiffre, derrière une icône (pas sous le chiffre).
 */
export interface Kpi {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  info?: string;
}

/** Libellé + icône d'info : le conteneur passe en flex (.ui-kpi-label--info),
 *  l'icône reste à droite du libellé même quand il tient sur deux lignes. */
function Label({ label, info }: Pick<Kpi, "label" | "info">) {
  return info ? (
    <>
      {label}
      <InfoTip label={label} text={info} />
    </>
  ) : (
    <>{label}</>
  );
}
const labelClass = (info?: string) => (info ? "label-micro ui-kpi-label--info" : "label-micro");

export function KpiStrip({ items, className }: { items: Kpi[]; className?: string }) {
  return (
    <Card className={className ? `ui-kpis ${className}` : "ui-kpis"}>
      <dl className="ui-kpis-grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((k) => (
          <div key={k.label} className="ui-kpi">
            <dt className={labelClass(k.info)}>
              <Label label={k.label} info={k.info} />
            </dt>
            <dd className="ui-kpi-value">{k.value}</dd>
            {k.sub && <dd className="ui-kpi-sub">{k.sub}</dd>}
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function KpiTile({ label, value, sub, info, stretch = true, className }: Kpi & { stretch?: boolean; className?: string }) {
  return (
    <Card stretch={stretch} className={className ? `ui-kpi-card ${className}` : "ui-kpi-card"}>
      <div className={labelClass(info)}>
        <Label label={label} info={info} />
      </div>
      <div className="ui-kpi-value">{value}</div>
      {sub && <div className="ui-kpi-sub">{sub}</div>}
    </Card>
  );
}
