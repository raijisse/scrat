import { useMemo } from "react";
import { Bar, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Candle } from "../../types";
import { useMoney } from "../../utils/money";
import { fmtSince } from "../../utils/perfDisplay";
import { movingAverage } from "../../utils/market";

interface Point extends Candle {
  range: [number, number];
  ma20: number | null;
  ma50: number | null;
}

/** Une bougie : la mèche du plus bas au plus haut, le corps de l'ouverture à la clôture. */
function CandleShape(props: { x?: number; y?: number; width?: number; height?: number; payload?: Point }) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = props;
  if (!payload) return null;
  const { open, close, high, low } = payload;
  const span = high - low || 1;
  const yOf = (v: number) => y + ((high - v) / span) * height;
  const up = close >= open;
  const cx = x + width / 2;
  const top = yOf(Math.max(open, close));
  const body = Math.max(1, yOf(Math.min(open, close)) - top);
  const w = Math.max(1, Math.min(9, width * 0.7));
  return (
    <g className={up ? "mk-candle mk-candle--up" : "mk-candle mk-candle--down"}>
      <line x1={cx} x2={cx} y1={y} y2={y + height} />
      <rect x={cx - w / 2} y={top} width={w} height={body} />
    </g>
  );
}

/**
 * Chandeliers d'un titre, avec les moyennes mobiles 20 et 50 jours (calculées
 * sur toute l'année, puis coupées à la période), le seuil d'alerte et le prix
 * de revient en lignes.
 */
export function CandleChart({ candles, days, threshold, cost, currency }: {
  candles: Candle[];
  days: number;
  threshold?: number;
  cost?: number;
  currency?: string;
}) {
  const money = useMoney();
  const data = useMemo<Point[]>(() => {
    const closes = candles.map((c) => c.close);
    const m20 = movingAverage(closes, 20);
    const m50 = movingAverage(closes, 50);
    return candles.map((c, i) => ({ ...c, range: [c.low, c.high] as [number, number], ma20: m20[i], ma50: m50[i] })).slice(-days);
  }, [candles, days]);
  if (data.length < 2) return null;
  const lows = data.map((d) => d.low);
  const highs = data.map((d) => d.high);
  // Une ligne loin de la période (un prix de revient d'il y a des années)
  // écraserait les bougies : tracée seulement si elle reste à 20 % de la plage.
  const lo = Math.min(...lows);
  const hi = Math.max(...highs);
  const near = (v: number | undefined) => v != null && v >= lo - (hi - lo) * 0.2 - lo * 0.02 && v <= hi + (hi - lo) * 0.2 + hi * 0.02;
  const drawThreshold = near(threshold) ? threshold : undefined;
  const drawCost = near(cost) ? cost : undefined;
  const extra = [drawThreshold, drawCost].filter((v): v is number => v != null);
  const min = Math.min(...lows, ...extra);
  const max = Math.max(...highs, ...extra);
  const pad = (max - min) * 0.05 || 1;
  const fmt = (v: number) => money(v, currency, { decimals: 2 });
  // Un repère par mois : le premier jour de cotation de chaque mois de la période.
  const ticks = data.filter((d, i) => i === 0 || d.date.slice(0, 7) !== data[i - 1].date.slice(0, 7)).map((d) => d.date);
  return (
    <div className="mk-chart" role="img" aria-label="Chandeliers">
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <XAxis dataKey="date" ticks={ticks} tickFormatter={(d: string) => fmtSince(d).replace(/^\S+ /, "")} minTickGap={40} tickLine={false} axisLine={false} className="mk-axis" />
          <YAxis
            domain={[min - pad, max + pad]}
            orientation="right"
            width={56}
            tickFormatter={(v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: v >= 100 ? 0 : 2 })}
            tickLine={false}
            axisLine={false}
            className="mk-axis"
          />
          <Tooltip
            cursor={{ strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const p = active ? (payload?.[0]?.payload as Point | undefined) : undefined;
              if (!p) return null;
              return (
                <div className="mk-tip">
                  <b>{fmtSince(p.date)}</b>
                  <span>Ouverture {fmt(p.open)}</span>
                  <span>Plus haut {fmt(p.high)}</span>
                  <span>Plus bas {fmt(p.low)}</span>
                  <span>Clôture {fmt(p.close)}</span>
                  {p.ma20 != null && <span>MM 20 {fmt(p.ma20)}</span>}
                  {p.ma50 != null && <span>MM 50 {fmt(p.ma50)}</span>}
                </div>
              );
            }}
          />
          {drawThreshold != null && <ReferenceLine y={drawThreshold} className="mk-ref mk-ref--threshold" strokeDasharray="4 3" />}
          {drawCost != null && <ReferenceLine y={drawCost} className="mk-ref mk-ref--cost" strokeDasharray="1 3" />}
          <Bar dataKey="range" shape={<CandleShape />} isAnimationActive={false} />
          <Line dataKey="ma20" dot={false} className="mk-ma mk-ma--20" isAnimationActive={false} connectNulls />
          <Line dataKey="ma50" dot={false} className="mk-ma mk-ma--50" isAnimationActive={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="mk-legend" aria-hidden="true">
        <span className="mk-legend-ma20">MM 20</span>
        <span className="mk-legend-ma50">MM 50</span>
        {threshold != null && <span className="mk-legend-threshold">Seuil {fmt(threshold)}</span>}
        {cost != null && <span className="mk-legend-cost">Prix de revient {fmt(cost)}</span>}
      </div>
    </div>
  );
}
