import { breakdownRows, splitParts, type BreakdownRow, type GrowthPeriod, type PeriodBreakdown } from "../../utils/growth";
import type { RichText as RichParts } from "../../utils/richText";
import type { EffortRow } from "../../utils/effort";
import { EffortTable } from "../couple/EffortTable";
import { Card, CardHeader, EmptyState, Money, RichText, WithInfo } from "../ui";
import { breakdownSub, periodComplement, ROW_LABEL, waterfall, type BreakdownContext } from "./homeModel";
import "./GrowthBreakdown.css";

/**
 * « D'où vient la hausse » : la cascade de la variation, ligne par ligne,
 * chaque barre posée là où s'arrête la précédente. Mêmes totaux à l'euro que
 * la barre du héros (breakdownRows ⊂ splitParts). Pas de pied qui redit les
 * barres en phrases : la définition des comptes ajoutés tient dans une icône.
 */
interface Props {
  b: PeriodBreakdown;
  period: GrowthPeriod;
  ctx: BreakdownContext;
  currency: string;
  /** Dans une feuille (téléphone) : sans carte ni titre (la feuille les porte). */
  embedded?: boolean;
  /** Vue foyer : l'effort d'épargne de chacun sur la période. */
  effort?: { rows: EffortRow[]; showPct: boolean } | null;
  className?: string;
}

function barKind(r: BreakdownRow): string {
  if (r.key === "versements") return "savings";
  if (r.key === "capitalRembourse") return "savings2";
  if (r.group === "ajoutes") return "added";
  if (r.estimate && r.value > 0) return "estimate";
  return r.value < 0 ? "loss" : "gain";
}

/** Titre : « D'où vient la hausse de 2026 ? ». Sans montant : le héros et la
 *  ligne Total le donnent déjà. */
export function breakdownTitle(b: PeriodBreakdown, period: GrowthPeriod): RichParts {
  const delta = splitParts(b).delta;
  const when = periodComplement(period, b.from, b.to);
  return [`D'où vient la ${delta >= 0 ? "hausse" : "baisse"} ${when} ?`];
}

/** Ce que « comptes ajoutés » veut dire, une fois, derrière l'icône. */
export const ADDED_DEF = "Comptes entrés dans le suivi pendant la période : leur solde s'ajoute au patrimoine, ce n'est pas un gain.";

export function GrowthBreakdown({ b, period, ctx, currency, embedded, effort, className }: Props) {
  const rows = breakdownRows(b);
  const delta = splitParts(b).delta;
  const { bars, total } = waterfall(rows.map((r) => r.value), delta);

  const body =
    rows.length === 0 ? (
      <EmptyState compact icon="trend" title="Rien n'a bougé sur la période" />
    ) : (
      <>
        <div className="gb" role="table" aria-label="Décomposition de la variation">
          {rows.map((r, i) => {
            const sub = breakdownSub(r.key, b, ctx);
            const valo = r.group === "valorisation";
            return (
              <div className="gb-row" role="row" key={r.key}>
                <div className="gb-label" role="rowheader">
                  {r.key === "ajoutes" ? <WithInfo info={ADDED_DEF}>{ROW_LABEL.ajoutes}</WithInfo> : ROW_LABEL[r.key]}
                  {sub && <small>{sub}</small>}
                </div>
                <div className="gb-track" aria-hidden="true">
                  <i className={`gb-bar ui-bar-seg--${barKind(r)}`} style={{ left: `${bars[i].left}%`, width: `${bars[i].width}%` }} />
                </div>
                <div className="gb-val" role="cell">
                  <Money value={r.value} currency={currency} signed tone={valo ? "auto" : undefined} />
                </div>
              </div>
            );
          })}
          <div className="gb-sep" aria-hidden="true" />
          <div className="gb-row gb-row--total" role="row">
            <div className="gb-label" role="rowheader">
              <b>Total</b>
            </div>
            <div className="gb-track" aria-hidden="true">
              <i className="gb-bar gb-bar--total" style={{ left: `${total.left}%`, width: `${total.width}%` }} />
            </div>
            <div className="gb-val" role="cell">
              <Money value={delta} currency={currency} signed />
            </div>
          </div>
        </div>
        {effort && <EffortTable rows={effort.rows} showPct={effort.showPct} currency={currency} className="gb-effort" />}
      </>
    );

  if (embedded) return <div className="gb-embedded">{body}</div>;
  return (
    <Card stretch className={className ? `gb-card ${className}` : "gb-card"}>
      <CardHeader title={<RichText parts={breakdownTitle(b, period)} currency={currency} />} />
      {body}
    </Card>
  );
}
