import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
} from "recharts";
import type { Account, MonthlySnapshot } from "../types";
import { formatCurrency, themeColor } from "../utils";
import "./MonthlyChart.css";

interface Props {
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  totalTarget: number;
  currency: string;
}

export function MonthlyChart({ accounts, snapshots, totalTarget, currency }: Props) {
  if (snapshots.length === 0) {
    return <div className="chart-empty">Pas encore de données</div>;
  }

  const months = [...new Set(snapshots.map((s) => s.month))].sort();

  // Track last known balance per account to carry forward when a month has no entry
  const lastKnown: Record<string, number> = {};
  for (const account of accounts) {
    lastKnown[account.id] = account.initial_balance;
  }

  const chartData = months.map((month) => {
    const row: Record<string, string | number> = { month: formatMonth(month) };
    let total = 0;
    for (const account of accounts) {
      const snap = snapshots.find(
        (s) => s.month === month && s.account_id === account.id
      );
      const balance = snap?.balance ?? lastKnown[account.id];
      lastKnown[account.id] = balance;
      row[account.id] = balance;
      total += balance;
    }
    row.total = total;
    return row;
  });

  return (
    <div className="monthly-chart">
      <ResponsiveContainer width="100%" height={220}>
        <AreaChart data={chartData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis
            dataKey="month"
            stroke="var(--text-secondary)"
            fontSize={10}
            tickLine={false}
          />
          <YAxis
            stroke="var(--text-secondary)"
            fontSize={10}
            tickLine={false}
            tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`}
          />
          <Tooltip
            contentStyle={{
              background: "var(--bg-card)",
              border: "1px solid var(--border)",
              borderRadius: 4,
              fontSize: 11,
              fontFamily: "inherit",
            }}
            formatter={(value) => formatCurrency(value as number, currency)}
            labelStyle={{ color: "var(--text-bright)" }}
          />
          <ReferenceLine
            y={totalTarget}
            stroke="var(--text-secondary)"
            strokeDasharray="6 4"
            label={{
              value: `Target ${formatCurrency(totalTarget, currency)}`,
              position: "right",
              fill: "var(--text-secondary)",
              fontSize: 10,
            }}
          />
          {accounts.map((account) => (
            <Area
              key={account.id}
              type="monotone"
              dataKey={account.id}
              name={account.label}
              stackId="1"
              stroke={themeColor(account.color)}
              fill={themeColor(account.color)}
              fillOpacity={0.15}
              strokeWidth={1.5}
            />
          ))}
          <Legend
            wrapperStyle={{ fontSize: 10, fontFamily: "inherit" }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function formatMonth(month: string): string {
  const [year, m] = month.split("-");
  const names = ["Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];
  return `${names[parseInt(m) - 1]} ${year.slice(2)}`;
}
