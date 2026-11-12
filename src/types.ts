export type EnvelopeType =
  | "livret_a"
  | "ldds"
  | "lep"
  | "pel"
  | "pea"
  | "pea_pme"
  | "cto"
  | "per"
  | "pee"
  | "assurance_vie"
  | "other";

export type AssetClass =
  | "stocks"
  | "bonds"
  | "funds_euro"
  | "money_market"
  | "cash"
  | "real_estate"
  | "crypto"
  | "commodities"
  | "private_equity";

export interface EnvelopeSummary {
  account_id: string;
  envelope_type: EnvelopeType;
  label: string;
  plafond: number | null;
  basis: "balance" | "deposits" | null;
  basis_amount: number;
  remaining: number;
  pct: number;
  near_limit: boolean;
}

export interface Profile {
  id: string;
  name: string;
  color: string;
}

export interface Account {
  id: string;
  label: string;
  initial_balance: number;
  target: number;
  color: string;
  target_history: Record<number, number>;
  total_deposits?: number;
  envelope_type: EnvelopeType;
  opening_date?: string | null;
  needs_typing?: boolean;
  asset_class?: AssetClass | null;
}

export interface Entry {
  id: string;
  account_id: string;
  date: string;
  contribution: number;
  balance: number;
  deductible?: boolean;
  /** Opération qui a créé la saisie ; absente sur une saisie d'avant le journal. */
  operation_id?: string | null;
  /** RFC3339, estampillé par le backend (default epoch sur les anciennes entrées).
   *  Départage de récence à date égale — l'ordre du tableau n'est PAS fiable après
   *  une sync (le merge trie par id, cf. src-tauri/src/sync.rs). */
  modified_at?: string;
}

export interface MonthlySnapshot {
  month: string;
  account_id: string;
  balance: number;
  total_contributions: number;
  capital_gain: number;
  progress_pct: number;
}

export interface PaceMonth {
  month: string; // "2026-05"
  contribution: number;
  excluded: boolean;
  auto: boolean;
}

export interface AccountProjection {
  account_id: string;
  current_balance: number;
  target: number;
  monthly_avg_contribution: number;
  monthly_avg_gain: number;
  estimated_target_date: string | null;
  on_track: boolean;
  pace_months?: PaceMonth[];
}

export interface Projection {
  per_account: AccountProjection[];
  total_current: number;
  total_target: number;
  estimated_target_date: string | null;
}

export interface Property {
  id: string;
  label: string;
  purchase_price: number;
  share: number;
}

export interface PropertyUpdate {
  id: string;
  property_id: string;
  date: string;
  estimated_value: number;
  crd: number;
  operation_id?: string | null;
}

export interface PropertySummary {
  property_id: string;
  label: string;
  purchase_price: number;
  estimated_value: number;
  crd: number;
  share: number;
  equity: number;
}

export interface NetWorth {
  total_savings: number;
  total_equity: number;
  total: number;
  /** Impôt de sortie latent estimé sur les titres (CTO/PEA). 0 si aucun. */
  latent_exit_tax: number;
  properties: PropertySummary[];
}

export interface BadgeUnlock {
  unlocked_at: string;
}

export interface UltimateTarget {
  amount: number;
  target_date: string | null;
}

export interface SharesAt {
  date: string;
  shares: number;
}

export interface Position {
  id: string;
  account_id: string;
  ticker: string;
  label: string;
  shares: number;
  avg_cost: number;
  shares_history: SharesAt[];
  asset_class?: AssetClass | null;
}

export interface PortfolioLine {
  position: Position;
  current_price: number | null;
  change_pct: number | null;
  market_value: number | null;
  unrealized_gain: number | null;
  unrealized_gain_pct: number | null;
}

export interface Portfolio {
  lines: PortfolioLine[];
  total_cost: number;
  total_value: number;
  total_gain: number;
  total_gain_pct: number;
}

export interface AllocationSlice {
  asset_class: AssetClass;
  amount: number;
  pct: number;
}

export interface UnclassifiedItem {
  id: string;
  kind: "account" | "position";
  label: string;
  amount: number;
}

export interface Allocation {
  slices: AllocationSlice[];
  unclassified: UnclassifiedItem[];
  total: number;
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
  quote_type: string;
}

export type CeilingMode = "disabled" | "exact" | "estimated";

export interface DeclarantCeiling {
  profile_id: string;
  mode: CeilingMode;
  ceiling: number | null;
  used: number;
  remaining: number | null;
  estimated: boolean;
}

export interface CeilingStatus {
  household_id: string;
  mutualized: boolean;
  per_declarant: DeclarantCeiling[];
  pool_ceiling: number | null;
  pool_remaining: number | null;
}

export interface MaturityStatus {
  account_id: string;
  envelope_type: EnvelopeType;
  maturity_years: number;
  matured: boolean;
  maturity_date: string | null;
  months_remaining: number | null;
  opening_year: number | null;
  needs_opening_date: boolean;
}

export interface Declarant {
  profile_id: string;
  taxable_income: number;
  ceiling_mode?: CeilingMode;
  ceiling_amount?: number | null;
}

export interface Household {
  id: string;
  label: string;
  parts: number;
  declarants: Declarant[];
  mutualize_ceilings?: boolean;
}

export interface DeclarantSaving {
  profile_id: string;
  deductible: number;
  saving: number;
}

export interface TaxSaving {
  household_id: string;
  total_deductible: number;
  total_saving: number;
  per_declarant: DeclarantSaving[];
  marginal_rate: number;
  complete: boolean;
}

export interface SimResult {
  saving: number;
  marginal_rate: number;
  deductible_capped: boolean;
}

