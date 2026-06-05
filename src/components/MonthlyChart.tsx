import { useState } from "react";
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
import type { Account, MonthlySnapshot, Entry, Portfolio } from "../types";
import { themeColor } from "../utils";
import { useMoney } from "../utils/money";
import { usePrivacy } from "../PrivacyContext";
import "./MonthlyChart.css";

interface Props {
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  entries: Entry[];
  totalTarget: number;
  currency: string;
  portfolios: Record<string, Portfolio>;
  portfolioSnapshots: Record<string, number>;
}

export function MonthlyChart({ accounts, snapshots, entries, totalTarget, currency, portfolios, portfolioSnapshots }: Props) {
  const money = useMoney();
  const { hidden } = usePrivacy();
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"monthly" | "cumulative">("monthly");

  if (snapshots.length === 0) {
    return <div className="chart-empty">Pas encore de donnees</div>;
  }

  const months = [...new Set(snapshots.map((s) => s.month))].sort();

  const lastKnown: Record<string, number> = {};
  const lastBalance: Record<string, number> = {}; // cash + portfolio, for economic-gain calc
  for (const account of accounts) {
    lastKnown[account.id] = account.initial_balance;
    lastBalance[account.id] = account.initial_balance;
  }

  const lastMonth = months[months.length - 1];

  const chartData = months.map((month) => {
    const row: Record<string, string | number> = { month: formatMonth(month), rawMonth: month };
    let total = 0;
    for (const account of accounts) {
      const snap = snapshots.find(
        (s) => s.month === month && s.account_id === account.id
      );
      const cash = snap?.balance ?? lastKnown[account.id];
      let portfolioValue = 0;
      if (portfolios[account.id]) {
        portfolioValue = month === lastMonth
          ? portfolios[account.id].total_value
          : (portfolioSnapshots[`${month}_${account.id}`] ?? 0);
      }
      const balance = cash + portfolioValue;
      // Economic gain mirrors computeMonthlyGains: balance - prev_balance - contributions.
      // For position accounts this absorbs cash<->shares conversions; for cash-only
      // accounts portfolio_value is 0 and this collapses to legacy capital_gain.
      const contributions = snap?.total_contributions ?? 0;
      const gain = balance - lastBalance[account.id] - contributions;

      lastKnown[account.id] = snap?.balance ?? lastKnown[account.id];
      lastBalance[account.id] = balance;
      row[account.id] = balance;
      row[`${account.id}_contrib`] = contributions;
      row[`${account.id}_gain`] = gain;
      total += balance;
    }
    row.total = total;
    return row;
  });

  const cumulativeData = chartData.map((row) => ({
    month: row.month,
    rawMonth: row.rawMonth,
    total: row.total,
  }));

  return (
    <div className="monthly-chart">
      <div className="chart-toggle">
        <button
          className={`chart-toggle-btn ${viewMode === "monthly" ? "active" : ""}`}
          onClick={() => setViewMode("monthly")}
        >
          Mensuel
        </button>
        <button
          className={`chart-toggle-btn ${viewMode === "cumulative" ? "active" : ""}`}
          onClick={() => setViewMode("cumulative")}
        >
          Cumulé
        </button>
      </div>

      {viewMode === "monthly" ? (
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart
            data={chartData}
            margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onClick={(e: any) => {
              const raw = e?.activePayload?.[0]?.payload?.rawMonth;
              if (raw) setSelectedMonth(selectedMonth === raw ? null : raw);
            }}
            style={{ cursor: "pointer" }}
          >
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
              tickFormatter={(v: number) => (hidden ? "•••" : `${(v / 1000).toFixed(0)}k`)}
              domain={[(dataMin: number) => Math.floor(dataMin * 0.9 / 1000) * 1000, "auto"]}
            />
            <Tooltip content={<ChartTooltip accounts={accounts} currency={currency} />} />
            <ReferenceLine
              y={totalTarget}
              stroke="var(--text-secondary)"
              strokeDasharray="6 4"
              label={{
                value: `Target ${money(totalTarget, currency)}`,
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
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart
            data={cumulativeData}
            margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
          >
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
              tickFormatter={(v: number) => (hidden ? "•••" : `${(v / 1000).toFixed(0)}k`)}
              domain={[(dataMin: number) => Math.floor(dataMin * 0.9 / 1000) * 1000, "auto"]}
            />
            <Tooltip
              contentStyle={{
                background: "var(--bg-card)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                fontSize: 11,
                fontFamily: "inherit",
              }}
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              formatter={(value: any) => [money(Number(value ?? 0), currency), "Total"]}
            />
            <ReferenceLine
              y={totalTarget}
              stroke="var(--text-secondary)"
              strokeDasharray="6 4"
              label={{
                value: `Target ${money(totalTarget, currency)}`,
                position: "right",
                fill: "var(--text-secondary)",
                fontSize: 10,
              }}
            />
            <Area
              type="monotone"
              dataKey="total"
              name="Total"
              stroke="var(--green)"
              fill="var(--green)"
              fillOpacity={0.1}
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      )}

      {viewMode === "monthly" && selectedMonth && (() => {
        const row = chartData.find((r) => r.rawMonth === selectedMonth);
        const balances: Record<string, number> = {};
        const gains: Record<string, number> = {};
        if (row) {
          for (const a of accounts) {
            balances[a.id] = (row[a.id] as number) ?? 0;
            gains[a.id] = (row[`${a.id}_gain`] as number) ?? 0;
          }
        }
        return (
          <MonthDetail
            month={selectedMonth}
            entries={entries.filter((e) => e.date.startsWith(selectedMonth))}
            accounts={accounts}
            snapshots={snapshots.filter((s) => s.month === selectedMonth)}
            balances={balances}
            gains={gains}
            currency={currency}
            onClose={() => setSelectedMonth(null)}
          />
        );
      })()}
    </div>
  );
}

// --- Custom tooltip ---

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ChartTooltip({ active, payload, accounts, currency }: any) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const data = payload[0]?.payload;
  if (!data) return null;

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-month">{data.month}</div>
      {(accounts as Account[]).map((a) => (
        <div key={a.id} className="chart-tooltip-row">
          <span className="chart-tooltip-dot" style={{ background: themeColor(a.color) }} />
          <span className="chart-tooltip-label">{a.label}</span>
          <span className="chart-tooltip-values">
            {money(data[a.id] as number, currency)}
            <span className="chart-tooltip-detail">
              {" "}({(data[`${a.id}_contrib`] as number) >= 0 ? "+" : ""}{money(data[`${a.id}_contrib`] as number, currency)} / {money(data[`${a.id}_gain`] as number, currency)})
            </span>
          </span>
        </div>
      ))}
      <div className="chart-tooltip-total">
        Total: {money(data.total as number, currency)}
      </div>
    </div>
  );
}

