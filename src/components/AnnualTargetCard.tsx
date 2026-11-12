import { progressLabel, type AnnualSummary } from "../utils/objectives";
import { fmtPct } from "../utils/format";
import { Card, CardFoot, CardHeader, EmptyState, Gauge, Legend, Money, StackedBar } from "./ui";
import "./AnnualTargetCard.css";

interface Props {
  total: AnnualSummary["total"];
  currency: string;
  year: number;
}

/**
 * Objectif de l'année, tous comptes : un seul pourcentage, une seule base
 * (calc03/ux-d08) — « +X € depuis janvier sur Y € prévus (Z %) ». L'objectif
 * est un SOLDE à atteindre au 31 décembre : versements et marchés y
 * contribuent, d'où « pour atteindre l'objectif » et non « à épargner ».
 */
export function AnnualTargetCard({ total, currency, year }: Props) {
  if (!total) {
    return (
      <Card stretch className="annual-card">
        <CardHeader title={`Objectif ${year}`} />
        <EmptyState
          compact
          icon="target"
          title="Pas d'objectif cette année"
          body="Fixe un solde à atteindre au 31 décembre pour un ou plusieurs comptes, dans le tableau ci-dessous."
        />
      </Card>
    );
  }
  const remaining = total.target - total.current;
  return (
    <Card stretch className="annual-card">
      <CardHeader title={`Objectif ${year}`} sub={<>Solde visé au 31 décembre : <Money value={total.target} currency={currency} /></>} />
      <div className="annual-figures">
        <Money value={total.done} signed currency={currency} size="lg" />
        <span className="annual-of">
          depuis janvier, sur <Money value={total.planned} currency={currency} /> prévus
        </span>
      </div>
      <Gauge
        value={total.pct ?? (total.reached ? 100 : 0)}
        size={10}
        label={`Objectif ${year}`}
        start={progressLabel(total.pct, total.reached, (n) => fmtPct(n, { decimals: 0 }))}
        end={<>base au 1er janvier : <Money value={total.base} currency={currency} /></>}
      />
      {/* D'où vient la progression : l'épargne (violet) et le marché (vert/rouge). */}
      <div className="annual-split">
        <span className="label-micro">D'où vient la progression</span>
        <StackedBar
          height={6}
          label="Épargne versée et effet marché depuis janvier"
          segments={[
            { value: total.saved, kind: "savings", label: "Épargne versée" },
            { value: total.done - total.saved, kind: total.done - total.saved < 0 ? "loss" : "gain", label: "Effet marché" },
          ]}
        />
        <Legend
          currency={currency}
          items={[
            { kind: "savings", label: "Épargne versée", amount: total.saved, signed: true },
            {
              kind: total.done - total.saved < 0 ? "loss" : "gain",
              label: "Effet marché",
              amount: total.done - total.saved,
              signed: true,
              tone: total.done - total.saved < 0 ? "neg" : "pos",
            },
          ]}
        />
      </div>
      <CardFoot>
        <p className="annual-caption">
          {remaining > 0 ? (
            <>
              Reste <Money value={remaining} currency={currency} /> pour atteindre l'objectif : versements et
              marchés y comptent tous les deux.
            </>
          ) : (
            "Objectif de l'année atteint."
          )}
        </p>
      </CardFoot>
    </Card>
  );
}