export interface DailyPoint {
  date: string; // YYYY-MM-DD
  total: number;
}

/** Lien de partage en lecture seule (shares.json). Sans profile_id ni
 *  household_id : lien d'avant le périmètre, il ouvre tous les profils. */
export interface ShareLink {
  id: string;
  token: string;
  label: string;
  created_at: string;
  expires_at?: string | null;
  profile_id?: string | null;
  household_id?: string | null;
}

/** Les mêmes flux qu'un rendement rejoués sur un indice (benchmark.rs). */
export interface BenchmarkStat {
  /** Ce que vaudraient aujourd'hui les mêmes apports placés sur l'indice. */
  value_end: number;
  gain_eur: number;
  /** Cumulé sur la même durée que le rendement comparé. */
  return_cumulative: number | null;
  return_annualized: number | null;
}

/** Niveaux d'indice (dividendes réinvestis) : ticker → date → niveau. */
export type BenchmarkLevels = Record<string, Record<string, number>>;

export interface PerfStat {
  gain_eur: number;
  gain_pct: number | null;
  return_annualized?: number | null;
  return_cumulative?: number | null;
  return_span_days?: number | null;
  /** Comparaison par indice (clé = ticker) ; absente quand rien n'est rejouable. */
  benchmarks?: Record<string, BenchmarkStat>;
}

export interface PeriodPerf {
  m1: PerfStat | null;
  m3: PerfStat | null;
  y1: PerfStat | null;
  ytd: PerfStat | null;
  all: PerfStat | null;
}

export interface DividendReceived {
  account_id: string;
  ticker: string;
  date: string; // ex-dividend date, YYYY-MM-DD — gross estimate, display only
  amount: number;
}

export interface DashboardData {
  accounts: Account[];
  entries: Entry[];
  projection: Projection;
  snapshots: MonthlySnapshot[];
  properties: Property[];
  net_worth: NetWorth;
  ultimate_target: UltimateTarget | null;
  projection_interest_enabled?: boolean;
  projection_interest_rate?: number;
  currency: string;
  badges: Record<string, BadgeUnlock>;
  positions: Position[];
  portfolios: Record<string, Portfolio>;
  property_updates: PropertyUpdate[];
  portfolio_snapshots: Record<string, number>;
  envelope_summaries: EnvelopeSummary[];
  /** Absent des caches offline antérieurs à la feature — toujours guarder. */
  allocation?: Allocation;
  tax_savings: TaxSaving[];
  households: Household[];
  ceiling_status: CeilingStatus[];
  maturities: MaturityStatus[];
  history: DailyPoint[];
  account_history: Record<string, DailyPoint[]>;
  account_returns: Record<string, PerfStat>;
  period_perf: PeriodPerf;
  dividends_received: DividendReceived[];
  /** Niveaux des indices aux dates où le front rejoue des flux (foyer,
   *  fenêtres d'un compte). Absent des caches et serveurs antérieurs. */
  benchmark_levels?: BenchmarkLevels;
  /** Journal des opérations (format 2). Absent des caches et serveurs antérieurs. */
  operations?: OperationRecord[];
}

// ─── Opérations atomiques (src-tauri/src/storage/operations.rs) ──────────────

export type OpKind =
  | "deposit"
  | "withdrawal"
  | "interest"
  | "dividend"
  | "correction"
  | "releve"
  | "buy"
  | "sell"
  | "position_fix"
  | "property_valuation";

export interface ReleveLine {
  position_id: string;
  shares: number;
  avg_cost?: number;
}

export interface ValuationTarget {
  profile_id: string;
  property_id: string;
}

/** Un geste, tel que le serveur l'applique (soldes calculés côté serveur). */
export type Op =
  | { kind: "deposit"; account_id: string; date: string; amount: number; deductible?: boolean }
  | { kind: "withdrawal"; account_id: string; date: string; amount: number }
  | { kind: "interest"; account_id: string; date: string; amount: number }
  | { kind: "dividend"; account_id: string; date: string; amount: number; reinvest?: { position_id: string; price: number } }
  | { kind: "correction"; account_id: string; date: string; balance: number }
  | {
      kind: "releve"; account_id: string; date: string; balance: number;
      contribution?: number; deductible?: boolean; positions?: ReleveLine[];
    }
  | {
      kind: "buy"; account_id: string; date: string;
      position_id?: string; new_line?: { ticker: string; label?: string; asset_class?: AssetClass };
      shares: number; price: number; deposit?: number; paid?: boolean;
    }
  | { kind: "sell"; account_id: string; date: string; position_id: string; shares: number; price: number }
  | { kind: "position_fix"; position_id: string; shares: number; avg_cost: number; asset_class?: AssetClass }
  | { kind: "property_valuation"; date: string; estimated_value: number; crd?: number; targets: ValuationTarget[] };

/** Ce qu'une opération a changé (pour l'annuler) ; le front lit ses saisies et ses parts. */
export type OpEffect =
  | { type: "entry"; entry_id: string }
  | { type: "position_created"; position_id: string }
  | { type: "shares"; position_id: string; date: string; delta: number; row_created: boolean }
  | { type: "avg_cost"; position_id: string; before: number; after: number; basis: number }
  | { type: "asset_class"; position_id: string; before: AssetClass | null }
  | { type: "total_deposits"; account_id: string; delta: number }
  | { type: "property_update"; profile_id: string; update_id: string };

/** Une opération enregistrée : se modifie (PUT) ou se supprime (DELETE) d'un appel. */
export interface OperationRecord {
  id: string;
  kind: OpKind;
  date: string;
  account_id?: string | null;
  request: Op;
  effects: OpEffect[];
  created_at: string;
  modified_at: string;
}
