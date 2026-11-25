import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { joinNames, useScope, useWriteProfile } from "../ScopeContext";
import { useIsPhone } from "../platform";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { AccountForm } from "../components/AccountForm";
import { PrivacyToggle } from "../components/PrivacyToggle";
import { Button, Card, EmptyState, PageHeader, RichText, Sheet } from "../components/ui";
import { ApportsChart } from "../components/home/ApportsChart";
import { NetWorthHero } from "../components/home/NetWorthHero";
import { breakdownTitle, GrowthBreakdown } from "../components/home/GrowthBreakdown";
import { PointCta } from "../components/home/PointCta";
import { SeeAllLink, WatchCard } from "../components/home/WatchCard";
import { AllocationCard } from "../components/home/AllocationCard";
import { GoalsCard, useMemberTargets, type GoalRow } from "../components/home/GoalsCard";
import { AddAccountSheet, type AddSection } from "../components/home/AddAccountSheet";
import { DueCard } from "../components/home/DueCard";
import { fiscalitePath, reglagesPath } from "../components/shell/routes";
import { useIsReader } from "../utils/access";
import {
  addedEvents,
  classRows,
  envelopeRows,
  HOME_PERIODS,
  heroPeriodLabel,
  homeWindow,
  longDate,
  periodComplement,
  pointSummary,
} from "../components/home/homeModel";
import { buildInsights, unseenInsights } from "../utils/alerts";
import { anyVersedUnknown } from "../utils/exitTax";
import { useForgetEndedInsights, useSeenInsights } from "../utils/seenInsights";
import { todayLocalIso } from "../utils/dates";
import { interestDues } from "../utils/interestDues";
import { savingsEffort } from "../utils/effort";
import {
  apportsSeries,
  decompose,
  PERF_KEY,
  splitParts,
  valuationKind,
  type GrowthPeriod,
} from "../utils/growth";
import type { Projection, UltimateTarget } from "../types";
import "./DashboardPage.css";

const PERIOD_KEY = "scrat.home.period";
const EMPTY_PROJECTION: Projection = { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null };

function readPeriod(): GrowthPeriod {
  try {
    const v = localStorage.getItem(PERIOD_KEY) as GrowthPeriod | null;
    return v && HOME_PERIODS.includes(v) ? v : "YTD";
  } catch {
    return "YTD";
  }
}

/**
 * L'accueil (spec premium §4) : le patrimoine net et d'où vient sa variation,
 * la courbe valeur / apports, le point du mois, ce qu'il faut surveiller, la
 * répartition et les objectifs. Fonctionne en périmètre foyer comme profil ;
 * les écritures passent par useWriteProfile().
 */
