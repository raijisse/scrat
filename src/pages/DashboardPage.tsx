import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hero } from "../components/Hero";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { NetWorthAreaChart } from "../components/NetWorthAreaChart";
import { PeriodTabs } from "../components/PeriodTabs";
import { ProjectionTabs, type ProjectionHorizon } from "../components/ProjectionTabs";
import { computeMonthlyContributions, computeMonthlyCrdDelta, financialHistory, impliedAnnualReturn, projectCompound, projectLinear } from "../utils/projections";
import { MonthlyReviewNudge } from "../components/MonthlyReviewNudge";
import { AssetAllocationCard } from "../components/AssetAllocationCard";
import { useAppData } from "../AppDataContext";
import { sidebarSection, computeAnnualProgress } from "../utils";
import { useMoney } from "../utils/money";
import { buildAccountRows } from "../utils/accountRows";
import {
  buildChartPoints,
  withProjection,
  clampedPeriods,
  downsample,
  periodDeltaLabel,
  periodKey,
  sliceByDate,
} from "../utils/chartSeries";
import type { Period } from "../components/PeriodTabs";
import "./DashboardPage.css";
import { Money } from "../components/Money";
import { fmtPct } from "../utils/format";

const HORIZON_KEY = "scrat.projection.horizon";
const HORIZONS: ProjectionHorizon[] = [0, 12, 24, 36, 60, 120];

