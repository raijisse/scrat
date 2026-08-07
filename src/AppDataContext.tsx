import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "./invoke-adapter";
import { isIOS } from "./platform";
import { useOffline } from "./utils/offline";
import { computeOfflineNoData } from "./utils/offlineNoData";
import { uniqueProfileId, nextProfileColor } from "./utils/profileId";
import type {
  Account, Allocation, Entry, EnvelopeSummary, Projection, MonthlySnapshot, Property, PropertyUpdate,
  NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position, Household, TaxSaving, CeilingStatus, MaturityStatus,
  DailyPoint, PeriodPerf, DividendReceived, PerfStat,
} from "./types";

interface AppData {
  profiles: Profile[];
  currentProfile: string;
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
  reload: (accountIdForMilestone?: string) => Promise<{ accounts: Account[]; projection: Projection | null }>;
  deleteEntry: (entryId: string) => Promise<void>;
}

const AppDataCtx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const ctx = useContext(AppDataCtx);
  if (!ctx) throw new Error("useAppData must be used inside <AppDataProvider>");
  return ctx;
}

interface ProviderProps {
  children: ReactNode;
  onMilestone?: (msg: string) => void;
  onCoinCelebrate?: () => void;
}

export function AppDataProvider({ children, onMilestone, onCoinCelebrate }: ProviderProps) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [currentProfile, setCurrentProfile] = useState<string>("");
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

  const reload = useCallback(async (accountIdForMilestone?: string) => {
    setLoading(true);
    let result: { accounts: Account[]; projection: Projection | null } = { accounts: [], projection: null };
    try {
      const data = await invoke<DashboardData>("get_all_data");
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
      setLoading(false);
    }
    return result;
  }, []);

  const deleteEntry = useCallback(async (entryId: string) => {
    await invoke("delete_entry", { entryId });
    await reload();
  }, [reload]);

  const switchProfile = useCallback(async (profileId: string) => {
    await invoke("set_current_profile", { profileId });
    setCurrentProfile(profileId);
    await reload();
  }, [reload]);

  /** Creates a brand-new, fully separate profile (e.g. a second household
   *  member's own accounts/portfolio) and switches to it. Id + color are
   *  derived automatically so the UI only has to ask for a first name. */
  const addProfile = useCallback(async (name: string) => {
    const id = uniqueProfileId(name, profiles.map((p) => p.id));
    const color = nextProfileColor(profiles.length);
    const created = await invoke<Profile>("add_profile", { id, name, color });
    // Update the local profile list immediately so the switcher shows the
    // new profile right away, without waiting for the next loadAll().
    setProfiles((prev) => [...prev, created]);
    await switchProfile(created.id);
  }, [profiles, switchProfile]);

  const loadAll = useCallback(async () => {
    try {
      const [profs, current] = await Promise.all([
        invoke<Profile[]>("get_profiles"),
        invoke<string>("get_current_profile"),
      ]);
      setProfiles(profs);
      setCurrentProfile(current);
    } catch (e) {
      // Offline au démarrage à froid + profils non cachés : ne pas bloquer.
      // reload() ci-dessous tente quand même get_all_data (repli sur le cache).
      console.error("[scrat] profils indisponibles (offline ?)", e);
    }
    await reload();
  }, [reload]);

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

  const offlineNoData = computeOfflineNoData({ isIOS, offline, everLoaded, loading });

  const value: AppData = {
    profiles, currentProfile, accounts, entries, projection, snapshots,
    properties, netWorth, ultimateTarget, projectionInterestEnabled, projectionInterestRate, portfolios, portfolioSnapshots,
    allPositions, propertyUpdates, envelopeSummaries, allocation, households, taxSavings, ceilingStatus, maturities, history, accountHistory, accountReturns, periodPerf, dividendsReceived, currency, loading, offlineNoData, showNewYear, setShowNewYear,
    lastChangedAccountId,
    clearLastChanged: () => setLastChangedAccountId(null),
    switchProfile, addProfile, reload, deleteEntry,
  };

  return <AppDataCtx.Provider value={value}>{children}</AppDataCtx.Provider>;
}
