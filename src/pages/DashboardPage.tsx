import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { useIsPhone } from "../platform";
import { EnvelopeTypingBanner } from "../components/EnvelopeTypingBanner";
import { AccountForm } from "../components/AccountForm";
import { PrivacyToggle } from "../components/PrivacyToggle";
import { Button, Card, EmptyState, InsightList, RichText, Sheet } from "../components/ui";
import { ApportsChart } from "../components/home/ApportsChart";
import { NetWorthHero } from "../components/home/NetWorthHero";
import { breakdownTitle, GrowthBreakdown } from "../components/home/GrowthBreakdown";
import { PointCta } from "../components/home/PointCta";
import { SeeAllButton, SeeAllLink, WatchCard } from "../components/home/WatchCard";
import { AllocationCard } from "../components/home/AllocationCard";
import { GoalsCard, goalGroups, pinnedGoalRows } from "../components/home/GoalsCard";
import { AddAccountSheet, type AddSection } from "../components/home/AddAccountSheet";
import { TodoSheet } from "../components/home/TodoSheet";
import { MarketCard } from "../components/home/MarketCard";
import { useCandles, useMarketSummary } from "../components/marches/useMarket";
import { homeRows } from "../utils/market";
import { DueCard } from "../components/home/DueCard";
import { Mosaic } from "../components/home/Mosaic";
import { ValuationDetail } from "../components/home/ValuationDetail";
import { buildPatrimoine, type PatrimoineData } from "../components/patrimoine/patrimoineModel";
import { reglagesPath } from "../components/shell/routes";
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
import { useProjectsView } from "../components/objectifs/useProjectsView";
import { usePlansOf } from "../components/objectifs/useProjectPlans";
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
import type { Projection } from "../types";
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
 * L'accueil (maquette 0.5) : le patrimoine net et d'où vient sa variation, la
 * courbe en couches en tête, la mosaïque de tous les comptes, puis ce qui est
 * à confirmer, le point du mois et le détail de la valorisation ; ensuite ce
 * qu'il faut surveiller, les objectifs et la répartition. Fonctionne en
 * périmètre foyer comme profil ; les écritures passent par useWriteProfile().
 */