function readHorizon(): ProjectionHorizon {
  try {
    const n = Number(localStorage.getItem(HORIZON_KEY));
    return (HORIZONS as number[]).includes(n) ? (n as ProjectionHorizon) : 0;
  } catch {
    return 0;
  }
}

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
    isCumul,
  } = useAppData();

  // « Tout » par défaut : le rendement depuis l'origine est le chiffre qu'on
  // veut voir en ouvrant l'app. Il était auparavant dupliqué en permanence par
  // une ligne « Depuis l'origine » sous la ligne de perf — l'onglet le porte
  // désormais seul (cf. 2df22d4).
  const [period, setPeriod] = useState<Period>("Tout");

  // Horizon de projection (Off par défaut), persisté. En cumul, `history` est
  // déjà l'historique fusionné : rien de spécial à faire.
  const [horizon, setHorizonState] = useState<ProjectionHorizon>(readHorizon);
  const setHorizon = (h: ProjectionHorizon) => {
    setHorizonState(h);
    try { localStorage.setItem(HORIZON_KEY, String(h)); } catch { /* stockage indisponible */ }
  };
  // Onglets grisés quand l'historique est trop court pour projeter (testé avec
  // un horizon positif quelconque, indépendamment de la sélection).
  const projectionAvailable = useMemo(() => projectLinear(history, 12) !== null, [history]);
  // Lié au toggle « intérêts composés » de l'objectif long terme : activé, on
  // capitalise les versements seuls au taux choisi (même modèle que la date
  // d'atteinte) ; sinon, on prolonge la tendance des 12 derniers mois, qui
  // contient déjà la performance passée — d'où aucun taux dans ce cas.
  const compoundRate = projectionInterestEnabled && projectionInterestRate > 0 ? projectionInterestRate : null;
  const streams = useMemo(() => ({
    realEstateStart: netWorth?.total_equity ?? 0,
    realEstateMonthly: computeMonthlyCrdDelta(properties, propertyUpdates),
    monthlyContribution: computeMonthlyContributions(projection),
  }), [netWorth, properties, propertyUpdates, projection]);
  const proj = useMemo(() => {
    if (compoundRate === null) {
      const p = projectLinear(history, horizon);
      return p && { points: p.points, monthly: p.monthlyRate, rate: null };
    }
    const p = projectCompound(history, horizon, { ...streams, annualRate: compoundRate });
    return p && { points: p.points, monthly: p.monthlyContribution, rate: compoundRate };
  }, [history, horizon, compoundRate, streams]);
  // Repère « ta dernière année » face à l'hypothèse : explique pourquoi les deux
  // modes divergent (une année meilleure que le taux → projection composée plus basse).
  // Sur le seul financier : une réévaluation immo n'est pas du rendement.
  const implied = useMemo(
    () => (proj ? impliedAnnualReturn(financialHistory(history, properties, propertyUpdates), streams.monthlyContribution) : null),
    [proj, history, properties, propertyUpdates, streams],
  );

  // ── Net-worth value ──────────────────────────────────────────────────────────
  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;

  // ── Annual progression (shared with the Objectifs page) ──────────────────────
  const annual = computeAnnualProgress(accounts, projection, snapshots, portfolioSnapshots, allPositions);
  const annualPctText = annual ? fmtPct(annual.pct, { decimals: 0 }) : "—";

  // ── Daily chart series (period-driven) ───────────────────────────────────────
  // useMemo: buildChartPoints runs toLocaleDateString over up to ~3650 points.
  const chartData = useMemo(() => {
    const pts = sliceByDate(buildChartPoints(history), period);
    return period === "Tout" ? downsample(pts) : pts;
  }, [history, period]);

  const chartSeries = useMemo(() => withProjection(chartData, proj?.points ?? null), [chartData, proj]);
  const projectionText = (() => {
    if (!proj || proj.points.length === 0) return undefined;
    const last = proj.points[proj.points.length - 1];
    const [y, m, d] = last.date.split("-").map(Number);
    const when = new Date(y, m - 1, d).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    const sign = proj.monthly < 0 ? "-" : "+";
    const pace = `${sign}${money(Math.abs(proj.monthly), currency)}/mois`;
    const head = `≈ ${money(last.total, currency)} en ${when}`;
    // Le taux s'affiche sur la ligne du rendement implicite, face à lui.
    if (proj.rate === null) return `${head} · rythme ${pace}`;
    const interest = "contributed" in last ? last.total - (last.contributed as number) : 0;
    return `${head} · versements ${pace} · dont ${money(interest, currency)} d'intérêts`;
  })();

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
    (a) => sidebarSection(a) === "investissements",
  );
  const invRows = buildAccountRows(invAccounts, perAccount, snapshots, ownerName);

  const livretAccounts = accounts.filter(
    (a) => sidebarSection(a) === "livrets",
  );
  const livretRows = buildAccountRows(livretAccounts, perAccount, snapshots, ownerName);

  const cryptoAccounts = accounts.filter(
    (a) => sidebarSection(a) === "crypto",
  );
  const cryptoRows = buildAccountRows(cryptoAccounts, perAccount, snapshots, ownerName);

  const sectionInvestTotal = invRows.reduce((s, r) => s + r.currentBalance, 0);
  const sectionLivretTotal = livretRows.reduce((s, r) => s + r.currentBalance, 0);
  const sectionImmobilierTotal = netWorth?.total_equity ?? 0;
  // Crypto accounts are already excluded from invRows/livretRows (sidebarSection,
  // C2) — adding sectionCryptoTotal here does not double-count them.
  const sectionCryptoTotal = cryptoRows.reduce((s, r) => s + r.currentBalance, 0);

  const sectionTotal = sectionInvestTotal + sectionLivretTotal + sectionImmobilierTotal + sectionCryptoTotal;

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
    // Unlike the three sections above (always shown, even at 0€), Crypto is opt-in:
    // the row-list render below is unconditional (no total>0 filter, cf. Immobilier
    // at 0€ in existing fixtures), so we only include Crypto here when it has a
    // balance — that's how an empty Crypto section stays hidden.
    ...(sectionCryptoTotal > 0
      ? [
          {
            key: "crypto",
            label: "Crypto",
            total: sectionCryptoTotal,
            color: "var(--section-crypto)",
            path: "/crypto",
          },
        ]
      : []),
  ];

  return (
    <div className="dashboard-page">
      {/* Titre pour le plan du document : le hero porte déjà « Patrimoine net ». */}
      <h1 className="sr-only">Dashboard</h1>
      {!isCumul && <MonthlyReviewNudge />}
      {/* ── Hero (chart as background layer, one period selector) ── */}
      <Hero
        netWorth={netWorthValue}
        latentExitTax={netWorth?.latent_exit_tax ?? 0}
        currency={currency}
        annualPctText={annualPctText}
        annualTargetText={projection ? money(projection.total_target, currency) : undefined}
        perf={perf}
        perfLabel={periodDeltaLabel(period, chartData)}
        ytdSavings={ytdSavings}
        chart={<NetWorthAreaChart data={chartSeries} currency={currency} background />}
        periodTabs={<PeriodTabs value={period} onChange={setPeriod} clamped={clamped} />}
        projectionTabs={<ProjectionTabs value={projectionAvailable ? horizon : 0} onChange={setHorizon} disabled={!projectionAvailable} />}
        projectionText={projectionText}
        projectionReturn={implied === null ? undefined : { implied, hypothesis: proj?.rate ?? null }}
      />

      {/* ── EnvelopeTypingBanner ── */}
      {!isCumul && <EnvelopeTypingBanner accounts={accounts} onChanged={() => reload()} />}

      {/* ── Projection de l'objectif long terme (édition centralisée sur /objectifs) ── */}
      {ultimateTarget && !isCumul && (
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
                <span className="dashboard-section-total"><Money value={s.total} currency={currency} className="num-sm" /></span>
                <span className="dashboard-section-pct num">
                  {fmtPct((s.total / sectionTotal) * 100, { decimals: 0 })}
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
