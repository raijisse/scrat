import { progressLabel, type AnnualSummary } from "../utils/objectives";
import { roundParts } from "../utils/growth";

/** « Livret A », « LEP et PEA », « LEP, PEA et AV ». */
const joinLabels = (l: string[]) => (l.length <= 1 ? l[0] ?? "" : `${l.slice(0, -1).join(", ")} et ${l[l.length - 1]}`);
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
  // prévu = progression comptée (vers les cibles) + reste ; un compte qui
  // dépasse sa cible le fait « en plus » et ne réduit pas le reste des autres.
  const beyond = Math.abs(total.beyond) >= 1 ? total.beyond : 0;
  const market = total.done - total.saved;
  // Arrondis à l'euro qui somment exactement au prévu affiché.
  const [counted, remaining] = roundParts([total.counted, total.remaining], total.planned);
  return (
    <Card stretch className="annual-card">
      <CardHeader title={`Objectif ${year}`} sub={<>Solde visé au 31 décembre : <Money value={total.target} currency={currency} /></>} />
      <div className="annual-figures">
        <Money value={counted} signed currency={currency} size="lg" />
        <span className="annual-of">
          depuis janvier, sur <Money value={Math.round(total.planned)} currency={currency} /> prévus
        </span>
      </div>
      <Gauge
        value={total.pct ?? (total.reached ? 100 : 0)}
        size={10}
        label={`Objectif ${year}`}
        start={progressLabel(total.pct, total.reached, (n) => fmtPct(n, { decimals: 0 }))}
        end={<>base au 1er janvier : <Money value={total.base} currency={currency} /></>}
      />
      {beyond !== 0 && (
        <p className="annual-beyond">
          {beyond > 0 ? (
            <>
              En plus : <Money value={beyond} signed currency={currency} /> au-delà de{" "}
              {total.beyondLabels.length > 1 ? "leur cible" : "la cible"}
              {total.beyondLabels.length > 0 && <> de {joinLabels(total.beyondLabels)}</>}. Un compte qui dépasse son
              objectif ne réduit pas le reste des autres.
            </>
          ) : (
            <>
              <Money value={beyond} signed currency={currency} /> sur des comptes restés au-dessus de leur cible : non
              compté dans la progression.
            </>
          )}
        </p>
      )}
      {/* D'où vient la progression : l'épargne (violet) et le marché (vert/rouge). */}
      <div className="annual-split">
        <span className="label-micro">
          D'où vient la progression
          {beyond !== 0 && (
            <>
              {" "}· <Money value={total.done} signed currency={currency} /> au total
            </>
          )}
        </span>
        <StackedBar
          height={6}
          label="Épargne versée et effet marché depuis janvier"
          segments={[
            { value: total.saved, kind: "savings", label: "Épargne versée" },
            { value: market, kind: market < 0 ? "loss" : "gain", label: "Effet marché" },
          ]}
        />
        <Legend
          currency={currency}
          items={[
            { kind: "savings", label: "Épargne versée", amount: total.saved, signed: true },
            {
              kind: market < 0 ? "loss" : "gain",
              label: "Effet marché",
              amount: market,
              signed: true,
              tone: market < 0 ? "neg" : "pos",
            },
          ]}
        />
      </div>
      <CardFoot>
        <p className="annual-caption">
          {remaining > 0 ? (
            <>
              Reste <Money value={remaining} currency={currency} /> pour atteindre l'objectif, compte par
              compte : versements et marchés y comptent tous les deux.
            </>
          ) : (
            "Objectif de l'année atteint."
          )}
        </p>
      </CardFoot>
    </Card>
  );
}
