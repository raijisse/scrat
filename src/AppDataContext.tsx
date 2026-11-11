import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "./invoke-adapter";
import { isIOS } from "./platform";
import { useOffline } from "./utils/offline";
import { getExtraProfiles, setExtraProfiles, getDataMerged, setDataMerged, useDataMerged, useExtraProfiles } from "./utils/cumulStore";
import { mergeProfiles } from "./utils/mergeProfiles";
import { computeOfflineNoData } from "./utils/offlineNoData";
import { uniqueProfileId, nextProfileColor, resolveCurrentProfile } from "./utils/profileId";
import type {
  Account, Allocation, Entry, EnvelopeSummary, Projection, MonthlySnapshot, Property, PropertyUpdate,
  NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position, Household, TaxSaving, CeilingStatus, MaturityStatus,
  DailyPoint, PeriodPerf, DividendReceived, PerfStat,
} from "./types";

interface AppData {
  profiles: Profile[];
  /** true once the profile list has been fetched at least once (a fresh
   *  install then has `profiles.length === 0` → onboarding). */
  profilesLoaded: boolean;
  currentProfile: string;
  /** Profile whose data is currently applied (null before the first load). */
  loadedProfile: string | null;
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
  dividendsReceived: DividendReceived[];
  currency: string;
  loading: boolean;
  /** iOS : Mac injoignable ET aucun instantané en cache → écran de secours. */
  offlineNoData: boolean;
  showNewYear: boolean;
  setShowNewYear: (v: boolean) => void;
  lastChangedAccountId: string | null;
  clearLastChanged: () => void;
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
  /** Vue cumulée : au moins un profil coché en plus du courant (→ lecture seule). */
  isCumul: boolean;
  /** Profils affichés : le courant d'abord, puis les extras cochés. */
  cumulProfiles: string[];
  /** Ajoute / retire un profil du cumul. Sans effet sur le profil courant. */
  toggleProfileInCumul: (id: string) => void;
  /** Vide les extras : retour au profil courant seul. */
  exitCumul: () => void;
  /** Extras exclus du total faute de données (fetch et cache en échec). */
  cumulMissing: string[];
  /** Message du dernier refus de cumul (devise différente), sinon null. */
  cumulError: string | null;
}

const AppDataCtx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const ctx = useContext(AppDataCtx);
  if (!ctx) throw new Error("useAppData must be used inside <AppDataProvider>");
  return ctx;
}

/** Extras exploitables : ni le profil courant, ni un id inconnu (profil
 *  supprimé). Tant que la liste des profils n'est pas connue (offline à froid),
 *  on ne peut pas trier les inconnus : leur fetch échouera et sera signalé. */
function validExtras(extras: string[], current: string, profiles: Profile[]): string[] {
  if (!current) return [];
  return extras.filter((id) => id !== current && (profiles.length === 0 || profiles.some((p) => p.id === id)));
}

interface CumulLoad {
  data: DashboardData;
  /** false : tous les extras ont été refusés (devise) → données brutes du courant. */
  cumul: boolean;
  missing: string[];
  rejected: { profileId: string; currency: string }[];
}

/** Charge courant + extras en parallèle puis fusionne. L'échec du courant fait
 *  échouer le reload (comme en mono-profil) ; un extra en échec est exclu et
 *  signalé ; un extra dans une autre devise est refusé et retiré de la fusion. */
async function loadCumul(current: string, extras: string[]): Promise<CumulLoad> {
  const settled = await Promise.allSettled(
    [current, ...extras].map((profileId) => invoke<DashboardData>("get_all_data", { profileId })),
  );
  const [head, ...rest] = settled;
  if (head.status === "rejected") throw head.reason;
  let parts = [{ profileId: current, data: head.value }];
  const missing: string[] = [];
  rest.forEach((r, i) => {
    if (r.status === "fulfilled") parts.push({ profileId: extras[i], data: r.value });
    else missing.push(extras[i]);
  });
  const rejected: CumulLoad["rejected"] = [];
  for (;;) {
    const merged = mergeProfiles(parts);
    if (merged.ok) {
      // Plus aucun extra (tous refusés) : chemin mono-profil, ids non préfixés.
      const cumul = parts.length > 1 || missing.length > 0;
      return { data: cumul ? merged.data : head.value, cumul, missing, rejected };
    }
    rejected.push({ profileId: merged.profileId, currency: merged.currency });
    parts = parts.filter((p) => p.profileId !== merged.profileId);
  }
}

