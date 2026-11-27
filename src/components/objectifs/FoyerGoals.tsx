import { useState } from "react";
import type { DashboardData, Profile } from "../../types";
import { goalModel, monthLabel } from "../../utils/objectives";
import { jointMonthsToTarget } from "../../utils/projections";
import { livretStreams } from "../../utils/livrets";
import { lastCash } from "../../utils/cash";
import { withPlans } from "../../utils/plans";
import { localIsoDate } from "../../utils/dates";
import { fmtDate } from "../../utils/format";
import { GoalCheckpoints, GoalEffort, GoalLine } from "../UltimateTargetCard";
import { Avatar, Button, Callout, Card, CardHeader, Gauge, Money, Pct } from "../ui";
import "./FoyerGoals.css";

interface Props {
  members: Profile[];
  /** Données brutes de chaque membre (useMemberData) ; absent = pas encore lu. */
  data: Record<string, DashboardData>;
  /** Rendement supposé de chacun (réglé sur la carte Projection) ; absent : le sien, stocké. */
  rates?: Record<string, number | null>;
  currency: string;
  chooseLabel: string;
  onChoose: (profileId: string) => void;
  /** Effet des projets sur chacun, mois par mois (utils/projects.ts). */
  adjustByOwner?: Record<string, number[]>;
}

/** Rendement stocké d'un profil ; null : rythme actuel. */
export const storedRate = (d: Pick<DashboardData, "projection_interest_enabled" | "projection_interest_rate"> | undefined): number | null =>
  d?.projection_interest_enabled && (d.projection_interest_rate ?? 0) > 0 ? d.projection_interest_rate! : null;

/**
 * Objectifs long terme du foyer : une ligne par personne (chacun garde son
 * objectif et son hypothèse de rendement), puis la somme dans un encadré, en
 * attendant un objectif de foyer : où en est l'ensemble et quand la somme des
 * deux projections atteint la somme des cibles. L'édition se fait dans le profil.
 */
export function FoyerGoals({ members, data, rates, currency, chooseLabel, onChoose, adjustByOwner }: Props) {
  const [now] = useState(() => new Date());
  const lines = members.map((m, i) => {
    const d = data[m.id];
    const t = d?.ultimate_target ?? null;
    const rate = rates && m.id in rates ? rates[m.id] : storedRate(d);
    const projection = d ? withPlans(d.projection, d.plans ?? [], localIsoDate(now), d.positions ?? []).projection : null;
    const model = d && t
      ? goalModel({
          target: t, netWorth: d.net_worth, projection, properties: d.properties, propertyUpdates: d.property_updates, loans: d.loans, rate, now,
          livrets: livretStreams(d.accounts ?? [], projection, d.envelope_summaries ?? [], localIsoDate(now), (id) => lastCash(id, d.entries ?? [], d.accounts ?? [])),
          adjust: adjustByOwner?.[m.id],
        })
      : null;
    return { m, i, d, t, rate, model };
  });
  const withGoal = lines.filter((l) => l.model);
  const sumCurrent = withGoal.reduce((s, l) => s + l.model!.current, 0);
  const sumTarget = withGoal.reduce((s, l) => s + l.model!.target, 0);
  const joint = withGoal.length > 1 ? jointMonthsToTarget(withGoal.map((l) => l.model!.streams), sumTarget) : null;
  // Avec des projets : la date de l'ensemble sans eux, rappelée une fois.
  const hasProjects = withGoal.some((l) => l.model!.streams.adjust?.some((x) => Math.abs(x) >= 0.5));
  const jointWithout = withGoal.length > 1 && hasProjects
    ? jointMonthsToTarget(withGoal.map((l) => ({ ...l.model!.streams, adjust: undefined })), sumTarget)
    : null;

  return (
    <Card className="fg-card" data-tour="objectif-lt">
      <CardHeader title="Objectifs long terme" />
      {lines.map(({ m, i, d, t, rate, model }) => (
        <section key={m.id} className="fg-person" aria-label={`Objectif de ${m.name}`}>
          <div className="fg-top">
            <Avatar name={m.name} size={28} variant={i === 0 ? "solid" : "soft"} />
            <span className="fg-name">{m.name}</span>
            {model && (
              <span className="fg-figures">
                <Money value={model.current} currency={currency} /> <span className="u-faint">sur</span>{" "}
                <Money value={model.target} currency={currency} />
              </span>
            )}
          </div>
          {!d ? (
            <p className="u-note">Lecture…</p>
          ) : !model || !t ? (
            <p className="fg-empty">
              Pas d'objectif long terme.{" "}
              <button type="button" className="ui-link" onClick={() => onChoose(m.id)}>
                {chooseLabel} pour en définir un
              </button>
            </p>
          ) : (
            <>
              <Gauge
                value={model.pct}
                size={8}
                label={`Objectif long terme de ${m.name}`}
                start={<><Pct value={model.pct} />{t.target_date ? ` · échéance ${fmtDate(t.target_date, "long")}` : ""}</>}
              />
              <div className="goal-lines">
                <GoalLine model={model} rate={rate} now={now} />
                <GoalEffort model={model} currency={currency} who={m.name} />
              </div>
              <GoalCheckpoints model={model} currency={currency} max={4} />
            </>
          )}
        </section>
      ))}
      {withGoal.length > 1 && (
        <Callout icon="users">
          Ensemble : <Money value={sumCurrent} currency={currency} /> sur <Money value={sumTarget} currency={currency} /> ·{" "}
          <Pct value={sumTarget > 0 ? (sumCurrent / sumTarget) * 100 : 0} decimals={0} />
          {joint === 0 ? " · atteint" : joint != null ? ` · atteint vers ${monthLabel(now, joint)}` : ""}
          {jointWithout != null && jointWithout !== joint && ` · ${jointWithout === 0 ? "atteint" : monthLabel(now, jointWithout)} sans les projets`}
        </Callout>
      )}
      <div className="fg-foot">
        {members.map((m) => (
          <Button key={m.id} variant="secondary" onClick={() => onChoose(m.id)}>
            Modifier celui de {m.name}
          </Button>
        ))}
      </div>
    </Card>
  );
}
