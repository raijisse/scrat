import { useId } from "react";
import {
  ComposedChart,
  Area,
  Line,
  ReferenceLine,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useMoney } from "../utils/money";
import "./NetWorthAreaChart.css";

import type { NetWorthPoint } from "../utils/chartSeries";
export type { NetWorthPoint };

interface Props {
  data: NetWorthPoint[];
  currency: string;
  height?: number;
  /** Background mode: no axis, fills its container (hero usage). */
  background?: boolean;
}

function NWTooltip({
  active,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload,
  currency,
}: {
  active?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any[];
  currency: string;
}) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as NetWorthPoint;
  // Au point de jonction, `value` existe : c'est une valeur réelle, pas projetée.
  const isProjected = point.value === undefined;
  const amount = point.value ?? point.projected;
  if (amount === undefined) return null;
  return (
    <div className="nwchart-tooltip">
      <span className="nwchart-tooltip-label">{point.label}{isProjected ? " · projeté" : ""}</span>
      <span className="nwchart-tooltip-value">{money(amount, currency)}</span>
    </div>
  );
}

export function NetWorthAreaChart({ data, currency, height = 160, background = false }: Props) {
  const gradientId = `nwchart-gradient-${useId().replace(/:/g, "")}`;
  const fmtTick = (t: number) =>
    new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  if (data.length === 0) {
    return background ? null : <div className="nwchart-empty">Pas encore d'historique</div>;
  }

  // Dernier point PASSÉ (celui qu'on marque) et jonction vers la projection.
  let lastPastIndex = -1;
  data.forEach((p, i) => { if (p.value !== undefined) lastPastIndex = i; });
  const hasProjection = data.some((p) => p.projected !== undefined && p.value === undefined);
  const junctionT = lastPastIndex >= 0 ? data[lastPastIndex].t : undefined;
  // Change d'horizon = nouvelle fin de projection : la clé remonte la ligne
  // pointillée pour rejouer son tracé (une animation CSS ne joue qu'au montage).
  const projectionKey = hasProjection ? `proj-${data[data.length - 1].t}` : undefined;

  return (
    <div className={background ? "nwchart nwchart-bg" : "nwchart"}>
      <ResponsiveContainer width="100%" height={background ? "100%" : height}>
        {/* Marge droite de 10 : le halo du point final fait 7px de rayon et se
            faisait rogner par le bord du cadre. */}
        <ComposedChart data={data} margin={{ top: 6, right: 10, left: 4, bottom: 4 }}>
          <defs>
            {/* Trois arrêts et non deux : le remplissage doit s'éteindre AVANT
                le bas du cadre pour que la courbe se fonde dans le fond au lieu
                d'y poser un bloc coloré. */}
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--violet)" stopOpacity={0.26} />
              <stop offset="55%" stopColor="var(--violet)" stopOpacity={0.09} />
              <stop offset="100%" stopColor="var(--violet)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {/* Fitted Y domain (hidden axis): a net worth varying ±3 % must use
              the full vertical space, not look flat against [0, max]. */}
          <YAxis
            hide
            domain={[(min: number) => min * 0.995, (max: number) => max * 1.005]}
          />
          {/* Repères horizontaux très pâles : sans eux, la courbe est un lavis
              décoratif sur lequel on ne peut lire aucune valeur. Pas de repères
              verticaux — ils hachent la lecture d'une série temporelle. */}
          <CartesianGrid
            horizontal
            vertical={false}
            stroke="var(--text-primary)"
            strokeOpacity={0.055}
            strokeWidth={1}
          />
          {/* Axe temporel numérique, masqué en mode fond : l'échelle reste
              temporelle (les mois projetés ne sont pas équidistants des jours
              passés) sans rien afficher. */}
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            hide={background}
            tickFormatter={fmtTick}
            stroke="var(--text-tertiary)"
            fontSize={10}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
          />
          {hasProjection && junctionT !== undefined && (
            <ReferenceLine
              className="nwchart-junction"
              x={junctionT}
              stroke="var(--text-tertiary)"
              strokeOpacity={0.5}
              strokeDasharray="2 3"
            />
          )}
          <Tooltip
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            content={(props: any) => <NWTooltip {...props} currency={currency} />}
          />
          {/* Pas d'interpolation Recharts : elle apparie les points par index, or
              changer de période ou d'horizon change leur nombre ET l'échelle de
              temps — la courbe se tordait pendant 1,5 s pendant que le pointillé
              et l'axe sautaient d'un coup. La courbe se recale en une image ; seul
              le futur se trace (voir .nwchart-projection). */}
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="value"
            stroke="var(--violet)"
            strokeWidth={1.75}
            fill={`url(#${gradientId})`}
            /* Le dernier point est marqué, et lui seul : c'est là qu'on regarde.
               `dot` est une fonction pour ne rendre QUE ce point — une série de
               3 650 jours avec un disque par point serait illisible. */
            dot={(props) => {
              const { cx, cy, index } = props as { cx: number; cy: number; index: number };
              if (index !== lastPastIndex) return <g key={`d-${index}`} />;
              return (
                <g key="last-point">
                  <circle cx={cx} cy={cy} r={7} fill="var(--violet)" opacity={0.18} />
                  <circle cx={cx} cy={cy} r={3} fill="var(--text-bright)" />
                </g>
              );
            }}
            activeDot={{ r: 3.5, fill: "var(--text-bright)", stroke: "var(--violet)", strokeWidth: 1.5 }}
          />
          {hasProjection && (
            <Line
              key={projectionKey}
              className="nwchart-projection"
              type="monotone"
              dataKey="projected"
              stroke="var(--violet)"
              strokeWidth={1.75}
              strokeDasharray="4 4"
              dot={false}
              activeDot={{ r: 3.5, fill: "var(--text-bright)", stroke: "var(--violet)", strokeWidth: 1.5 }}
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
