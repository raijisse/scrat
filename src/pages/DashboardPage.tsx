import { useState } from "react";
import { Hero } from "../components/Hero";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { MetricToggle, useMetricMode } from "../components/MetricToggle";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { PeriodTabs, slicePeriod } from "../components/PeriodTabs";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { useAppData } from "../AppDataContext";
import { partitionAccountsByCompletion } from "../utils/accounts";
import { startOfYearBalance } from "../utils";
import { useMoney } from "../utils/money";
import {
  accountPerfPct,
  groupRowsByCategory,
  type AccountRowData,
} from "../utils/accountRows";
import type { Period } from "../components/PeriodTabs";
import "./DashboardPage.css";

export function DashboardPage() {
  const money = useMoney();
  const {
    accounts,
    projection,
    snapshots,
    portfolioSnapshots,
    allPositions,
    currency,
    netWorth,
    profiles,
    currentProfile,
    reload,
  } = useAppData();

  const [period, setPeriod] = useState<Period>("1A");
  const [metric, setMetric] = useMetricMode();

  // ── Net-worth value ──────────────────────────────────────────────────────────
  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;

  // ── Annual progression ───────────────────────────────────────────────────────
  const totalSoy = accounts.reduce(
    (sum, a) =>
      sum + startOfYearBalance(a.id, a.initial_balance, snapshots, portfolioSnapshots, allPositions),
    0,
  );
  const annualGap = projection ? projection.total_target - totalSoy : 0;
  const annualDone = projection ? projection.total_current - totalSoy : 0;
  const annualPctText = projection
    ? annualGap > 0
      ? `${Math.max(0, (annualDone / annualGap) * 100).toFixed(0)}%`
      : "100%"
    : "—";

  // ── Monthly chart series (full history, no 12-month cap) ─────────────────────
  const MONTH_FR = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Aoû", "Sep", "Oct", "Nov", "Déc"];
  const fullMonthData: { label: string; value: number }[] = (() => {
    const months = [...new Set(snapshots.map((s) => s.month))].sort();
    if (months.length === 0) return [];
    const lastMonth = months[months.length - 1];
    return months.map((m) => {
      const [, mm] = m.split("-");
      const idx = parseInt(mm, 10) - 1;
      let value: number;
      if (m === lastMonth && projection) {
        value = projection.total_current;
      } else {
        value = accounts.reduce((sum, a) => {
          const snap = snapshots.find((s) => s.month === m && s.account_id === a.id);
          const cash = snap?.balance ?? 0;
          const portfolioValue = portfolioSnapshots[`${m}_${a.id}`] ?? 0;
          return sum + cash + portfolioValue;
        }, 0);
      }
      return { label: MONTH_FR[idx] ?? m, value };
    });
  })();

  // Delta this month: last two points of the full series
  let monthDelta: number | undefined;
  if (fullMonthData.length >= 2) {
    monthDelta =
      fullMonthData[fullMonthData.length - 1].value -
      fullMonthData[fullMonthData.length - 2].value;
  }

  // Chart data sliced to selected period
  const chartData = slicePeriod(fullMonthData, period);

  // ── Account groups ───────────────────────────────────────────────────────────
  const perAccount = projection?.per_account ?? [];
  // Keep the active/completed split: show only active accounts (not yet at 100%)
  const { active } = partitionAccountsByCompletion(accounts, perAccount);

  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";

  const rows: AccountRowData[] = active.map((a) => {
    const proj = perAccount.find((p) => p.account_id === a.id);
    const currentBalance = proj?.current_balance ?? a.initial_balance;
    const progressPct = a.target > 0 ? (currentBalance / a.target) * 100 : 0;

    // Lifetime versed: user-curated total_deposits if available, otherwise
    // initial_balance + sum of all snapshot contributions (mirrors AccountCard logic).
    const snapshotContributions = snapshots
      .filter((s) => s.account_id === a.id)
      .reduce((sum, s) => sum + s.total_contributions, 0);
    const lifetimeVersed = a.total_deposits ?? (a.initial_balance + snapshotContributions);
    const perfPct = accountPerfPct(currentBalance, lifetimeVersed);

    return { account: a, currentBalance, progressPct, perfPct, ownerName };
  });

  const groups = groupRowsByCategory(rows);

  // ── Répartition bar ──────────────────────────────────────────────────────────
  const totalGrouped = groups.reduce((s, g) => s + g.subtotal, 0);
  const COLOR_MAP: Record<string, string> = {
    safe: "var(--cyan, var(--green))",
    market: "var(--amber, var(--yellow))",
    retirement: "var(--violet)",
  };

  return (
    <div className="dashboard-page">
      {/* ── Hero ── */}
      <Hero
        netWorth={netWorthValue}
        currency={currency}
        annualPctText={annualPctText}
        objectiveLabel="—"
        monthDelta={monthDelta}
      />

      {/* ── Area chart with period tabs ── */}
      <section className="dashboard-section">
        <PeriodTabs value={period} onChange={setPeriod} />
        <div className="dashboard-chart-wrap">
          <NetWorthAreaChart data={chartData} currency={currency} />
        </div>
      </section>

      {/* ── Répartition bar ── */}
      {totalGrouped > 0 && (
        <div className="dashboard-repartition">
          {groups.map((g) => (
            <div
              key={g.key}
              className="dashboard-repartition-segment"
              style={{
                flex: g.subtotal / totalGrouped,
                background: COLOR_MAP[g.key] ?? "var(--border)",
              }}
              title={`${g.label} · ${money(g.subtotal, currency)}`}
            />
          ))}
        </div>
      )}

      {/* ── Account groups ── */}
      <section className="dashboard-section">
        <div className="dashboard-groups-header">
          <EnvelopeTypingBanner accounts={accounts} onChanged={() => reload()} />
          <MetricToggle mode={metric} onChange={setMetric} />
        </div>
        {groups.map((g) => (
          <AccountRowGroup
            key={g.key}
            label={g.label}
            rows={g.rows}
            currency={currency}
            mode={metric}
          />
        ))}
      </section>
    </div>
  );
}
