import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hero } from "../components/Hero";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { PeriodTabs, slicePeriod } from "../components/PeriodTabs";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { YearlyCheckpoints } from "../components/YearlyCheckpoints";
import { useAppData } from "../AppDataContext";
import { sidebarSection, startOfYearBalance } from "../utils";
import { useMoney } from "../utils/money";
import { buildAccountRows } from "../utils/accountRows";
import { usePerfUnit } from "../PerfUnitContext";
import { formatPerf } from "../utils/accountRows";
import { computeUltimateMonthlyGrowth, computeYearlyCheckpoints } from "../utils/projections";
import type { Period } from "../components/PeriodTabs";
import "./DashboardPage.css";

export function DashboardPage() {
  const money = useMoney();
  const navigate = useNavigate();
  const { unit, toggleUnit } = usePerfUnit();
  const {
    accounts,
    projection,
    snapshots,
    portfolioSnapshots,
    allPositions,
    currency,
    netWorth,
    ultimateTarget,
    properties,
    propertyUpdates,
    profiles,
    currentProfile,
    reload,
  } = useAppData();

  const [period, setPeriod] = useState<Period>("1A");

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

  // ── Investment perf KPI ──────────────────────────────────────────────────────
  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";
  const perAccount = projection?.per_account ?? [];

  const invAccounts = accounts.filter(
    (a) => sidebarSection(a.envelope_type) === "investissements",
  );
  const invRows = buildAccountRows(invAccounts, perAccount, snapshots, ownerName);
  const invGain = invRows.reduce((s, r) => s + r.gainEur, 0);
  const invVersed = invRows.reduce((s, r) => s + r.lifetimeVersed, 0);
  const perfText = invVersed > 0
    ? formatPerf(invGain, invVersed, unit, money, currency)
    : undefined;

  // ── Objectif long-terme + jalons ─────────────────────────────────────────────
  const monthlyGrowth = computeUltimateMonthlyGrowth(projection, properties, propertyUpdates);
  const ultimateCheckpoints = ultimateTarget
    ? computeYearlyCheckpoints(netWorthValue, monthlyGrowth, ultimateTarget.amount)
    : [];

  // ── Per-section répartition ──────────────────────────────────────────────────
  const livretAccounts = accounts.filter(
    (a) => sidebarSection(a.envelope_type) === "livrets",
  );
  const livretRows = buildAccountRows(livretAccounts, perAccount, snapshots, ownerName);

  const sectionInvestTotal = invRows.reduce((s, r) => s + r.currentBalance, 0);
  const sectionLivretTotal = livretRows.reduce((s, r) => s + r.currentBalance, 0);
  const sectionImmobilierTotal = netWorth?.total_equity ?? 0;

  const sectionTotal = sectionInvestTotal + sectionLivretTotal + sectionImmobilierTotal;

  const SECTIONS = [
    {
      key: "investissements",
      label: "Actions & Fonds",
      total: sectionInvestTotal,
      color: "var(--violet)",
      path: "/investissements",
    },
    {
      key: "livrets",
      label: "Livrets",
      total: sectionLivretTotal,
      color: "var(--cyan)",
      path: "/livrets",
    },
    {
      key: "immobilier",
      label: "Immobilier",
      total: sectionImmobilierTotal,
      color: "var(--amber)",
      path: "/immobilier",
    },
  ];

  return (
    <div className="dashboard-page">
      {/* ── Hero ── */}
      <Hero
        netWorth={netWorthValue}
        currency={currency}
        annualPctText={annualPctText}
        monthDelta={monthDelta}
        perfText={perfText}
        onPerfClick={toggleUnit}
      />

      {/* ── Area chart with period tabs ── */}
      <section className="dashboard-section">
        <PeriodTabs value={period} onChange={setPeriod} />
        <div className="dashboard-chart-wrap">
          <NetWorthAreaChart data={chartData} currency={currency} />
        </div>
      </section>

      {/* ── EnvelopeTypingBanner ── */}
      <EnvelopeTypingBanner accounts={accounts} onChanged={() => reload()} />

      {/* ── Objectif long-terme ── */}
      {ultimateTarget && (
        <section className="dashboard-section">
          <header className="dashboard-divider">
            <span>Objectif long-terme</span>
          </header>
          <UltimateTargetCard
            ultimateTarget={ultimateTarget}
            netWorth={netWorth}
            projection={projection}
            properties={properties}
            propertyUpdates={propertyUpdates}
            onTargetSet={() => reload()}
            currency={currency}
          />
        </section>
      )}

      {/* ── Jalons annuels ── */}
      {ultimateTarget && ultimateCheckpoints.length > 0 && (
        <section className="dashboard-section">
          <header className="dashboard-divider">
            <span>Projections au rythme actuel</span>
          </header>
          <YearlyCheckpoints
            checkpoints={ultimateCheckpoints}
            currency={currency}
            max={6}
          />
        </section>
      )}

      {/* ── Per-section répartition ── */}
      {sectionTotal > 0 && (
        <section className="dashboard-section">
          {/* Proportional bar */}
          <div className="dashboard-repartition">
            {SECTIONS.filter((s) => s.total > 0).map((s) => (
              <div
                key={s.key}
                className="dashboard-repartition-segment"
                style={{
                  flex: s.total / sectionTotal,
                  background: s.color,
                }}
                title={`${s.label} · ${money(s.total, currency)}`}
              />
            ))}
          </div>
          {/* Clickable section rows */}
          <div className="dashboard-sections">
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                className="dashboard-section-row"
                onClick={() => navigate(s.path)}
                aria-label={s.label}
                type="button"
              >
                <span
                  className="dashboard-section-dot"
                  style={{ background: s.color }}
                />
                <span className="dashboard-section-label">{s.label}</span>
                <span className="dashboard-section-total">{money(s.total, currency)}</span>
                <span className="dashboard-section-pct">
                  {sectionTotal > 0
                    ? `${((s.total / sectionTotal) * 100).toFixed(0)}%`
                    : "—"}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
