import { useMemo, useState } from "react";
import type { DashboardData, NetWorth, Projection } from "../../types";
import { buildChartPoints, downsample, withProjection } from "../../utils/chartSeries";
import { fmtPct } from "../../utils/format";
import { computeMonthlyContributions, impliedReturn, projectCompound, projectLinear, trendHistory } from "../../utils/projections";
import { monthlyRepayments } from "../../utils/propertyEquity";
import type { RichText as RichParts } from "../../utils/richText";
import type { LivretStream } from "../../utils/livrets";
import { NetWorthAreaChart } from "../NetWorthAreaChart";
import { CONTRIBUTION_LABEL, type ContributionSource } from "../../utils/plans";
import { Card, CardHeader, Chip, EmptyState, InfoTip, RichText, Segmented } from "../ui";
import "./ProjectionCard.css";

type Horizon = "12" | "24" | "36" | "60" | "120";
const HORIZONS: { value: Horizon; label: string }[] = [
  { value: "12", label: "+1a" },
  { value: "24", label: "+2a" },
  { value: "36", label: "+3a" },
  { value: "60", label: "+5a" },
  { value: "120", label: "+10a" },
];
const KEY = "scrat.objectifs.horizon";

function readHorizon(): Horizon {
  try {
    const v = localStorage.getItem(KEY);
    return HORIZONS.some((h) => h.value === v) ? (v as Horizon) : "60";
  } catch {
    return "60";
  }
}

type Data = Pick<DashboardData, "history" | "accounts" | "entries" | "account_history" | "properties" | "property_updates" | "loans">;

interface Props {
  data: Data;
  netWorth: NetWorth | null;
  projection: Projection | null;
  /** Hypothèse de l'objectif long terme (null = rythme des 12 derniers mois). */
  rate: number | null;
  /** Livrets réglementés : avec un taux supposé, ils gardent le leur. */
  livrets?: LivretStream[];
  currency: string;
  /** D'où viennent les apports (plans actifs ou rythme moyen) et l'écart
   *  mensuel des plans sur le rythme moyen des comptes concernés. */
  contributions?: { source: ContributionSource; delta: number };
}

/** Ce que l'effet marché exclut, derrière l'icône. */
const IMPLIED_INFO = "Gains et pertes de marché rapportés au patrimoine financier moyen, hors versements, comptes ajoutés et immobilier.";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

/**
 * Projection du patrimoine (déplacée de l'accueil) : la tendance des 12
 * derniers mois — sans les marches des comptes ajoutés (calc01) — ou, si
 * l'objectif long terme suppose un rendement, les versements capitalisés à ce
 * taux (les livrets au leur, plafond compris), la bande verte étant la part
 * des intérêts composés.
 */
export function ProjectionCard({ data, netWorth, projection, rate, livrets, currency, contributions = { source: "pace", delta: 0 } }: Props) {
  const [horizon, setHorizonState] = useState<Horizon>(readHorizon);
  const setHorizon = (h: Horizon) => {
    setHorizonState(h);
    try {
      localStorage.setItem(KEY, h);
    } catch {
      /* stockage indisponible */
    }
  };
  const months = Number(horizon);
  const trend = useMemo(() => trendHistory(data), [data]);
  const available = useMemo(() => projectLinear(trend, 12) !== null, [trend]);

  const proj = useMemo(() => {
    if (rate === null) {
      const p = projectLinear(trend, months, new Date(), contributions.delta);
      return p && { points: p.points, monthly: p.monthlyRate };
    }
    const p = projectCompound(data.history, months, {
      realEstateStart: netWorth?.total_equity ?? 0,
      realEstateMonthly: monthlyRepayments(data),
      monthlyContribution: computeMonthlyContributions(projection),
      annualRate: rate,
      livrets,
    });
    return p && { points: p.points, monthly: p.monthlyContribution };
  }, [rate, trend, months, data, netWorth, projection, livrets, contributions.delta]);

  const implied = useMemo(() => impliedReturn(data), [data]);

  const series = useMemo(() => {
    // Le passé récent seulement : sur +10 ans, deux ans d'historique suffisent à lire la pente.
    const last = data.history[data.history.length - 1]?.date;
    const from = last ? `${+last.slice(0, 4) - 2}${last.slice(4)}` : "";
    const past = downsample(buildChartPoints(data.history.filter((p) => p.date >= from)), 400);
    return withProjection(past, proj?.points ?? null);
  }, [data.history, proj]);

  const end = proj?.points[proj.points.length - 1];
  const headline: RichParts | null = end
    ? rate === null
      ? contributions.source === "pace"
        ? [
            `≈ `, { money: end.total }, ` en ${monthYear(end.date)} au rythme des 12 derniers mois (`,
            { money: proj!.monthly, signed: true }, `/mois, comptes ajoutés exclus).`,
          ]
        : [`≈ `, { money: end.total }, ` en ${monthYear(end.date)} à `, { money: proj!.monthly, signed: true }, `/mois.`]
      : [
          `≈ `, { money: end.total }, ` en ${monthYear(end.date)} avec ${fmtPct(rate, { ratio: true })}/an : versements `,
          { money: proj!.monthly, signed: true }, `/mois, dont `,
          { money: end.total - ((end as { contributed?: number }).contributed ?? end.total) },
          ` d'intérêts composés.`,
        ]
    : null;

  return (
    <Card className="proj-card">
      <CardHeader
        title="Projection du patrimoine"
        sub={
          rate === null
            ? "Tendance des 12 derniers mois, prolongée."
            : livrets?.length
              ? `Placements à ${fmtPct(rate, { ratio: true })}/an (hypothèse de l'objectif long terme), livrets à leur taux.`
              : `Versements capitalisés à ${fmtPct(rate, { ratio: true })}/an (hypothèse de l'objectif long terme).`
        }
        action={
          <Segmented
            label="Horizon de projection"
            options={HORIZONS.map((h) => ({ ...h, disabled: !available }))}
            value={horizon}
            onChange={setHorizon}
          />
        }
      />
      {!available ? (
        <EmptyState
          compact
          icon="trend"
          title="Pas encore assez d'historique"
          body="Il faut au moins 3 mois de relevés."
        />
      ) : (
        <>
          <NetWorthAreaChart data={series} currency={currency} height={260} axisY />
          <ul className="proj-legend" aria-hidden="true">
            <li><i className="proj-sw proj-sw--past" />Patrimoine</li>
            <li><i className="proj-sw proj-sw--proj" />Projection</li>
            {rate !== null && <li><i className="proj-sw proj-sw--band" />Intérêts composés</li>}
          </ul>
          {headline && (
            <p className="proj-headline">
              <RichText parts={headline} currency={currency} />
            </p>
          )}
          <Chip size="sm" variant={contributions.source === "pace" ? "neutral" : "violet"} className="proj-source">
            {CONTRIBUTION_LABEL[contributions.source]}
          </Chip>
        </>
      )}
      <p className="u-note proj-implied">
        {implied === null ? (
          "Effet marché sur 12 mois : pas encore 12 mois d'historique."
        ) : (
          <>
            Effet marché sur 12 mois :{" "}
            <span className={`num ${implied < 0 ? "money-neg" : "money-pos"}`}>{fmtPct(implied, { ratio: true, signed: true })}</span> du
            patrimoine financier moyen
            {rate !== null && <> · hypothèse {fmtPct(rate, { ratio: true })}/an</>}
            {"\u00a0"}
            <InfoTip label="Effet marché sur 12 mois" text={IMPLIED_INFO} />
          </>
        )}
      </p>
    </Card>
  );
}
