import { breakdownRows, splitParts, type BreakdownRow, type GrowthPeriod, type PeriodBreakdown } from "../../utils/growth";
import type { RichText as RichParts } from "../../utils/richText";
import { Card, CardHeader, EmptyState, InfoTip, Money, RichText } from "../ui";
import { breakdownSub, periodComplement, ROW_LABEL, spanLabel, waterfall, type BreakdownContext } from "./homeModel";
import "./GrowthBreakdown.css";

/**
 * « D'où viennent les +X € » : la cascade de la variation, ligne par ligne,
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
  className?: string;
}

function barKind(r: BreakdownRow): string {
  if (r.key === "versements") return "savings";
  if (r.key === "capitalRembourse") return "savings2";
  if (r.group === "ajoutes") return "added";
  if (r.estimate && r.value > 0) return "estimate";
  return r.value < 0 ? "loss" : "gain";
}

/** Titre : « D'où viennent les +48 926 € de 2026 ? », montant via <Money>. */
export function breakdownTitle(b: PeriodBreakdown, period: GrowthPeriod): RichParts {
  const delta = splitParts(b).delta;
  const when = periodComplement(period, b.from, b.to);
  return delta >= 0
    ? ["D'où viennent les ", { money: delta, signed: true }, ` ${when} ?`]
    : ["D'où vient la baisse de ", { money: -delta }, ` ${when} ?`];
}

/** Ce que « comptes ajoutés » veut dire, une fois, derrière l'icône. */
export const ADDED_DEF = "Comptes entrés dans le suivi pendant la période : leur solde s'ajoute au patrimoine, ce n'est pas un gain.";

export function GrowthBreakdown({ b, period, ctx, currency, embedded, className }: Props) {
  const rows = breakdownRows(b);
  const delta = splitParts(b).delta;
  const { bars, total } = waterfall(rows.map((r) => r.value), delta);

  const body =
    rows.length === 0 ? (
      <EmptyState compact icon="trend" title="Rien n'a bougé sur la période" body="Ni versement, ni ajout de compte, ni variation de valeur." />
    ) : (
      <>
        <div className="gb" role="table" aria-label="Décomposition de la variation">
          {rows.map((r, i) => {
            const sub = breakdownSub(r.key, b, ctx);
            const valo = r.group === "valorisation";
            return (
              <div className="gb-row" role="row" key={r.key}>
                <div className="gb-label" role="rowheader">
                  {ROW_LABEL[r.key]}
                  {r.key === "ajoutes" && (
                    <>
                      {" "}
                      <InfoTip label={ROW_LABEL.ajoutes} text={ADDED_DEF} />
                    </>
                  )}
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
              <b>{delta >= 0 ? "Hausse totale" : "Baisse totale"}</b>
              <small>{spanLabel(b.from, b.to)}</small>
            </div>
            <div className="gb-track" aria-hidden="true">
              <i className="gb-bar gb-bar--total" style={{ left: `${total.left}%`, width: `${total.width}%` }} />
            </div>
            <div className="gb-val" role="cell">
              <Money value={delta} currency={currency} signed />
            </div>
          </div>
        </div>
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