export function DashboardPage() {
  const app = useAppData();
  const {
    accounts, entries, history, accountHistory, properties, propertyUpdates, loans, netWorth, projection, periodPerf,
    allocation, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, allPositions, profiles,
    currentProfile, ultimateTarget, currency, everLoaded, loading, reload, plans = [], dueOccurrences = [],
  } = app;
  const { isFoyer, members, summaries, household } = useScope();
  const write = useWriteProfile();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const reader = useIsReader();
  const today = todayLocalIso();

  const [period, setPeriodState] = useState<GrowthPeriod>(readPeriod);
  const setPeriod = (p: GrowthPeriod) => {
    setPeriodState(p);
    try {
      localStorage.setItem(PERIOD_KEY, p);
    } catch {
      /* stockage indisponible */
    }
  };
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<AddSection | null>(null);
  const [cascadeOpen, setCascadeOpen] = useState(false);

  const firstDate = history[0]?.date;
  const data = useMemo(
    () => ({ accounts, entries, history, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [accounts, entries, history, accountHistory, properties, propertyUpdates, loans],
  );
  const { from, to } = homeWindow(period, today, firstDate);
  const b = useMemo(() => (history.length ? decompose(data, from, to) : null), [data, from, to, history.length]);
  const series = useMemo(() => (history.length >= 2 ? apportsSeries(data, from, to) : []), [data, from, to, history.length]);
  // Vue foyer : l'effort de chacun (versé + prêt remboursé), rapporté aux revenus
  // déclarés sur une année (2026, 12 mois) seulement : ce sont des revenus annuels.
  const effort = useMemo(() => {
    if (!b || !isFoyer || members.length < 2) return null;
    const incomeOf = (id: string) => household?.declarants.find((d) => d.profile_id === id)?.taxable_income ?? null;
    return { rows: savingsEffort(b, members, incomeOf), showPct: period === "YTD" || period === "1A" };
  }, [b, isFoyer, members, household, period]);
  const events = useMemo(
    () => (b ? addedEvents(b, accounts, accountHistory, properties, propertyUpdates, loans, firstDate) : []),
    [b, accounts, accountHistory, properties, propertyUpdates, loans, firstDate],
  );

  const point = useMemo(
    () => pointSummary({ accounts, entries, properties, propertyUpdates }, new Date(`${today}T12:00:00`)),
    [accounts, entries, properties, propertyUpdates, today],
  );
  const memberNames = isFoyer ? members.map((m) => m.name) : [profiles.find((p) => p.id === currentProfile)?.name ?? ""].filter(Boolean);
  // Toutes les alertes (pour oublier les « vu » d'une situation finie), puis
  // l'accueil sans celles que la personne de l'appareil a déjà ouvertes.
  const allInsights = useMemo(
    () =>
      buildInsights(
        {
          accounts, entries, positions: allPositions, envelope_summaries: envelopeSummaries, maturities,
          ceiling_status: ceilingStatus, tax_savings: taxSavings, households, projection: projection ?? EMPTY_PROJECTION, plans,
          portfolios: app.portfolios, operations: app.operations,
        },
        { today, profiles, profileId: currentProfile },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, entries, allPositions, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, projection, plans, today, profiles, currentProfile, app.portfolios, app.operations],
  );
  const seenInsights = useSeenInsights();
  useForgetEndedInsights(allInsights, seenInsights);
  const insights = useMemo(
    () => unseenInsights(allInsights, seenInsights.seen).slice(0, isPhone ? 3 : 4),
    [allInsights, seenInsights.seen, isPhone],
  );
  const envelopes = useMemo(
    () => envelopeRows(accounts, projection?.per_account ?? [], netWorth?.total_equity ?? 0),
    [accounts, projection, netWorth],
  );
  const classes = useMemo(() => classRows(allocation), [allocation]);

  // Objectifs : le profil courant est connu des données fusionnées ; en foyer
  // les autres déclarants sont lus à part.
  const goalIds = isFoyer ? members.map((m) => m.id) : [currentProfile];
  const known: Record<string, UltimateTarget | null> = { [currentProfile]: ultimateTarget };
  const targets = useMemberTargets(isFoyer ? goalIds : [], known, netWorth?.total);
  const goalRows: GoalRow[] = isFoyer
    ? members.map((m) => ({ id: m.id, name: m.name, current: summaries[m.id]?.net ?? 0, target: targets[m.id] }))
    : [{ id: currentProfile, name: memberNames[0] ?? "", current: netWorth?.total ?? 0, target: ultimateTarget }];

  const total = netWorth?.total ?? projection?.total_current ?? 0;
  const tax = netWorth?.latent_exit_tax ?? 0;
  // Versé inconnu sur un compte : l'impôt latent se dit « — », jamais 0 €.
  const exitUnknown = anyVersedUnknown(accounts, entries, projection?.per_account ?? []);
  const perf = periodPerf?.[PERF_KEY[period]] ?? null;
  const hasPlacements = accounts.some((a) => valuationKind(a) === "placements");
  const greeting = memberNames.length ? `Bonjour ${joinNames(memberNames)}` : "Bonjour";

  const addButton = (
    <Button variant="secondary" icon="plus" onClick={() => setAdding(true)} disabled={write.blocked}>
      Ajouter un compte
    </Button>
  );
  const overlays = (
    <>
      <AddAccountSheet open={adding} onClose={() => setAdding(false)} onPick={setForm} />
      {form && (
        <AccountForm
          section={form}
          onClose={() => {
            setForm(null);
            void reload();
          }}
        />
      )}
    </>
  );
  const header = !isPhone && (
    <PageHeader
      eyebrow={longDate(new Date(`${today}T12:00:00`))}
      title={greeting}
      actions={
        <>
          <PrivacyToggle />
          {addButton}
        </>
      }
    />
  );

  // ── Premier chargement ──
  if (!everLoaded && loading) {
    return (
      <div className="home" aria-busy="true">
        <h1 className="sr-only">Accueil</h1>
        <Card variant="hero" className="home-skeleton">
          <span className="home-sk home-sk--label" />
          <span className="home-sk home-sk--num" />
          <span className="home-sk home-sk--bar" />
          <span className="home-sk home-sk--chart" />
        </Card>
      </div>
    );
  }

  // ── Nouvel utilisateur : aucun compte, aucun bien ──
  if (accounts.length === 0 && properties.length === 0) {
    return (
      <div className={isPhone ? "home home--phone" : "home"}>
        {header || <h1 className="sr-only">Accueil</h1>}
        <Card className="home-empty">
          <EmptyState
            icon="spark"
            title="Commence par ajouter un compte"
            action={
              <div className="home-empty-actions">
                <Button variant="primary" icon="plus" onClick={() => setAdding(true)} disabled={write.blocked}>
                  Ajouter un compte
                </Button>
                <Button variant="secondary" icon="upload" onClick={() => navigate(reglagesPath("donnees"))}>
                  Importer un CSV
                </Button>
              </div>
            }
          />
        </Card>
        {overlays}
      </div>
    );
  }

  const parts = b ? splitParts(b) : null;
  const ctx = { accounts, properties, propertyUpdates, loans, profiles, historyStart: firstDate };
  const chart =
    series.length >= 2 ? (
      <ApportsChart series={series} events={events} height={isPhone ? 170 : 250} compact={isPhone} currency={currency} />
    ) : (
      <EmptyState
        compact
        icon="trend"
        title="Fais ton premier point pour voir ta courbe"
        action={
          <Button variant="secondary" onClick={() => navigate("/point")}>
            Faire le point
          </Button>
        }
      />
    );
  const hero = (
    <NetWorthHero
      total={total}
      currency={currency}
      isFoyer={isFoyer}
      period={period}
      onPeriodChange={setPeriod}
      parts={parts}
      sinceText={heroPeriodLabel(period, today, firstDate)}
      perf={perf}
      showPerf={hasPlacements}
      perfPeriodLabel={period === "YTD" ? `en ${today.slice(0, 4)}` : periodComplement(period, from, to)}
      asOf={today}
      netExit={exitUnknown ? "unknown" : tax > 0 ? { value: total - tax, tax } : null}
      chart={chart}
      phone={isPhone}
      onSplitOpen={isPhone && b ? () => setCascadeOpen(true) : undefined}
    />
  );
  // Lien de partage : rien à confirmer. Vue foyer : chaque échéance part vers son titulaire.
  const dueCard = !reader && (
    <DueCard
      due={dueOccurrences}
      interest={interestDues({ accounts, entries, operations: app.operations ?? [] }, today)}
      accounts={accounts}
      positions={allPositions}
      plans={plans}
      currency={currency}
      isFoyer={isFoyer}
      disabled={write.blocked}
      onDone={async () => { await reload(); }}
      phone={isPhone}
    />
  );
  const allocationCard = (cls?: string) =>
    envelopes.length > 0 && (
      <AllocationCard
        envelopes={envelopes}
        classes={classes}
        unclassified={allocation?.unclassified ?? []}
        rebalance={allocation?.rebalance}
        slices={allocation?.slices}
        isFoyer={isFoyer}
        currency={currency}
        onChanged={() => void reload()}
        phone={isPhone}
        className={cls}
      />
    );

  if (isPhone) {
    return (
      <div className="home home--phone">
        <h1 className="sr-only">Accueil</h1>
        {!isFoyer && <EnvelopeTypingBanner accounts={accounts} onChanged={() => void reload()} />}
        {hero}
        {dueCard}
        <PointCta summary={point} names={memberNames} today={today} />
        <h2 className="ui-section-title">
          À surveiller <SeeAllLink to={fiscalitePath("surveiller")}>Tout voir</SeeAllLink>
        </h2>
        <WatchCard items={insights} currency={currency} phone onOpen={seenInsights.markSeen} />
        {envelopes.length > 0 && <h2 className="ui-section-title">Répartition</h2>}
        {allocationCard()}
        <h2 className="ui-section-title">
          Objectifs long terme <SeeAllLink to="/objectifs">Projeter</SeeAllLink>
        </h2>
        <GoalsCard rows={goalRows} currency={currency} isFoyer={isFoyer} phone />
        {b && (
          <Sheet
            open={cascadeOpen}
            onClose={() => setCascadeOpen(false)}
            title={<RichText parts={breakdownTitle(b, period)} currency={currency} />}
          >
            <GrowthBreakdown b={b} period={period} ctx={ctx} currency={currency} effort={effort} embedded />
          </Sheet>
        )}
        {overlays}
      </div>
    );
  }

  return (
    <div className="home">
      {header}
      {!isFoyer && <EnvelopeTypingBanner accounts={accounts} onChanged={() => void reload()} />}
      {hero}
      {dueCard}
      <div className="ui-grid ui-grid--split ui-grid--eqh">
        {b && <GrowthBreakdown b={b} period={period} ctx={ctx} currency={currency} effort={effort} className="ui-span-7" />}
        <div className={`ui-stack home-side ${b ? "ui-span-5" : "ui-span-12"}`}>
          <PointCta summary={point} names={memberNames} today={today} />
          <WatchCard items={insights} currency={currency} onOpen={seenInsights.markSeen} />
        </div>
      </div>
      <div className="ui-grid ui-grid--split ui-grid--eqh">
        {allocationCard(envelopes.length > 0 ? "ui-span-7" : undefined)}
        <GoalsCard rows={goalRows} currency={currency} isFoyer={isFoyer} className={envelopes.length > 0 ? "ui-span-5" : "ui-span-12"} />
      </div>
      {overlays}
    </div>
  );
}
