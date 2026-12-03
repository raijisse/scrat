import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "./invoke-adapter";
import { isIOS, isTauri } from "./platform";
import { useOffline } from "./utils/offline";
import { loadAccess } from "./utils/access";
import { mergeProfiles, normalizeLabel, type ProfilePart } from "./utils/mergeProfiles";
import { computeOfflineNoData } from "./utils/offlineNoData";
import { recordMilestone } from "./utils/milestones";
import type { ZoneWeight } from "./utils/tickerGeo";
import { shouldReloadOnForeground } from "./utils/foregroundReload";
import { uniqueProfileId, nextProfileColor, resolveCurrentProfile } from "./utils/profileId";
import { readStoredScope, writeStoredScope, setAppliedScope, type Scope } from "./utils/scopeStore";
import {
  ScopeContext, foyerHouseholds, resolveScope, scopeMemberIds,
  type ProfileSummary, type ScopeValue,
} from "./ScopeContext";
import type {
  Account, Allocation, Entry, EnvelopeSummary, Projection, MonthlySnapshot, Property, PropertyUpdate,
  NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position, Household, TaxSaving, CeilingStatus, MaturityStatus,
  DailyPoint, PeriodPerf, DividendReceived, PerfStat, BenchmarkLevels, OperationRecord, DashboardLoan, RecurringPlan, DueOccurrence, Project, ProjectPart, Subscription,
} from "./types";

interface AppData {
  profiles: Profile[];
  /** true once the profile list has been fetched at least once (a fresh
   *  install then has `profiles.length === 0` → onboarding). */
  profilesLoaded: boolean;
  /** Profil qui reçoit les écritures (mémorisé par le serveur / l'appareil).
   *  En périmètre profil, c'est le profil affiché ; en foyer, le dernier choisi. */
  currentProfile: string;
  /** Profile whose data is currently applied (null before the first load). */
  loadedProfile: string | null;
  /** Vrai après le 1er chargement réussi : avant, une liste vide ne prouve
   *  rien (un lien profond ne doit pas rediriger sur des données absentes). */
  everLoaded: boolean;
  /** Vrai jusqu'à la fin du 1er passage (profil, accès, profils, données) :
   *  avant, « rien de chargé, rien en cours » ne veut pas dire « vide ». */
  booting: boolean;
  accounts: Account[];
  entries: Entry[];
  projection: Projection | null;
  snapshots: MonthlySnapshot[];
  properties: Property[];
  netWorth: NetWorth | null;
  ultimateTarget: UltimateTarget | null;
  projectionInterestEnabled: boolean;
  projectionInterestRate: number;
  portfolios: Record<string, Portfolio>;
  portfolioSnapshots: Record<string, number>;
  allPositions: Position[];
  propertyUpdates: PropertyUpdate[];
  envelopeSummaries: EnvelopeSummary[];
  allocation: Allocation | null;
  households: Household[];
  taxSavings: TaxSaving[];
  ceilingStatus: CeilingStatus[];
  maturities: MaturityStatus[];
  history: DailyPoint[];
  accountHistory: Record<string, DailyPoint[]>;
  accountReturns: Record<string, PerfStat>;
  periodPerf: PeriodPerf | null;
  /** Niveaux des indices de comparaison (fenêtres d'un compte recalculées au front). */
  benchmarkLevels: BenchmarkLevels;
  dividendsReceived: DividendReceived[];
  /** Journal des opérations (ids préfixés en foyer) ; vide avant le format 2. */
  operations: OperationRecord[];
  /** Prêts des biens et leur échéancier (ids préfixés en foyer) ; vide avant le format 3. */
  loans: DashboardLoan[];
  /** Versements programmés (ids préfixés en foyer) ; vide avant le format 4. */
  plans: RecurringPlan[];
  /** Abonnements de consommation (ids préfixés en foyer) ; vide avant le format 8. */
  subscriptions: Subscription[];
  /** Projets (ids préfixés en foyer) ; vide avant le format 9. */
  projects: Project[];
  /** Réserve de précaution (somme des profils en foyer). */
  projectReserve: number;
  /** Argent mis de côté (comptes préfixés en foyer) ; vide avant le format 10. */
  projectParts: ProjectPart[];
  /** Données BRUTES de chaque profil chargé (le profil seul, ou chaque membre
   *  du foyer) : les projets se calculent par personne. */
  scopeParts: ProfilePart[];
  /** Échéances à confirmer, par date, avec leur proposition. */
  dueOccurrences: DueOccurrence[];
  /** Zones géographiques saisies, par ticker (clés « profil:ticker » en foyer) ; vide avant le format 5. */
  tickerZones: Record<string, ZoneWeight[]>;
  currency: string;
  loading: boolean;
  /** iOS : Mac injoignable ET aucun instantané en cache → écran de secours. */
  offlineNoData: boolean;
  showNewYear: boolean;
  setShowNewYear: (v: boolean) => void;
  lastChangedAccountId: string | null;
  clearLastChanged: () => void;
  /** Bascule sur un profil seul (= périmètre profil). */
  switchProfile: (profileId: string) => Promise<void>;
  addProfile: (name: string) => Promise<void>;
  /** Like addProfile, but returns the created profile; `switchTo: false`
   *  creates it without opening it (e.g. the partner's profile at onboarding). */
  createProfile: (name: string, opts?: { switchTo?: boolean }) => Promise<Profile>;
  /** Re-reads the profile list (after a rename/delete) and falls back to the
   *  first profile if the current one no longer exists. */
  refreshProfiles: () => Promise<void>;
  reload: (accountIdForMilestone?: string) => Promise<{ accounts: Account[]; projection: Projection | null }>;
  deleteEntry: (entryId: string) => Promise<void>;
  /** @deprecated alias de « périmètre foyer appliqué » (données fusionnées,
   *  ids préfixés) ; le nouveau code lit useScope().isFoyer. */
  isCumul: boolean;
  /** Membres du foyer exclus de la fusion faute de données (fetch en échec). */
  foyerMissing: string[];
  /** Message du dernier refus de fusion (devise différente), sinon null. */
  foyerError: string | null;
}

