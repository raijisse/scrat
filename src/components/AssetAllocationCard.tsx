import { useState } from "react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { invoke } from "../invoke-adapter";
import type { Allocation, AssetClass, UnclassifiedItem } from "../types";
import { CLASS_LABELS } from "../utils";
import { useMoney } from "../utils/money";
import { useReadOnly } from "../utils/offline";
import { fmtPct } from "../utils/format";
import { Money } from "./Money";
import "./AssetAllocationCard.css";

// Couleur FIXE par classe (l'ordre des tranches suit les montants, pas les
// couleurs), en tokens : une classe qui a sa section prend la couleur de la
// section, comme dans la barre de répartition juste au-dessus (l'immobilier y
// était violet, et ambre ici). Les autres puisent dans la palette --data-*,
// validée à 3:1 sur la carte dans les deux thèmes.
// money_market = la classe des livrets (allocation.rs, cash_class) ; cash = le
// cash d'un PEA ou d'un CTO.
const CLASS_COLORS: Record<AssetClass, string> = {
  stocks: "var(--data-invest)",
  money_market: "var(--data-livrets)",
  real_estate: "var(--data-immo)",
  crypto: "var(--data-crypto)",
  cash: "var(--data-1)",
  bonds: "var(--data-2)",
  funds_euro: "var(--data-3)",
  commodities: "var(--data-4)",
  private_equity: "var(--data-5)",
};
const UNCLASSIFIED_COLOR = "var(--data-muted)";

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
            <span className="alloc-legend-pct num">{fmtPct(s.pct)}</span>
            <Money value={s.value} currency={currency} className="alloc-legend-amount num-sm" />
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
                <Money value={u.amount} currency={currency} className="alloc-unclassified-amount num-sm" />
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