// --- Month detail panel ---

function MonthDetail({ month, entries, accounts, snapshots, balances, gains, currency, onClose }: {
  month: string;
  entries: Entry[];
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  balances: Record<string, number>; // cash + portfolio per account for this month
  gains: Record<string, number>;    // economic gain per account for this month
  currency: string;
  onClose: () => void;
}) {
  const money = useMoney();
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const accountMap = Object.fromEntries(accounts.map((a) => [a.id, a]));

  return (
    <div className="month-detail">
      <div className="month-detail-header">
        <span className="month-detail-title">{formatMonth(month)}</span>
        <button className="month-detail-close" onClick={onClose}>✕</button>
      </div>
      {snapshots.map((snap) => {
        const acct = accountMap[snap.account_id];
        if (!acct) return null;
        const balance = balances[snap.account_id] ?? snap.balance;
        const gain = gains[snap.account_id] ?? snap.capital_gain;
        return (
          <div key={snap.account_id} className="month-detail-account">
            <span className="month-detail-dot" style={{ background: themeColor(acct.color) }} />
            <span className="month-detail-label">{acct.label}</span>
            <span className="month-detail-balance">{money(balance, currency)}</span>
            <span className="month-detail-contrib">{snap.total_contributions >= 0 ? "+" : ""}{money(snap.total_contributions, currency)}</span>
            <span className={`month-detail-gain ${gain >= 0 ? "" : "negative"}`}>
              {gain >= 0 ? "+" : ""}{money(gain, currency)}
            </span>
          </div>
        );
      })}
      {sorted.length > 0 && (
        <div className="month-detail-entries">
          <div className="month-detail-entries-title">Ecritures</div>
          {sorted.map((entry) => {
            const acct = accountMap[entry.account_id];
            return (
              <div key={entry.id} className="month-detail-entry">
                <span className="month-detail-date">{entry.date.slice(8)}/{entry.date.slice(5, 7)}</span>
                <span style={{ color: acct ? themeColor(acct.color) : undefined }}>{acct?.label}</span>
                <span>{entry.contribution >= 0 ? "+" : ""}{money(entry.contribution, currency)}</span>
                <span className="month-detail-entry-bal">{money(entry.balance, currency)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatMonth(month: string): string {
  const [year, m] = month.split("-");
  const names = ["Jan", "Fev", "Mar", "Avr", "Mai", "Jun", "Jul", "Aou", "Sep", "Oct", "Nov", "Dec"];
  return `${names[parseInt(m) - 1]} ${year.slice(2)}`;
}