const AppDataCtx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const ctx = useContext(AppDataCtx);
  if (!ctx) throw new Error("useAppData must be used inside <AppDataProvider>");
  return ctx;
}

type Fetch = (profileId: string) => Promise<DashboardData>;

export interface ScopeLoad {
  scope: Scope;
  data: DashboardData;
  /** Données BRUTES (non préfixées) lues, une par profil. */
  parts: ProfilePart[];
  missing: string[];
  rejected: { profileId: string; currency: string }[];
}

/**
 * Charge les données d'un périmètre. Sans la liste des foyers (1er
 * chargement), on lit d'abord un profil — elle arrive avec ses données —
 * puis on complète le foyer : un seul aller-retour de plus, sans afficher
 * entre-temps une vue profil qui basculerait aussitôt.
 * Foyer : membres lus en parallèle ; un membre en échec est exclu et signalé,
 * un membre dans une autre devise est refusé ; tous en échec = échec.
 */
export async function loadScope(o: {
  requested: Scope | null;
  current: string;
  profiles: Profile[];
  households: Household[] | null;
  fetch: Fetch;
}): Promise<ScopeLoad> {
  let households = o.households;
  let scope = resolveScope(o.requested, households, o.profiles, o.current);
  const fetched = new Map<string, DashboardData>();
  if (!(scope.kind === "foyer" && households)) {
    const first = scope.kind === "profile" ? scope.id : o.current;
    fetched.set(first, await o.fetch(first));
    households = fetched.get(first)!.households ?? [];
    scope = resolveScope(o.requested, households, o.profiles, o.current);
    if (scope.kind === "profile") {
      if (!fetched.has(scope.id)) fetched.set(scope.id, await o.fetch(scope.id));
      const data = fetched.get(scope.id)!;
      return { scope, data, parts: [{ profileId: scope.id, data }], missing: [], rejected: [] };
    }
  }
  // Le profil courant d'abord : mergeProfiles prend parts[0] pour référence.
  const ids = scopeMemberIds(scope, households, o.profiles);
  const members = ids.includes(o.current) ? [o.current, ...ids.filter((id) => id !== o.current)] : ids;
  const settled = await Promise.allSettled(
    members.map((id) => (fetched.has(id) ? Promise.resolve(fetched.get(id)!) : o.fetch(id))),
  );
  let parts: ProfilePart[] = [];
  const missing: string[] = [];
  let firstError: unknown = null;
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") parts.push({ profileId: members[i], data: r.value });
    else { missing.push(members[i]); firstError ??= r.reason; }
  });
  if (parts.length === 0) throw firstError ?? new Error("foyer sans membre");
  const raw = parts;
  const rejected: ScopeLoad["rejected"] = [];
  for (;;) {
    const merged = mergeProfiles(parts);
    if (merged.ok) return { scope, data: merged.data, parts: raw, missing, rejected };
    rejected.push({ profileId: merged.profileId, currency: merged.currency });
    parts = parts.filter((p) => p.profileId !== merged.profileId);
  }
}

