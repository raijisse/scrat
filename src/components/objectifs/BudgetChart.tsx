import { useMemo } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { usePrivacy } from "../../PrivacyContext";
import { useMoney } from "../../utils/money";
import { PLAN_MONTHS, type ProjectPlan } from "../../utils/projectPlan";
import { monthsBetween, ymAdd, ymLabel } from "../../utils/projects";
import { compactTick, fittedDomain, yAxisTick } from "../NetWorthAreaChart";
import "../NetWorthAreaChart.css";

interface Props {
  plan: ProjectPlan;
  /** Nombre de mois tracés (plafonné à PLAN_MONTHS). */
  months: number;
  /** « AAAA-MM-JJ » : le mois 0. */
  today: string;
  /** Prix visé (ou montant d'un projet Patrimoine) : une ligne horizontale. */
  target?: number | null;
  currency?: string;
  height?: number;
}

interface Row { t: number; ym: string; budget: number; band: [number, number] | null }

const timeOf = (ym: string) => new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1).getTime();

/** Mois tracés : la date + 24 mois, au moins 60, au plus l'horizon du moteur. */
export function chartMonths(plan: ProjectPlan, today: string): number {
  return Math.min(PLAN_MONTHS, Math.max(monthsBetween(today.slice(0, 7), plan.refMonth) + 24, 60));
}

function BudgetTooltip({ active, payload, currency }: { active?: boolean; payload?: { payload: Row }[]; currency?: string }) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="nwchart-tooltip">
      <span className="nwchart-tooltip-label">{ymLabel(row.ym)}</span>
      <span className="nwchart-tooltip-value">{money(row.budget, currency)}</span>
      {row.band && (
        <span className="nwchart-tooltip-label">
          entre {money(row.band[0], currency)} et {money(row.band[1], currency)}
        </span>
      )}
    </div>
  );
}

/**
 * Budget du projet mois après mois : la courbe, la fourchette de taux (± 1
 * point), le mois visé en repère vertical et le prix (ou le montant) en ligne
 * horizontale. Mêmes axes et teintes que la courbe du patrimoine.
 */
export function BudgetChart({ plan, months, today, target = null, currency, height = 220 }: Props) {
  const { hidden } = usePrivacy();
  const rows = useMemo<Row[]>(() => {
    const now = today.slice(0, 7);
    const n = Math.min(PLAN_MONTHS, months);
    return Array.from({ length: n + 1 }, (_, k) => {
      const ym = ymAdd(now, k);
      const b = plan.band(k);
      return { t: timeOf(ym), ym, budget: plan.budget(k), band: b ? [b.low, b.high] : null };
    });
  }, [plan, months, today]);
  const refT = timeOf(plan.refMonth);
  // Cible près du bas du graphique : l'étiquette passe au-dessus du trait, hors des repères de l'axe des mois.
  const targetLow = useMemo(() => {
    if (target === null) return false;
    const vals = rows.flatMap((r) => (r.band ? [...r.band, r.budget] : [r.budget]));
    const lo = Math.min(...vals, target);
    const hi = Math.max(...vals, target);
    return hi > lo && (target - lo) / (hi - lo) < 0.5;
  }, [rows, target]);
  const hasBand = rows.some((r) => r.band && r.band[1] - r.band[0] >= 1);
  const fmtTick = (t: number) => new Date(t).toLocaleDateString("fr-FR", { month: "short", year: "numeric" });

  return (
    <div className="nwchart" role="img" aria-label="Budget au fil des mois">
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={rows} margin={{ top: 18, right: 0, left: 4, bottom: 4 }}>
          <YAxis
            orientation="right"
            domain={fittedDomain(target ?? undefined)}
            tickFormatter={yAxisTick(hidden)}
            tick={hidden ? false : { fill: "var(--text-tertiary)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)", dy: -7 }}
            tickLine={false}
            axisLine={false}
            width={52}
            tickCount={4}
          />
          <CartesianGrid horizontal vertical={false} stroke="var(--grid-line)" strokeWidth={1} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={fmtTick}
            tick={{ fill: "var(--text-tertiary)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
          />
          {target !== null && (
            <ReferenceLine
              className="nwchart-target"
              y={target}
              stroke="var(--violet)"
              strokeWidth={1.4}
              strokeDasharray="1.5 3"
              label={hidden ? undefined : {
                value: compactTick(target), position: targetLow ? "insideBottomRight" : "insideTopRight",
                fill: "var(--violet)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)", fontWeight: "var(--fw-strong)",
              }}
            />
          )}
          <ReferenceLine x={refT} stroke="var(--text-tertiary)" strokeOpacity={0.6} strokeDasharray="2 3" />
          <Tooltip content={(props) => <BudgetTooltip {...(props as object)} currency={currency} />} />
          {hasBand && (
            <Area isAnimationActive={false} type="monotone" dataKey="band" stroke="none" fill="var(--violet)" fillOpacity={0.14} activeDot={false} />
          )}
          <Line isAnimationActive={false} type="monotone" dataKey="budget" stroke="var(--violet)" strokeWidth={2.25} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
