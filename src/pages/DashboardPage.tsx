import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hero } from "../components/Hero";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { PeriodTabs } from "../components/PeriodTabs";
import { MonthlyReviewNudge } from "../components/MonthlyReviewNudge";
import { AssetAllocationCard } from "../components/AssetAllocationCard";
import { useAppData } from "../AppDataContext";
import { sidebarSection, computeAnnualProgress } from "../utils";
import { useMoney } from "../utils/money";
import { buildAccountRows } from "../utils/accountRows";
import {
  buildChartPoints,
  clampedPeriods,
  downsample,
  periodDeltaLabel,
  periodKey,
  sliceByDate,
} from "../utils/chartSeries";
import type { Period } from "../components/PeriodTabs";
import "./DashboardPage.css";

export function DashboardPage() {
  const money = useMoney();
  const navigate = useNavigate();
  const {
    accounts,
    entries,
    projection,
    snapshots,
    portfolioSnapshots,
    allPositions,
    currency,
    netWorth,
    ultimateTarget,
    projectionInterestEnabled,
    projectionInterestRate,
    properties,
    propertyUpdates,
    profiles,
    currentProfile,
    history,
    periodPerf,
    allocation,
    reload,
  } = useAppData();

  const [period, setPeriod] = useState<Period>("1A");

  // ── Net-worth value ──────────────────────────────────────────────────────────
  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;

  // ── Annual progression (shared with the Objectifs page) ──────────────────────
  const annual = computeAnnualProgress(accounts, projection, snapshots, portfolioSnapshots, allPositions);
  const annualPctText = annual ? `${annual.pct.toFixed(0)}%` : "—";

  // ── Daily chart series (period-driven) ───────────────────────────────────────
  // useMemo: buildChartPoints runs toLocaleDateString over up to ~3650 points.
  const chartData = useMemo(() => {
    const pts = sliceByDate(buildChartPoints(history), period);
    return period === "Tout" ? downsample(pts) : pts;
  }, [history, period]);

  // ── Performance over the selected period (backend period_perf) ───────────────
  // The € + % headline come from the SAME source so they never contradict
  // (replaces the old net-worth-curve delta, which mixed scopes/horizons).
  const perf = periodPerf?.[periodKey(period)] ?? null;
  const clamped = clampedPeriods(periodPerf);

  // ── YTD savings (net contributions this calendar year, all accounts) ─────────
  const ytdStart = `${new Date().getFullYear()}-01-01`;
  const ytdSavings = entries
    .filter((e) => e.date >= ytdStart)
    .reduce((sum, e) => sum + e.contribution, 0);

  // ── Per-section répartition ──────────────────────────────────────────────────
  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";
  const perAccount = projection?.per_account ?? [];

  const invAccounts = accounts.filter(
    (a) => sidebarSection(a.envelope_type) === "investissements",
  );
  const invRows = buildAccountRows(invAccounts, perAccount, snapshots, ownerName);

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
      color: "var(--section-invest)",
      path: "/investissements",
    },
    {
      key: "livrets",
      label: "Livrets",
      total: sectionLivretTotal,
      color: "var(--section-livrets)",
      path: "/livrets",
    },
    {
      key: "immobilier",
      label: "Immobilier",
      total: sectionImmobilierTotal,
      color: "var(--section-immo)",
      path: "/immobilier",
    },
  ];

  return (
    <div className="dashboard-page">
      <MonthlyReviewNudge />
      {/* ── Hero (chart as background layer, one period selector) ── */}
      <Hero
        netWorth={netWorthValue}
        latentExitTax={netWorth?.latent_exit_tax ?? 0}
        currency={currency}
        annualPctText={annualPctText}
        annualTargetText={projection ? money(projection.total_target, currency) : undefined}
        perf={perf}
        perfLabel={periodDeltaLabel(period, chartData)}
        period={period}
        allTimePerf={periodPerf?.all ?? null}
        ytdSavings={ytdSavings}
        chart={<NetWorthAreaChart data={chartData} currency={currency} background />}
        periodTabs={<PeriodTabs value={period} onChange={setPeriod} clamped={clamped} />}
      />

      {/* ── EnvelopeTypingBanner ── */}
      <EnvelopeTypingBanner accounts={accounts} onChanged={() => reload()} />

      {/* ── Projection de l'objectif long terme (édition centralisée sur /objectifs) ── */}
      {ultimateTarget && (
        <section className="dashboard-section">
          <header className="dashboard-divider"><span>Objectif long terme</span></header>
          <UltimateTargetCard
            ultimateTarget={ultimateTarget}
            netWorth={netWorth}
            projection={projection}
            properties={properties}
            propertyUpdates={propertyUpdates}
            onTargetSet={() => reload()}
            currency={currency}
            interestEnabled={projectionInterestEnabled}
            interestRate={projectionInterestRate}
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
                  {`${((s.total / sectionTotal) * 100).toFixed(0)}%`}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── Répartition par classes d'actifs ── */}
      {allocation && allocation.total > 0 && (
        <section className="dashboard-section">
          <header className="dashboard-divider"><span>Classes d'actifs</span></header>
          <AssetAllocationCard
            allocation={allocation}
            currency={currency}
            onChanged={() => reload()}
          />
        </section>
      )}

    </div>
  );
}
