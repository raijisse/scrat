import { useState } from "react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { invoke } from "../invoke-adapter";
import type { Allocation, AssetClass, UnclassifiedItem } from "../types";
import { CLASS_LABELS } from "../utils";
import { useMoney } from "../utils/money";
import { useReadOnly } from "../utils/offline";
import { fmtPct } from "../utils/format";
import "./AssetAllocationCard.css";

// Palette FIXE par classe (l'ordre des tranches suit les montants, pas les couleurs).
// Même esprit que GeoDonut : violets pour le risqué, froids pour le sécurisé,
// gris pour « À classer ».
const CLASS_COLORS: Record<AssetClass, string> = {
  stocks: "#7c3aed",
  bonds: "#00d4ff",
  funds_euro: "#20b2aa",
  money_market: "#9061f9",
  cash: "#a78bfa",
  real_estate: "#ffb300",
  crypto: "#f472b6",
  commodities: "#eab308",
  private_equity: "#6d28d9",
};
const UNCLASSIFIED_COLOR = "#9ca3af";

interface DonutSlice {
  key: string;
  label: string;
  value: number;
  pct: number;
  color: string;
}

interface Props {
  allocation: Allocation;
  currency: string;
  onChanged: () => void; // le parent recharge get_all_data
}

export function AssetAllocationCard({ allocation, currency, onChanged }: Props) {
  const money = useMoney();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Lecture seule (cumul : ids préfixés ; offline) : on liste sans proposer de classer.
  const readOnly = useReadOnly();

  const unclassifiedTotal = allocation.unclassified.reduce((s, u) => s + u.amount, 0);
  const slices: DonutSlice[] = allocation.slices.map((s) => ({
    key: s.asset_class,
    label: CLASS_LABELS[s.asset_class],
    value: s.amount,
    pct: s.pct,
    color: CLASS_COLORS[s.asset_class],
  }));
  if (unclassifiedTotal > 0) {
    slices.push({
      key: "unclassified",
      label: "À classer",
      value: unclassifiedTotal,
      pct: allocation.total > 0 ? (unclassifiedTotal / allocation.total) * 100 : 0,
      color: UNCLASSIFIED_COLOR,
    });
  }

  if (allocation.total <= 0 || slices.length === 0) return null;

  const classify = async (item: UnclassifiedItem, value: AssetClass) => {
    setBusyId(item.id);
    try {
      if (item.kind === "account") {
        await invoke("set_account_asset_class", { accountId: item.id, assetClass: value });
      } else {
        await invoke("set_position_asset_class", { positionId: item.id, assetClass: value });
      }
      onChanged();
    } catch (err) {
      console.error("[scrat] classify failed", err);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="alloc-card">
      <div className="alloc-donut">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const s = payload[0].payload as DonutSlice;
                return (
                  <div className="alloc-tooltip">
                    <span className="alloc-swatch" style={{ background: s.color }} />
                    <strong>{s.label}</strong>
                    <span>{money(s.value, currency)}</span>
                    <span className="alloc-tooltip-pct">{fmtPct(s.pct)}</span>
                  </div>
                );
              }}
            />
            <Pie data={slices} dataKey="value" nameKey="label" innerRadius={55} outerRadius={90} paddingAngle={2}>
              {slices.map((s) => (
                <Cell key={s.key} fill={s.color} stroke="var(--bg-card)" />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="alloc-legend">
        {slices.map((s) => (
          <li key={s.key} className="alloc-legend-row">
            <span className="alloc-swatch" style={{ background: s.color }} />
            <span className="alloc-legend-label">{s.label}</span>
            <span className="alloc-legend-pct">{fmtPct(s.pct)}</span>
            <span className="alloc-legend-amount">{money(s.value, currency)}</span>
          </li>
        ))}
      </ul>
      {allocation.unclassified.length > 0 && (
        <details className="alloc-unclassified">
          <summary>
            {money(unclassifiedTotal, currency)} à classer{readOnly ? "" : " — choisis une classe"}
          </summary>
          <ul>
            {allocation.unclassified.map((u) => (
              <li key={u.id} className="alloc-unclassified-row">
                <span className="alloc-unclassified-label">{u.label}</span>
                <span className="alloc-unclassified-amount">{money(u.amount, currency)}</span>
                {!readOnly && (
                  <select
                    className="alloc-classify"
                    aria-label={`Classer ${u.label}`}
                    defaultValue=""
                    disabled={busyId === u.id}
                    onChange={(e) => {
                      if (e.target.value) classify(u, e.target.value as AssetClass);
                    }}
                  >
                    <option value="" disabled>
                      Classer…
                    </option>
                    {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                      <option key={c} value={c}>
                        {CLASS_LABELS[c]}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