export function DashboardPage() {
  const app = useAppData();
  const {
    accounts, entries, history, accountHistory, properties, propertyUpdates, loans, netWorth, projection, periodPerf,
    allocation, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, allPositions, profiles,
    currentProfile, currency, everLoaded, loading, booting, reload, plans = [], dueOccurrences = [],
  } = app;
  const { isFoyer, members, household, scope } = useScope();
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
  const [watchAll, setWatchAll] = useState(false);
  const [params, setParams] = useSearchParams();
  // Lecture au doigt de la courbe : l'indice pointé, partagé avec le héros.
  const [scrub, setScrub] = useState<number | null>(null);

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
  // Ma répartition ne dépend de l'autre que si j'ai des parts sur ses projets
  // (ou un projet commun, ou mon épingle chez lui) : une seule lecture de
  // l'autre sert les alertes et le projet épinglé.
  const projects = useProjectsView({ onlyReferenced: true });
  const projectsView = projects.view;
  const { plans: projectPlans } = usePlansOf(projects);
  // Marchés : la carte (4 titres au plus) et les seuils atteints pour « À surveiller ».
  const marketSummary = useMarketSummary();
  const marketTop = homeRows(marketSummary.rows);
  const marketCandles = useCandles(marketTop.map((r) => r.ticker));
  const marketRows = marketTop.map((r) => ({ ...r, candles: marketCandles[r.ticker]?.candles ?? [] }));
  const allInsights = useMemo(
    () =>
      buildInsights(
        {
          accounts, entries, positions: allPositions, envelope_summaries: envelopeSummaries, maturities,
          ceiling_status: ceilingStatus, tax_savings: taxSavings, households, projection: projection ?? EMPTY_PROJECTION, plans,
          portfolios: app.portfolios, operations: app.operations,
        },
        { today, profiles, profileId: currentProfile, projects: projectsView, plans: projectPlans, market: marketSummary.market },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, entries, allPositions, envelopeSummaries, maturities, ceilingStatus, taxSavings, households, projection, plans, today, profiles, currentProfile, app.portfolios, app.operations, projectsView, projectPlans, marketSummary.market],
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
  // La mosaïque : les comptes et biens rangés comme sur la page Patrimoine.
  const patrimoine = useMemo(() => {
    const pd: PatrimoineData = {
      accounts, entries, account_history: accountHistory, account_returns: app.accountReturns ?? {},
      projection: projection ?? EMPTY_PROJECTION, envelope_summaries: envelopeSummaries ?? [], maturities: maturities ?? [],
      portfolios: app.portfolios ?? {}, properties, property_updates: propertyUpdates, loans,
      net_worth: netWorth ?? { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
      history, positions: allPositions ?? [], households: households ?? [], tax_savings: taxSavings,
    };
    const ownerOf = (id: string) => (isFoyer ? splitScopedId(id)?.profileId ?? "" : scope.kind === "profile" ? scope.id : currentProfile);
    return buildPatrimoine(pd, { ownerOf, qui: "tous", from, to: today });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, entries, accountHistory, app.accountReturns, projection, envelopeSummaries, maturities, app.portfolios, properties,
    propertyUpdates, loans, netWorth, history, allPositions, households, taxSavings, isFoyer, from, today]);
  const initialOf = isFoyer
    ? (id: string) => (profiles.find((pr) => pr.id === id)?.name.trim().charAt(0).toUpperCase() ?? "")
    : null;

  // Le projet épinglé de chacun (soi en profil, chaque membre en foyer).
  const goalPersons = isFoyer ? members.map((m) => ({ id: m.id, name: m.name })) : [{ id: projects.selfId, name: memberNames[0] ?? "" }];
  const goalRows = pinnedGoalRows(goalPersons, projects, projectPlans);
  const hasGoals = goalGroups(goalRows).length > 0;

  const total = netWorth?.total ?? projection?.total_current ?? 0;
  const tax = netWorth?.latent_exit_tax ?? 0;
  // Versé inconnu sur un compte : l'impôt latent se dit « — », jamais 0 €.
  const exitUnknown = anyVersedUnknown(accounts, entries, projection?.per_account ?? []);
  const perf = periodPerf?.[PERF_KEY[period]] ?? null;
  const hasPlacements = accounts.some((a) => valuationKind(a) === "placements");
  // Rien encore lu du serveur : ni « vide » ni « nouvel utilisateur ».
  const starting = !everLoaded && (loading || booting);
  const greeting = memberNames.length ? `Bonjour ${joinNames(memberNames)}` : "Bonjour";

  const addButton = (
    <Button variant="secondary" icon="plus" onClick={() => setAdding(true)} disabled={write.blocked || starting}>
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
  // Plus de titre de bienvenue (maquette 0.5) : la date passe en petit, les
  // actions restent à droite.
  const header = !isPhone && (
    <header className="home-head">
      <h1 className="sr-only">{greeting}</h1>
      <span className="label-micro home-date">{longDate(new Date(`${today}T12:00:00`))}</span>
      <div className="home-head-actions">
        <PrivacyToggle />
        {addButton}
      </div>
    </header>
  );

  // ── Démarrage : la silhouette de la page qui arrive (en-tête, héros, mosaïque) ──
  if (starting) {
    return (
      <div className={isPhone ? "home home--phone" : "home"} aria-busy="true">
        {header || <h1 className="sr-only">Accueil</h1>}
        {isPhone ? (
          <>
            {/* Téléphone : le chiffre à même le fond, puis la carte du rendement et sa courbe. */}
            <div className="home-sk-hero" aria-hidden="true">
              <span className="home-sk home-sk--label" />
              <span className="home-sk home-sk--num" />
              <span className="home-sk home-sk--pill" />
              <span className="home-sk home-sk--bar" />
              <span className="home-sk home-sk--legend" />
              <span className="home-sk home-sk--sub" />
            </div>
            <Card className="home-skeleton">
              <span className="home-sk home-sk--label" />
              <span className="home-sk home-sk--chart" />
            </Card>
          </>
        ) : (
          <Card variant="hero" className="home-skeleton">
            <div className="home-sk-top">
              <div className="home-sk-col">
                <span className="home-sk home-sk--label" />
                <span className="home-sk home-sk--num" />
                <span className="home-sk home-sk--sub" />
              </div>
              <div className="home-sk-col">
                <span className="home-sk home-sk--pill" />
                <span className="home-sk home-sk--bar" />
                <span className="home-sk home-sk--legend" />
              </div>
            </div>
            <span className="home-sk home-sk--chart" />
          </Card>
        )}
        <div className="home-sk-mosaic" aria-hidden="true">
          <span className="home-sk home-sk--heads" />
          <div className="home-sk-tiles">
            <span className="home-sk" />
            <span className="home-sk" />
            <span className="home-sk" />
          </div>
        </div>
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

  const pointed = scrub !== null && series[scrub] ? series[scrub] : null;
  // Au point pointé, la barre se recompose avec les couches de ce jour-là.
  const parts = pointed
    ? splitParts({
        epargne: pointed.epargne,
        capitalRembourse: pointed.pret,
        ajoutes: pointed.ajoutes,
        valorisation: pointed.value - pointed.apports,
        residu: 0,
        delta: pointed.value - series[0].value,
      })
    : b
      ? splitParts(b)
      : null;
  const ctx = { accounts, properties, propertyUpdates, loans, profiles, historyStart: firstDate };
  const chart =
    series.length >= 2 ? (
      <ApportsChart
        key={period}
        series={series}
        events={events}
        height={isPhone ? 200 : 300}
        compact={isPhone}
        currency={currency}
        onActiveChange={setScrub}
        tip={false}
      />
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
      total={pointed ? pointed.value : total}
      currency={currency}
      isFoyer={isFoyer}
      pointedAt={pointed?.date ?? null}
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
      onSplitOpen={b ? () => setCascadeOpen(true) : undefined}
    />
  );
  // Lien de partage : rien à confirmer. Vue foyer : chaque échéance part vers son titulaire.
  const interest = interestDues({ accounts, entries, operations: app.operations ?? [] }, today);
  const hasDue = !reader && (dueOccurrences.length > 0 || interest.length > 0);
  // Point fait (ou lien de partage) : pas de carte.
  const pointTodo = !reader && point.total > 0;
  // Rien à confirmer ni point à faire : pas de colonne à gauche, la valorisation prend la largeur.
  const leftColumn = hasDue || pointTodo;
  const dueCard = !reader && (
    <DueCard
      due={dueOccurrences}
      interest={interest}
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

  const mosaic = (
    <Mosaic groups={patrimoine.groups} total={patrimoine.total} currency={currency} initialOf={initialOf} phone={isPhone} />
  );
  // « Tout voir » : toutes les alertes, déjà vues comprises, sans quitter l'Accueil.
  const watchSheet = watchAll && (
    <Sheet open onClose={() => setWatchAll(false)} title="À surveiller">
      <InsightList
        items={allInsights}
        currency={currency}
        empty="Rien à signaler."
        onOpen={(i) => {
          seenInsights.markSeen(i);
          // « N infos à compléter » ouvre sa propre feuille : celle-ci se ferme.
          if (i.id === "todo") setWatchAll(false);
        }}
      />
    </Sheet>
  );
  // « N infos à compléter » (lien /?a-completer) : la liste des champs à remplir.
  const todoItems = params.has("a-completer") ? allInsights.find((i) => i.id === "todo")?.items : undefined;
  const todoSheet = todoItems && (
    <TodoSheet
      items={todoItems}
      currency={currency}
      onClose={() =>
        setParams(
          (p) => {
            p.delete("a-completer");
            return p;
          },
          { replace: true },
        )
      }
    />
  );
  const cascadeSheet = b && (
    <Sheet
      open={cascadeOpen}
      onClose={() => setCascadeOpen(false)}
      title={<RichText parts={breakdownTitle(b, period)} currency={currency} />}
    >
      <GrowthBreakdown b={b} period={period} ctx={ctx} currency={currency} effort={effort} embedded />
    </Sheet>
  );

  if (isPhone) {
    return (
      <div className="home home--phone">
        <h1 className="sr-only">Accueil</h1>
        {!isFoyer && <EnvelopeTypingBanner accounts={accounts} onChanged={() => void reload()} />}
        {hero}
        {mosaic}
        {dueCard}
        <PointCta summary={point} names={memberNames} today={today} />
        <MarketCard rows={marketRows} />
        <h2 className="ui-section-title">
          À surveiller <SeeAllButton onClick={() => setWatchAll(true)}>Tout voir</SeeAllButton>
        </h2>
        <WatchCard items={insights} currency={currency} phone onOpen={seenInsights.markSeen} />
        {envelopes.length > 0 && <h2 className="ui-section-title">Répartition</h2>}
        {allocationCard()}
        {hasGoals && (
          <h2 className="ui-section-title">
            Projets <SeeAllLink to="/objectifs">Tout voir</SeeAllLink>
          </h2>
        )}
        <GoalsCard rows={goalRows} currency={currency} isFoyer={isFoyer} today={today} phone />
        {cascadeSheet}
        {watchSheet}
        {todoSheet}
        {overlays}
      </div>
    );
  }

  return (
    <div className="home">
      {header}
      {!isFoyer && <EnvelopeTypingBanner accounts={accounts} onChanged={() => void reload()} />}
      {hero}
      {mosaic}
      <div className="ui-grid ui-grid--split">
        {leftColumn && (
          <div className={`ui-stack ${b ? "ui-span-7" : "ui-span-12"}`}>
            {dueCard}
            <PointCta summary={point} names={memberNames} today={today} />
          </div>
        )}
        {b && (
          <ValuationDetail
            b={b}
            currency={currency}
            perf={perf}
            showPerf={hasPlacements}
            perfPeriodLabel={period === "YTD" ? `en ${today.slice(0, 4)}` : periodComplement(period, from, to)}
            asOf={today}
            onOpenCascade={() => setCascadeOpen(true)}
            className={leftColumn ? "ui-span-5" : "ui-span-12"}
          />
        )}
      </div>
      <MarketCard rows={marketRows} />
      <div className="ui-grid ui-grid--split ui-grid--eqh">
        <WatchCard
          items={insights}
          currency={currency}
          onOpen={seenInsights.markSeen}
          onSeeAll={() => setWatchAll(true)}
          className={hasGoals ? "ui-span-7" : "ui-span-12"}
        />
        <GoalsCard rows={goalRows} currency={currency} isFoyer={isFoyer} today={today} className="ui-span-5" />
      </div>
      {allocationCard()}
      {cascadeSheet}
      {watchSheet}
      {todoSheet}
      {overlays}
    </div>
  );
}
