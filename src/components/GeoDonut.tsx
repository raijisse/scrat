import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import type { GeoBreakdown, GeoSlice } from "../utils/geo";
import type { Zone } from "../utils/tickerGeo";
import { useMoney } from "../utils/money";
import { fmtPct } from "../utils/format";

// Stepped violet shades; "Non classé" is grey.
const ZONE_COLOR: Record<Zone, string> = {
  "Amérique du Nord": "#7c3aed",
  Europe: "#9061f9",
  Chine: "#a78bfa",
  Japon: "#b794f6",
  "Reste de l'Asie": "#c4b5fd",
  "Amérique latine": "#6d28d9",
  "Reste du monde": "#553c9a",
  "Non classé": "#9ca3af",
};

interface Props {
  breakdown: GeoBreakdown;
  currency: string;
}

export function GeoDonut({ breakdown, currency }: Props) {
  const money = useMoney();
  if (breakdown.total === 0) {
    return <div className="geo-empty">Aucune donnée géographique</div>;
  }
  const data = breakdown.byZone;
  return (
    <div className="geo-donut">
      <div className="geo-donut-chart">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const slice = payload[0].payload as GeoSlice;
                return (
                  <div className="geo-donut-tooltip">
                    <span className="geo-donut-tooltip-swatch" style={{ background: ZONE_COLOR[slice.zone] }} />
                    <strong>{slice.zone}</strong>
                    <span>{money(slice.value, currency)}</span>
                    <span className="geo-donut-tooltip-pct">{fmtPct(slice.pct)}</span>
                  </div>
                );
              }}
            />
            <Pie data={data} dataKey="value" nameKey="zone" innerRadius={55} outerRadius={90} paddingAngle={2}>
              {data.map((s) => (
                <Cell key={s.zone} fill={ZONE_COLOR[s.zone]} stroke="var(--bg-card)" />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="geo-legend">
        {data.map((s) => (
            <li key={s.zone} className="geo-legend-row">
              <span className="geo-legend-swatch" style={{ background: ZONE_COLOR[s.zone] }} />
              <span className="geo-legend-zone">{s.zone}</span>
              <span className="geo-legend-pct">{fmtPct(s.pct)}</span>
              <span className="geo-legend-amount">{money(s.value, currency)}</span>
            </li>
          ))}
      </ul>
      {breakdown.unclassified > 0 && (
        <p className="geo-hint">
          {money(breakdown.unclassified, currency)} non classé — assigne une zone à ces actifs ci-dessous.
        </p>
      )}
    </div>
  );
}