function cumulErrorMessage(rejected: CumulLoad["rejected"], profiles: Profile[]): string {
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  return `Cumul impossible : ${rejected.map((r) => `${name(r.profileId)} est en ${r.currency}`).join(", ")}`;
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
  const [dividendsReceived, setDividendsReceived] = useState<DividendReceived[]>([]);
  const [currency, setCurrency] = useState<string>("EUR");
  const [loading, setLoading] = useState(false);
  // Passe à true à la 1re lecture réussie de get_all_data : tant que c'est faux
  // et qu'on est offline, on n'a jamais rien eu à afficher → écran de secours.
  const [everLoaded, setEverLoaded] = useState(false);
  const offline = useOffline();
  const [showNewYear, setShowNewYear] = useState(false);
  const [lastChangedAccountId, setLastChangedAccountId] = useState<string | null>(null);
  const onMilestoneRef = useRef(onMilestone);
  const onCelebrateRef = useRef(onCoinCelebrate);
  onMilestoneRef.current = onMilestone;
  onCelebrateRef.current = onCoinCelebrate;

  // --- Cumul de profils ---
  const extras = useExtraProfiles();
  const dataMerged = useDataMerged();
  const [cumulMissing, setCumulMissing] = useState<string[]>([]);
  const [cumulError, setCumulError] = useState<string | null>(null);
  // reload() est stable ([] deps) : il lit courant / profils via refs, mises à
  // jour au rendu ET juste avant chaque reload (loadAll, switchProfile).
  const currentRef = useRef(currentProfile);
  const profilesRef = useRef(profiles);
  currentRef.current = currentProfile;
  profilesRef.current = profiles;
  // Seul le dernier reload lancé applique ses données (un reload mono-profil
  // lent ne doit pas écraser la vue cumulée qu'on vient d'ouvrir, et inversement).
  const reloadSeq = useRef(0);
  // Clé de sélection déjà reflétée par les données : évite de relancer un
  // reload quand c'est le contexte lui-même qui purge le store.
  const loadedExtrasKey = useRef(extras.join("|"));
  const writeExtrasSilently = useCallback((ids: string[]) => {
    setExtraProfiles(ids);
    loadedExtrasKey.current = getExtraProfiles().join("|");
  }, []);

  const reload = useCallback(async (accountIdForMilestone?: string) => {
    let result: { accounts: Account[]; projection: Projection | null } = { accounts: [], projection: null };
    // No profile yet (fresh install, before the onboarding creates one):
    // nothing to load.
    if (!currentRef.current) return result;
    setLoading(true);
    const seq = ++reloadSeq.current;
    try {
      const cumulExtras = validExtras(getExtraProfiles(), currentRef.current, profilesRef.current);
      let data: DashboardData;
      let inCumul = false;
      if (cumulExtras.length > 0) {
        const c = await loadCumul(currentRef.current, cumulExtras);
        if (seq !== reloadSeq.current) return { accounts: c.data.accounts, projection: c.data.projection };
        if (c.rejected.length > 0) {
          const refused = new Set(c.rejected.map((r) => r.profileId));
          writeExtrasSilently(getExtraProfiles().filter((id) => !refused.has(id)));
          setCumulError(cumulErrorMessage(c.rejected, profilesRef.current));
        }
        setCumulMissing(c.missing);
        data = c.data;
        inCumul = c.cumul;
      } else {
        data = await invoke<DashboardData>("get_all_data");
        if (seq !== reloadSeq.current) return { accounts: data.accounts, projection: data.projection };
        setCumulMissing([]);
      }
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
      setDividendsReceived(data.dividends_received ?? []);
      // households now ship via the DashboardData payload (/api/all), so they're
      // populated on web too — driving the read-only foyer view. The standalone
      // get_households command stays registered for direct API use.
      setHouseholds(data.households ?? []);
      setCurrency(data.currency);
      setEverLoaded(true);
      setLoadedProfile(currentRef.current);
      // Publie l'origine des données APPLIQUÉES (fusion → ids préfixés). En cas
      // d'échec (catch), l'état précédent est conservé, drapeau compris.
      setDataMerged(inCumul);
      // Vue cumulée : ni rappel « nouvelle année » ni jalons (propres à un profil,
      // et appellent une saisie impossible en lecture seule).
      if (inCumul) {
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
        const THRESHOLDS = [100, 75, 50, 25];
        const acctProj = data.projection.per_account.find((p) => p.account_id === accountIdForMilestone);
        if (acctProj) {
          const newPct = (acctProj.current_balance / acctProj.target) * 100;
          const key = `scrat-milestone-${accountIdForMilestone}`;
          const lastPct = parseFloat(localStorage.getItem(key) || "0");
          for (const threshold of THRESHOLDS) {
            if (lastPct < threshold && newPct >= threshold) {
              const label = data.accounts.find((a) => a.id === accountIdForMilestone)?.label ?? accountIdForMilestone;
              onMilestoneRef.current?.(`${label} — ${threshold}% atteint !`);
              onCelebrateRef.current?.();
              break;
            }
          }
          localStorage.setItem(key, String(newPct));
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
  }, [writeExtrasSilently]);

  const deleteEntry = useCallback(async (entryId: string) => {
    await invoke("delete_entry", { entryId });
    await reload();
  }, [reload]);

  const switchProfile = useCallback(async (profileId: string) => {
    await invoke("set_current_profile", { profileId });
    setCurrentProfile(profileId);
    currentRef.current = profileId;
    // Choisir un profil seul vide le cumul (cf. spec : clic = sélection seule).
    if (getExtraProfiles().length > 0) writeExtrasSilently([]);
    setCumulError(null);
    await reload();
  }, [reload, writeExtrasSilently]);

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

  const refreshProfiles = useCallback(async () => {
    const before = currentRef.current;
    const profs = await invoke<Profile[]>("get_profiles");
    const resolved = await applyProfiles(profs, before);
    if (resolved !== before) {
      if (getExtraProfiles().length > 0) writeExtrasSilently([]);
      await reload();
    }
  }, [applyProfiles, reload, writeExtrasSilently]);

  const loadAll = useCallback(async () => {
    // The remembered profile is local (no network); the list may fail when
    // offline at a cold start — then the remembered choice is trusted.
    const current = await invoke<string>("get_current_profile").catch(() => "");
    let profs: Profile[] | null = null;
    try {
      profs = await invoke<Profile[]>("get_profiles");
    } catch (e) {
      // Offline au démarrage à froid + profils non cachés : ne pas bloquer.
      // reload() ci-dessous tente quand même get_all_data (repli sur le cache).
      console.error("[scrat] profils indisponibles (offline ?)", e);
    }
    await applyProfiles(profs, current ?? "");
    await reload();
  }, [applyProfiles, reload]);

  // Initial load
  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // iOS thin-client : au retour au premier plan, re-charger profils + données.
  // Sort de l'état "collé en offline" quand le Mac redevient joignable
  // (le pull-to-refresh ne recharge que get_all_data, pas les profils).
  useEffect(() => {
    if (!isIOS) return;
    const onVisible = () => { if (document.visibilityState === "visible") loadAll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadAll]);

  // Refresh data every 60s while we have portfolios
  useEffect(() => {
    if (Object.keys(portfolios).length === 0) return;
    const interval = setInterval(() => reload(), 60000);
    return () => clearInterval(interval);
  }, [portfolios, reload]);

  // Relance le chargement quand la sélection cumulée change (case cochée).
  const extrasKey = extras.join("|");
  useEffect(() => {
    if (loadedExtrasKey.current === extrasKey) return;
    loadedExtrasKey.current = extrasKey;
    reload();
  }, [extrasKey, reload]);

  // Une fois les profils connus : purge du store les ids inconnus (profil
  // supprimé) et le profil courant. reload() les avait déjà écartés.
  useEffect(() => {
    if (!currentProfile || profiles.length === 0) return;
    const cleaned = validExtras(extras, currentProfile, profiles);
    if (cleaned.length !== extras.length) writeExtrasSilently(cleaned);
  }, [extras, currentProfile, profiles, writeExtrasSilently]);

  const toggleProfileInCumul = useCallback((id: string) => {
    if (id === currentRef.current) return;
    const cur = getExtraProfiles();
    setCumulError(null);
    setExtraProfiles(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }, []);

  const exitCumul = useCallback(() => {
    setCumulError(null);
    // Sélection déjà vide mais données encore fusionnées (le reload de sortie a
    // échoué) : rien ne relancerait le chargement → on le retente ici.
    if (getExtraProfiles().length === 0 && getDataMerged()) {
      reload();
      return;
    }
    setExtraProfiles([]);
  }, [reload]);

  const activeExtras = validExtras(extras, currentProfile, profiles);
  // Les données encore fusionnées (sortie de cumul en cours ou en échec)
  // gardent la vue cumulée : bandeau, liens désactivés, lecture seule.
  const isCumul = activeExtras.length > 0 || dataMerged;
  const cumulProfiles = currentProfile ? [currentProfile, ...activeExtras] : [];

  const offlineNoData = computeOfflineNoData({ isIOS, offline, everLoaded, loading });

  const value: AppData = {
    profiles, profilesLoaded, currentProfile, loadedProfile, accounts, entries, projection, snapshots,
    properties, netWorth, ultimateTarget, projectionInterestEnabled, projectionInterestRate, portfolios, portfolioSnapshots,
    allPositions, propertyUpdates, envelopeSummaries, allocation, households, taxSavings, ceilingStatus, maturities, history, accountHistory, accountReturns, periodPerf, dividendsReceived, currency, loading, offlineNoData, showNewYear, setShowNewYear,
    lastChangedAccountId,
    clearLastChanged: () => setLastChangedAccountId(null),
    switchProfile, addProfile, createProfile, refreshProfiles, reload, deleteEntry,
    isCumul, cumulProfiles, toggleProfileInCumul, exitCumul, cumulMissing, cumulError,
  };

  return <AppDataCtx.Provider value={value}>{children}</AppDataCtx.Provider>;
}