function rejectionMessage(rejected: ScopeLoad["rejected"], profiles: Profile[]): string {
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  return `Foyer incomplet : ${rejected.map((r) => `${name(r.profileId)} est en ${r.currency}`).join(", ")}`;
}

function summarize(data: DashboardData): ProfileSummary {
  return {
    net: data.net_worth?.total ?? 0,
    accounts: data.accounts?.length ?? 0,
    propertyKeys: (data.properties ?? []).map((p) => normalizeLabel(p.label)),
  };
}

interface ProviderProps {
  children: ReactNode;
  onMilestone?: (msg: string) => void;
  onCoinCelebrate?: () => void;
}

export function AppDataProvider({ children, onMilestone, onCoinCelebrate }: ProviderProps) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [currentProfile, setCurrentProfile] = useState<string>("");
  const [loadedProfile, setLoadedProfile] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [netWorth, setNetWorth] = useState<NetWorth | null>(null);
  const [ultimateTarget, setUltimateTarget] = useState<UltimateTarget | null>(null);
  const [projectionInterestEnabled, setProjectionInterestEnabled] = useState(false);
  const [projectionInterestRate, setProjectionInterestRate] = useState(0.03);
  const [portfolios, setPortfolios] = useState<Record<string, Portfolio>>({});
  const [portfolioSnapshots, setPortfolioSnapshots] = useState<Record<string, number>>({});
  const [allPositions, setAllPositions] = useState<Position[]>([]);
  const [propertyUpdates, setPropertyUpdates] = useState<PropertyUpdate[]>([]);
  const [envelopeSummaries, setEnvelopeSummaries] = useState<EnvelopeSummary[]>([]);
  const [allocation, setAllocation] = useState<Allocation | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [taxSavings, setTaxSavings] = useState<TaxSaving[]>([]);
  const [ceilingStatus, setCeilingStatus] = useState<CeilingStatus[]>([]);
  const [maturities, setMaturities] = useState<MaturityStatus[]>([]);
  const [history, setHistory] = useState<DailyPoint[]>([]);
  const [accountHistory, setAccountHistory] = useState<Record<string, DailyPoint[]>>({});
  const [accountReturns, setAccountReturns] = useState<Record<string, PerfStat>>({});
  const [periodPerf, setPeriodPerf] = useState<PeriodPerf | null>(null);
  const [benchmarkLevels, setBenchmarkLevels] = useState<BenchmarkLevels>({});
  const [dividendsReceived, setDividendsReceived] = useState<DividendReceived[]>([]);
  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [loans, setLoans] = useState<DashboardLoan[]>([]);
  const [plans, setPlans] = useState<RecurringPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectReserve, setProjectReserve] = useState(0);
  const [projectParts, setProjectParts] = useState<ProjectPart[]>([]);
  const [scopeParts, setScopeParts] = useState<ProfilePart[]>([]);
  const [dueOccurrences, setDueOccurrences] = useState<DueOccurrence[]>([]);
  const [tickerZones, setTickerZones] = useState<Record<string, ZoneWeight[]>>({});
  const [currency, setCurrency] = useState<string>("EUR");
  const [loading, setLoading] = useState(false);
  // Passe à true à la 1re lecture réussie de get_all_data : tant que c'est faux
  // et qu'on est offline, on n'a jamais rien eu à afficher → écran de secours.
  const [everLoaded, setEverLoaded] = useState(false);
  const [booting, setBooting] = useState(true);
  const offline = useOffline();
  const [showNewYear, setShowNewYear] = useState(false);
  const [lastChangedAccountId, setLastChangedAccountId] = useState<string | null>(null);
  const onMilestoneRef = useRef(onMilestone);
  const onCelebrateRef = useRef(onCoinCelebrate);
  onMilestoneRef.current = onMilestone;
  onCelebrateRef.current = onCoinCelebrate;

  // --- Périmètre (foyer | profil) ---
  const [requestedScope, setRequestedScope] = useState<Scope | null>(() => readStoredScope());
  const [appliedScope, setAppliedScopeState] = useState<Scope | null>(null);
  const [foyerMissing, setFoyerMissing] = useState<string[]>([]);
  const [foyerError, setFoyerError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, ProfileSummary>>({});
  const [chooserOpen, setChooserOpen] = useState(false);
  // reload() est stable ([] deps) : il lit courant / profils / périmètre via
  // refs, mises à jour au rendu ET juste avant chaque reload.
  const currentRef = useRef(currentProfile);
  const profilesRef = useRef(profiles);
  const requestedRef = useRef(requestedScope);
  currentRef.current = currentProfile;
  profilesRef.current = profiles;
  requestedRef.current = requestedScope;
  // Foyers connus (null = jamais lus) : fixent la composition du foyer sans
  // relire un profil d'abord.
  const householdsRef = useRef<Household[] | null>(null);
  const lastLoadedAt = useRef<number | null>(null);
  // Seul le dernier reload lancé applique ses données (passer du foyer à un
  // profil pendant un chargement lent ne doit pas réafficher le foyer).
  const reloadSeq = useRef(0);

  // Toujours le profil explicite, jamais « le courant » : un rechargement de
  // fond ne doit pas dépendre d'un profil courant qui change pendant qu'il tourne.
  const fetchProfile = useCallback<Fetch>(
    (profileId) => invoke<DashboardData>("get_all_data", { profileId }),
    [],
  );

  const rememberSummaries = useCallback((parts: ProfilePart[]) => {
    setSummaries((prev) => {
      const next = { ...prev };
      for (const p of parts) next[p.profileId] = summarize(p.data);
      return next;
    });
  }, []);

  const reload = useCallback(async (accountIdForMilestone?: string) => {
    let result: { accounts: Account[]; projection: Projection | null } = { accounts: [], projection: null };
    // No profile yet (fresh install, before the onboarding creates one):
    // nothing to load.
    if (!currentRef.current) return result;
    setLoading(true);
    const seq = ++reloadSeq.current;
    try {
      const r = await loadScope({
        requested: requestedRef.current,
        current: currentRef.current,
        profiles: profilesRef.current,
        households: householdsRef.current,
        fetch: fetchProfile,
      });
      const data = r.data;
      if (seq !== reloadSeq.current) return { accounts: data.accounts, projection: data.projection };
      householdsRef.current = data.households ?? [];
      rememberSummaries(r.parts);
      setFoyerMissing(r.missing);
      setFoyerError(r.rejected.length > 0 ? rejectionMessage(r.rejected, profilesRef.current) : null);
      setAccounts(data.accounts);
      setEntries(data.entries);
      setProjection(data.projection);
      setSnapshots(data.snapshots);
      setProperties(data.properties);
      setNetWorth(data.net_worth);
      setUltimateTarget(data.ultimate_target);
      setProjectionInterestEnabled(data.projection_interest_enabled ?? false);
      setProjectionInterestRate(data.projection_interest_rate ?? 0.03);
      setPortfolios(data.portfolios ?? {});
      setPortfolioSnapshots(data.portfolio_snapshots ?? {});
      setAllPositions(data.positions ?? []);
      setPropertyUpdates(data.property_updates ?? []);
      setEnvelopeSummaries(data.envelope_summaries ?? []);
      setAllocation(data.allocation ?? null);
      setTaxSavings(data.tax_savings ?? []);
      setCeilingStatus(data.ceiling_status ?? []);
      setMaturities(data.maturities ?? []);
      setHistory(data.history ?? []);
      setAccountHistory(data.account_history ?? {});
      setAccountReturns(data.account_returns ?? {});
      setPeriodPerf(data.period_perf ?? null);
      setBenchmarkLevels(data.benchmark_levels ?? {});
      setDividendsReceived(data.dividends_received ?? []);
      setOperations(data.operations ?? []);
      setLoans(data.loans ?? []);
      setPlans(data.plans ?? []);
      setSubscriptions(data.subscriptions ?? []);
      setProjects(data.projects ?? []);
      setProjectReserve(data.project_reserve ?? 0);
      setProjectParts(data.project_parts ?? []);
      setScopeParts(r.parts);
      setDueOccurrences(data.due_occurrences ?? []);
      setTickerZones(data.ticker_zones ?? {});
      setHouseholds(data.households ?? []);
      setCurrency(data.currency);
      setEverLoaded(true);
      lastLoadedAt.current = Date.now();
      setLoadedProfile(currentRef.current);
      // Publie le périmètre des données APPLIQUÉES (foyer → ids préfixés,
      // écritures bloquées). En cas d'échec (catch), l'état précédent reste.
      setAppliedScopeState(r.scope);
      setAppliedScope(r.scope);
      // Vue foyer : ni rappel « nouvelle année » ni jalons (propres à un
      // profil, et appellent une saisie qui demande de choisir le profil).
      if (r.scope.kind === "foyer") {
        setShowNewYear(false);
        return { accounts: data.accounts, projection: data.projection };
      }
      const prevYear = new Date().getFullYear() - 1;
      // A fresh profile (demo-seeded or brand new) has no entries/history predating
      // this year: it must not be prompted to "archive" a year it never lived through.
      const currentYearStart = `${new Date().getFullYear()}-01-01`;
      const hadPriorActivity =
        (data.entries ?? []).some((e) => e.date < currentYearStart)
        || (data.history ?? []).some((p) => p.date < currentYearStart);
      const needsUpdate = data.accounts.length > 0
        && !data.accounts[0].target_history?.[prevYear]
        && hadPriorActivity;
      setShowNewYear(needsUpdate);

      if (accountIdForMilestone && data.projection) {
        const acctProj = data.projection.per_account.find((p) => p.account_id === accountIdForMilestone);
        if (acctProj && acctProj.target > 0) {
          // Clé par profil (calc16), cf. utils/milestones.
          const threshold = recordMilestone(r.scope.id, accountIdForMilestone, (acctProj.current_balance / acctProj.target) * 100);
          if (threshold !== null) {
            const label = data.accounts.find((a) => a.id === accountIdForMilestone)?.label ?? accountIdForMilestone;
            onMilestoneRef.current?.(`${label} : ${threshold} % de l'objectif atteint`);
            onCelebrateRef.current?.();
          }
        }
      }

      if (accountIdForMilestone) {
        setLastChangedAccountId(accountIdForMilestone);
      }

      result = { accounts: data.accounts, projection: data.projection };
    } catch (err) {
      console.error("[scrat] reload failed", err);
    } finally {
      if (seq === reloadSeq.current) setLoading(false);
    }
    return result;
  }, [fetchProfile, rememberSummaries]);

  const deleteEntry = useCallback(async (entryId: string) => {
    await invoke("delete_entry", { entryId });
    await reload();
  }, [reload]);

  /** Change de périmètre. Un profil devient aussi le profil courant (celui
   *  qui reçoit les écritures) : « périmètre profil ⇒ courant = ce profil ». */
  const setScope = useCallback(async (scope: Scope) => {
    writeStoredScope(scope);
    requestedRef.current = scope;
    setRequestedScope(scope);
    setFoyerError(null);
    if (scope.kind === "profile" && scope.id !== currentRef.current) {
      await invoke("set_current_profile", { profileId: scope.id });
      setCurrentProfile(scope.id);
      currentRef.current = scope.id;
    }
    await reload();
  }, [reload]);

  const switchProfile = useCallback(
    (profileId: string) => setScope({ kind: "profile", id: profileId }),
    [setScope],
  );

  /** Creates a brand-new, fully separate profile (e.g. a second household
   *  member's own accounts/portfolio) and, by default, switches to it. Id +
   *  color are derived automatically so the UI only has to ask for a first
   *  name. Reads the list through the ref so two creations in a row (first
   *  profile + partner at onboarding) see each other. */
  const createProfile = useCallback(async (name: string, opts?: { switchTo?: boolean }) => {
    const existing = profilesRef.current;
    const id = uniqueProfileId(name, existing.map((p) => p.id));
    const color = nextProfileColor(existing.length);
    const created = await invoke<Profile>("add_profile", { id, name, color });
    // Update the local profile list immediately so the switcher shows the
    // new profile right away, without waiting for the next loadAll().
    profilesRef.current = [...profilesRef.current, created];
    setProfiles(profilesRef.current);
    setProfilesLoaded(true);
    if (opts?.switchTo !== false) await switchProfile(created.id);
    return created;
  }, [switchProfile]);

  const addProfile = useCallback(async (name: string) => {
    await createProfile(name);
  }, [createProfile]);

  /** Applies a profile list and makes sure the current profile belongs to it
   *  (the remembered one, else the first, else none → onboarding). */
  const applyProfiles = useCallback(async (profs: Profile[] | null, current: string) => {
    const resolved = resolveCurrentProfile(current, profs);
    if (profs) {
      setProfiles(profs);
      profilesRef.current = profs;
      setProfilesLoaded(true);
    }
    if (resolved !== current) {
      // Persist the fallback so the next reload opens the same profile.
      await invoke("set_current_profile", { profileId: resolved }).catch(() => undefined);
    }
    setCurrentProfile(resolved);
    currentRef.current = resolved;
    return resolved;
  }, []);

  /** Un périmètre profil mémorisé sur l'appareil l'emporte sur le profil
   *  courant du serveur : c'est le dernier choix fait dans cette interface. */
  const alignCurrentWithScope = useCallback(async () => {
    const req = requestedRef.current;
    if (req?.kind !== "profile" || req.id === currentRef.current) return;
    if (!profilesRef.current.some((p) => p.id === req.id)) return;
    await invoke("set_current_profile", { profileId: req.id }).catch(() => undefined);
    setCurrentProfile(req.id);
    currentRef.current = req.id;
  }, []);

  const refreshProfiles = useCallback(async () => {
    const before = currentRef.current;
    const profs = await invoke<Profile[]>("get_profiles");
    const resolved = await applyProfiles(profs, before);
    if (resolved !== before) await reload();
  }, [applyProfiles, reload]);

  const loadAll = useCallback(async () => {
    // The remembered profile is local (no network); the list may fail when
    // offline at a cold start — then the remembered choice is trusted.
    const current = await invoke<string>("get_current_profile").catch(() => "");
    // Propriétaire ou lien de partage (lecture seule) : avant tout affichage.
    await loadAccess();
    let profs: Profile[] | null = null;
    try {
      profs = await invoke<Profile[]>("get_profiles");
    } catch (e) {
      // Offline au démarrage à froid + profils non cachés : ne pas bloquer.
      // reload() ci-dessous tente quand même get_all_data (repli sur le cache).
      console.error("[scrat] profils indisponibles (offline ?)", e);
    }
    await applyProfiles(profs, current ?? "");
    await alignCurrentWithScope();
    await reload();
  }, [applyProfiles, alignCurrentWithScope, reload]);

  // Initial load
  useEffect(() => {
    loadAll().finally(() => setBooting(false));
  }, [loadAll]);

  // Retour au premier plan : profils + données relus (iOS : toujours, pour
  // sortir de l'état « collé hors ligne » ; web : si les données ont plus de
  // 2 min — cf. foregroundReload.ts). Rien sur l'app Mac, données locales.
  useEffect(() => {
    if (isTauri && !isIOS) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (shouldReloadOnForeground({ isTauri, isIOS, lastLoadedAt: lastLoadedAt.current, now: Date.now() })) loadAll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadAll]);

  // Refresh data every 60s while we have portfolios
  useEffect(() => {
    if (Object.keys(portfolios).length === 0) return;
    const interval = setInterval(() => reload(), 60000);
    return () => clearInterval(interval);
  }, [portfolios, reload]);

  const summariesRef = useRef(summaries);
  summariesRef.current = summaries;
  /** Résumés des profils pas encore lus (sélecteur de périmètre) : lus en
   *  arrière-plan, sans toucher aux données affichées ; un échec est ignoré. */
  const loadSummaries = useCallback(() => {
    const missing = profilesRef.current.map((p) => p.id).filter((id) => !(id in summariesRef.current));
    if (missing.length === 0) return;
    void Promise.allSettled(missing.map((id) => fetchProfile(id).then((data) => ({ profileId: id, data }))))
      .then((rs) => rememberSummaries(rs.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))));
  }, [fetchProfile, rememberSummaries]);

  const forgetSummaries = useCallback((ids: string[]) => {
    setSummaries((prev) => {
      if (!ids.some((id) => id in prev)) return prev;
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  const offlineNoData = computeOfflineNoData({ isIOS, offline, everLoaded, loading });

  const effectiveScope = appliedScope ?? resolveScope(requestedScope, householdsRef.current, profiles, currentProfile);
  const scopeValue = useMemo<ScopeValue>(() => {
    const memberIds = scopeMemberIds(effectiveScope, households, profiles);
    return {
      scope: effectiveScope,
      isFoyer: effectiveScope.kind === "foyer",
      household: effectiveScope.kind === "foyer"
        ? households.find((h) => h.id === effectiveScope.householdId) ?? null
        : null,
      // Ordre des profils (et non des déclarants) : mêmes pastilles partout.
      members: memberIds
        .map((id) => profiles.find((p) => p.id === id) ?? { id, name: id, color: "" })
        .sort((a, b) => profiles.indexOf(a) - profiles.indexOf(b)),
      foyers: foyerHouseholds(households, profiles),
      setScope,
      summaries,
      loadSummaries,
      forgetSummaries,
      chooserOpen,
      openChooser: () => setChooserOpen(true),
      closeChooser: () => setChooserOpen(false),
    };
  }, [effectiveScope, households, profiles, setScope, summaries, loadSummaries, forgetSummaries, chooserOpen]);

  const value: AppData = {
    profiles, profilesLoaded, currentProfile, loadedProfile, everLoaded, booting, accounts, entries, projection, snapshots,
    properties, netWorth, ultimateTarget, projectionInterestEnabled, projectionInterestRate, portfolios, portfolioSnapshots,
    allPositions, propertyUpdates, envelopeSummaries, allocation, households, taxSavings, ceilingStatus, maturities, history, accountHistory, accountReturns, periodPerf, benchmarkLevels, dividendsReceived, operations, loans, plans, subscriptions, projects, projectReserve, projectParts, scopeParts, dueOccurrences, tickerZones, currency, loading, offlineNoData, showNewYear, setShowNewYear,
    lastChangedAccountId,
    clearLastChanged: () => setLastChangedAccountId(null),
    switchProfile, addProfile, createProfile, refreshProfiles, reload, deleteEntry,
    isCumul: appliedScope?.kind === "foyer",
    foyerMissing, foyerError,
  };

  return (
    <AppDataCtx.Provider value={value}>
      <ScopeContext.Provider value={scopeValue}>{children}</ScopeContext.Provider>
    </AppDataCtx.Provider>
  );
}
