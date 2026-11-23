import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import type { GeoBreakdown, GeoSlice } from "../utils/geo";
import { useMoney } from "../utils/money";
import { fmtPct } from "../utils/format";

// Échelle séquentielle d'une seule teinte (--seq-*, celle de la répartition) :
// la couleur dit le POIDS, la légende dit la zone. Sept violets fixes par zone
// étaient indiscernables (Chine/Japon à 1,11:1). Au-delà de 5 tranches, la
// traîne se replie dans « Autres » ; « Non classé » garde un neutre.
const SEQ = [1, 2, 3, 4, 5].map((i) => `var(--seq-${i})`);
const MAX_SLICES = SEQ.length;
const UNCLASSIFIED: GeoSlice["zone"] = "Non classé";

export interface GeoDisplaySlice {
  key: string;
  label: string;
  value: number;
  pct: number;
  color: string;
}

export function geoDisplaySlices(byZone: GeoSlice[]): GeoDisplaySlice[] {
  const classified = byZone.filter((s) => s.zone !== UNCLASSIFIED).sort((a, b) => b.value - a.value);
  const head = classified.length > MAX_SLICES ? classified.slice(0, MAX_SLICES - 1) : classified;
  const tail = classified.slice(head.length);
  const out: GeoDisplaySlice[] = head.map((s, i) => ({ key: s.zone, label: s.zone, value: s.value, pct: s.pct, color: SEQ[i] }));
  if (tail.length > 0) {
    out.push({
      key: "autres",
      label: "Autres",
      value: tail.reduce((sum, s) => sum + s.value, 0),
      pct: tail.reduce((sum, s) => sum + s.pct, 0),
      color: SEQ[MAX_SLICES - 1],
    });
  }
  const unclassified = byZone.find((s) => s.zone === UNCLASSIFIED);
  if (unclassified) out.push({ key: UNCLASSIFIED, label: UNCLASSIFIED, value: unclassified.value, pct: unclassified.pct, color: "var(--data-muted)" });
  return out;
}

interface Props {
  breakdown: GeoBreakdown;
  currency: string;
}

export function GeoDonut({ breakdown, currency }: Props) {
  const money = useMoney();
  if (breakdown.total === 0) {
    return <div className="geo-empty">Aucune donnée géographique</div>;
  }
  const data = geoDisplaySlices(breakdown.byZone);
  return (
    <div className="geo-donut">
      <div className="geo-donut-chart">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const slice = payload[0].payload as GeoDisplaySlice;
                return (
                  <div className="geo-donut-tooltip">
                    <span className="geo-donut-tooltip-swatch" style={{ background: slice.color }} />
                    <strong>{slice.label}</strong>
                    <span>{money(slice.value, currency)}</span>
                    <span className="geo-donut-tooltip-pct">{fmtPct(slice.pct)}</span>
                  </div>
                );
              }}
            />
            <Pie data={data} dataKey="value" nameKey="label" innerRadius={55} outerRadius={90} paddingAngle={2}>
              {data.map((s) => (
                <Cell key={s.key} fill={s.color} stroke="var(--bg-card)" />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="geo-legend">
        {data.map((s) => (
            <li key={s.key} className="geo-legend-row">
              <span className="geo-legend-swatch" style={{ background: s.color }} />
              <span className="geo-legend-zone">{s.label}</span>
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
