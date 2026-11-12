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
import {
  addedEvents,
  alignPropertyUpdates,
  classRows,
  envelopeRows,
  HOME_PERIODS,
  homeWindow,
  longDate,
  periodComplement,
  pointSummary,
  sinceLabel,
} from "../components/home/homeModel";
import { buildInsights } from "../utils/alerts";
import { todayLocalIso } from "../utils/dates";
import {
  apportsSeries,
  decompose,
  frenchDay,
  narrative,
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
    accounts, entries, history, accountHistory, properties, propertyUpdates, netWorth, projection, periodPerf,
    allocation, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, allPositions, profiles,
    currentProfile, ultimateTarget, currency, everLoaded, loading, reload,
  } = app;
  const { isFoyer, members, summaries } = useScope();
  const write = useWriteProfile();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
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
  const heldUpdates = useMemo(() => alignPropertyUpdates(propertyUpdates, firstDate), [propertyUpdates, firstDate]);
  const data = useMemo(
    () => ({ accounts, entries, history, account_history: accountHistory, properties, property_updates: heldUpdates }),
    [accounts, entries, history, accountHistory, properties, heldUpdates],
  );
  const { from, to } = homeWindow(period, today, firstDate);
  const b = useMemo(() => (history.length ? decompose(data, from, to) : null), [data, from, to, history.length]);
  const series = useMemo(() => (history.length >= 2 ? apportsSeries(data, from, to) : []), [data, from, to, history.length]);
  const events = useMemo(
    () => (b ? addedEvents(b, accounts, accountHistory, properties, heldUpdates) : []),
    [b, accounts, accountHistory, properties, heldUpdates],
  );

  const point = useMemo(
    () => pointSummary({ accounts, entries, properties, propertyUpdates }, new Date(`${today}T12:00:00`), today),
    [accounts, entries, properties, propertyUpdates, today],
  );
  // La phrase récit part du « dernier point » (lastPointDate), le même que
  // celui de la carte du point : les deux phrases citent la même date.
  const base = point.lastPoint;
  const story = useMemo(() => {
    if (!base || !history.length || base >= today) return null;
    return narrative(decompose(data, base, today), `Depuis ton point du ${frenchDay(base, base.slice(0, 4) !== today.slice(0, 4))}`);
  }, [data, base, history.length, today]);

  const memberNames = isFoyer ? members.map((m) => m.name) : [profiles.find((p) => p.id === currentProfile)?.name ?? ""].filter(Boolean);
  const insights = useMemo(
    () =>
      buildInsights(
        {
          accounts, entries, positions: allPositions, envelope_summaries: envelopeSummaries, maturities,
          ceiling_status: ceilingStatus, tax_savings: taxSavings, households, projection: projection ?? EMPTY_PROJECTION,
        },
        { today, profiles, limit: isPhone ? 3 : 4 },
      ),
    [accounts, entries, allPositions, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, projection, today, profiles, isPhone],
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
  const perf = periodPerf?.[PERF_KEY[period]] ?? null;
  const hasPlacements = accounts.some((a) => valuationKind(a) === "placements");
  const greeting = memberNames.length ? `Bonjour ${joinNames(memberNames)}` : "Bonjour";

  const addButton = (
    <Button variant="secondary" icon="plus" onClick={() => setAdding(true)} disabled={write.reason === "offline"}>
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
            body="Un livret, un PEA, une assurance-vie… Scrat suit ensuite ce que tu épargnes et ce que ton argent rapporte. Tu peux aussi reprendre un historique depuis un fichier CSV."
            action={
              <div className="home-empty-actions">
                <Button variant="primary" icon="plus" onClick={() => setAdding(true)} disabled={write.reason === "offline"}>
                  Ajouter un compte
                </Button>
                <Button variant="secondary" icon="upload" onClick={() => navigate("/reglages")}>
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
  const ctx = { accounts, properties, propertyUpdates: heldUpdates, profiles };
  const chart =
    series.length >= 2 ? (
      <ApportsChart series={series} events={events} height={isPhone ? 170 : 250} compact={isPhone} currency={currency} />
    ) : (
      <EmptyState
        compact
        icon="trend"
        title="Fais ton premier point pour voir ta courbe"
        body="La courbe se dessine dès ton deuxième relevé."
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
      sinceText={sinceLabel(from, to)}
      perf={perf}
      showPerf={hasPlacements}
      perfPeriodLabel={period === "YTD" ? `en ${today.slice(0, 4)}` : periodComplement(period, from, to)}
      asOf={today}
      netExit={tax > 0 ? { value: total - tax, tax } : null}
      story={story}
      chart={chart}
      phone={isPhone}
      onSplitOpen={isPhone && b ? () => setCascadeOpen(true) : undefined}
    />
  );
  const allocationCard = (cls?: string) =>
    envelopes.length > 0 && (
      <AllocationCard
        envelopes={envelopes}
        classes={classes}
        unclassified={allocation?.unclassified ?? []}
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
        <PointCta summary={point} names={memberNames} today={today} phone />
        <h2 className="ui-section-title">
          À surveiller <SeeAllLink to="/fiscalite">Tout voir</SeeAllLink>
        </h2>
        <WatchCard items={insights} currency={currency} phone />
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
            description="Ce que tu as mis, ce qui a été ajouté, ce que ton argent a rapporté."
          >
            <GrowthBreakdown b={b} period={period} ctx={ctx} accountHistory={accountHistory} currency={currency} embedded />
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
      <div className="ui-grid ui-grid--split ui-grid--eqh">
        {b && <GrowthBreakdown b={b} period={period} ctx={ctx} accountHistory={accountHistory} currency={currency} className="ui-span-7" />}
        <div className={`ui-stack home-side ${b ? "ui-span-5" : "ui-span-12"}`}>
          <PointCta summary={point} names={memberNames} today={today} />
          <WatchCard items={insights} currency={currency} />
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
