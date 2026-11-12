import type { DailyPoint } from "../../types";
import { breakdownRows, breakdownShares, splitParts, type BreakdownRow, type GrowthPeriod, type PeriodBreakdown } from "../../utils/growth";
import { fmtSince } from "../../utils/perfDisplay";
import type { RichText as RichParts } from "../../utils/richText";
import { Card, CardHeader, EmptyState, Money, RichText } from "../ui";
import { addedOn, breakdownSub, periodComplement, ROW_LABEL, spanLabel, waterfall, type BreakdownContext } from "./homeModel";
import "./GrowthBreakdown.css";

/**
 * « D'où viennent les +X € » : la cascade de la variation, ligne par ligne,
 * chaque barre posée là où s'arrête la précédente. Mêmes totaux à l'euro que
 * la barre du héros (breakdownRows ⊂ splitParts). Pied : la part de chaque
 * nature, en clair.
 */
interface Props {
  b: PeriodBreakdown;
  period: GrowthPeriod;
  ctx: BreakdownContext;
  accountHistory: Record<string, DailyPoint[]>;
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

function Foot({ b, accountHistory }: { b: PeriodBreakdown; accountHistory: Record<string, DailyPoint[]> }) {
  const s = breakdownShares(b);
  const when = addedOn(b, accountHistory);
  const kinds = [
    Math.round(b.marches) !== 0 && "marchés",
    Math.round(b.interetsLivrets) !== 0 && "intérêts",
    Math.round(b.reval) !== 0 && "immobilier",
    Math.round(b.crypto) !== 0 && "crypto",
  ].filter(Boolean);
  if (!s) {
    // Une baisse, ou une part négative : un pourcentage ne se lit pas, une
    // phrase dit qui a fait bouger le patrimoine.
    const p = splitParts(b);
    const what = `la valorisation${kinds.length ? ` (${kinds.join(", ")})` : ""}`;
    let text: string | null = null;
    if (p.delta < 0 && p.epargne < 0 && -p.epargne >= -Math.min(0, p.valorisation)) text = "La baisse vient surtout de tes retraits.";
    else if (p.delta < 0 && p.valorisation < 0) text = `La baisse vient de ${what}${p.epargne > 0 ? " : ton épargne ne l'a pas compensée" : ""}.`;
    else if (p.delta >= 0 && p.valorisation < 0) text = `Ton épargne a plus que compensé le recul de ${what}.`;
    return text ? <p className="gb-foot">{text}</p> : null;
  }
  return (
    <p className="gb-foot">
      {s.epargne > 0 && (
        <>Ton épargne explique <b>{s.epargne} %</b> de la hausse. </>
      )}
      {s.ajoutes > 0 && (
        <>
          <b>{s.ajoutes} %</b> viennent de comptes ajoutés au suivi{when ? ` le ${fmtSince(when, b.to)}` : ""} : ce n'est pas de l'enrichissement.{" "}
        </>
      )}
      {s.valorisation > 0 && (
        <>
          La valorisation{kinds.length ? ` (${kinds.join(", ")})` : ""} pèse <b>{s.valorisation} %</b>.
        </>
      )}
    </p>
  );
}

export function GrowthBreakdown({ b, period, ctx, accountHistory, currency, embedded, className }: Props) {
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
        <Foot b={b} accountHistory={accountHistory} />
      </>
    );

  if (embedded) return <div className="gb-embedded">{body}</div>;
  return (
    <Card stretch className={className ? `gb-card ${className}` : "gb-card"}>
      <CardHeader
        title={<RichText parts={breakdownTitle(b, period)} currency={currency} />}
        sub="Ce que tu as mis, ce qui a été ajouté, ce que ton argent a rapporté."
      />
      {body}
    </Card>
  );
}
