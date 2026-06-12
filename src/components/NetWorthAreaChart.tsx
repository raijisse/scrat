import { useId } from "react";
import {
  AreaChart,
  Area,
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
        <AreaChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--violet)" stopOpacity={0.25} />
              <stop offset="100%" stopColor="var(--violet)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {/* Fitted Y domain (hidden axis): a net worth varying ±3 % must use
              the full vertical space, not look flat against [0, max]. */}
          <YAxis
            hide
            domain={[(min: number) => min * 0.995, (max: number) => max * 1.005]}
          />
          {!background && (
            <XAxis
              dataKey="label"
              stroke="var(--text-secondary)"
              fontSize={10}
              tickLine={false}
              axisLine={false}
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
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: "var(--violet)", strokeWidth: 0 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
