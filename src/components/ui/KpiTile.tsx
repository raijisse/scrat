import type { ReactNode } from "react";
import { Card } from "./Card";
import "./KpiTile.css";

/**
 * Indicateurs clés. Deux formes :
 * - KpiStrip : une seule carte, cellules séparées par un filet (fiche compte) —
 *   jamais des cartes empilées pour quatre chiffres voisins ;
 * - KpiTile  : une carte par indicateur (rangée de 4 sur Fiscalité).
 * `value` est un ReactNode : passer un <Money size="lg"> pour un montant.
 */
export interface Kpi {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
}

export function KpiStrip({ items, className }: { items: Kpi[]; className?: string }) {
  return (
    <Card className={className ? `ui-kpis ${className}` : "ui-kpis"}>
      <dl className="ui-kpis-grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((k) => (
          <div key={k.label} className="ui-kpi">
            <dt className="label-micro">{k.label}</dt>
            <dd className="ui-kpi-value">{k.value}</dd>
            {k.sub && <dd className="ui-kpi-sub">{k.sub}</dd>}
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function KpiTile({ label, value, sub, stretch = true, className }: Kpi & { stretch?: boolean; className?: string }) {
  return (
    <Card stretch={stretch} className={className ? `ui-kpi-card ${className}` : "ui-kpi-card"}>
      <div className="label-micro">{label}</div>
      <div className="ui-kpi-value">{value}</div>
      {sub && <div className="ui-kpi-sub">{sub}</div>}
    </Card>
  );
}
