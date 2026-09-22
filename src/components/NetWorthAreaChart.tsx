import { useId } from "react";
import {
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useMoney } from "../utils/money";
import "./NetWorthAreaChart.css";

export interface NetWorthPoint {
  label: string;
  value: number;
}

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
  return (
    <div className="nwchart-tooltip">
      <span className="nwchart-tooltip-label">{point.label}</span>
      <span className="nwchart-tooltip-value">{money(point.value, currency)}</span>
    </div>
  );
}

export function NetWorthAreaChart({ data, currency, height = 160, background = false }: Props) {
  const gradientId = `nwchart-gradient-${useId().replace(/:/g, "")}`;
  if (data.length === 0) {
    return background ? null : <div className="nwchart-empty">Pas encore d'historique</div>;
  }

  return (
    <div className={background ? "nwchart nwchart-bg" : "nwchart"}>
      <ResponsiveContainer width="100%" height={background ? "100%" : height}>
        {/* Marge droite de 10 : le halo du point final fait 7px de rayon et se
            faisait rogner par le bord du cadre. */}
        <AreaChart data={data} margin={{ top: 6, right: 10, left: 4, bottom: 4 }}>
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
          {!background && (
            <XAxis
              dataKey="label"
              stroke="var(--text-tertiary)"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              minTickGap={48}
            />
          )}
          <Tooltip
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            content={(props: any) => <NWTooltip {...props} currency={currency} />}
          />
          <Area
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
              if (index !== data.length - 1) return <g key={`d-${index}`} />;
              return (
                <g key="last-point">
                  <circle cx={cx} cy={cy} r={7} fill="var(--violet)" opacity={0.18} />
                  <circle cx={cx} cy={cy} r={3} fill="var(--text-bright)" />
                </g>
              );
            }}
            activeDot={{ r: 3.5, fill: "var(--text-bright)", stroke: "var(--violet)", strokeWidth: 1.5 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
