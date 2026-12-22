import type { ZoneWeight } from "./utils/tickerGeo";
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
  /** Année de naissance, facultative (PER : plus de déduction à 70 ans). */
  birth_year?: number | null;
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
  /** Taux annuel du fonds euros (AV, PER), en décimal (0,025 = 2,5 %) ; absent : aucun. */
  euro_fund_rate?: number | null;
  /** Compte tenu hors de France : à déclarer au printemps (3916). */
  abroad?: boolean;
  /** L'argent du compte sert aux projets (format 13) ; absent ou null : selon son type (cf. forProjects). */
  for_projects?: boolean | null;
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

/** Ce que vaut un mois repéré du rythme (projection.rs, lot D) : versé chaque
 *  mois, chaque année (son excédent ÷ 12) ou une seule fois (hors rythme). */
export type PaceRule = "monthly" | "yearly" | "once";

export interface PaceMonth {
  month: string; // "2026-05"
  contribution: number;
  /** Hors moyenne mensuelle (règle ≠ chaque mois). */
  excluded: boolean;
  /** Repéré par la détection seule (pic ou retrait hors norme). */
  auto: boolean;
  /** Règle effective ; absente d'un serveur d'avant (excluded → une fois). */
  rule?: PaceRule;
  /** Règle devinée (chaque année si un pic semblable 11 à 13 mois plus tôt). */
  guess?: PaceRule;
  /** Choisie à la main (stockée). */
  manual?: boolean;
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
  /** Horodatage serveur : le contrôle des fiches périmées (PropertyOwners.modified_at). */
  modified_at?: string;
  /** Date d'achat (durée de détention de la plus-value) ; absente : inconnue. */
  purchase_date?: string | null;
  /** Absent : non renseigné, plus-value non estimée. */
  usage?: PropertyUsage | null;
}

/** Résidence principale (exonérée de plus-value, −30 % à l'IFI), secondaire ou locatif. */
export type PropertyUsage = "principale" | "secondaire" | "locatif";

/** Date d'achat et usage, communs aux copies d'un bien. Absent : inchangé ; null : effacé. */
export interface PropertyFacts {
  purchaseDate?: string | null;
  usage?: PropertyUsage | null;
}

/** Un propriétaire et sa quote-part (fraction : 0,55 = 55 %). */
export interface PropertyOwner {
  profile_id: string;
  share: number;
}

/** La copie d'un propriétaire, et ce que la retirer emporterait. */
export interface PropertyOwnerCopy extends PropertyOwner {
  property_id: string;
  statements: number;
  loans: number;
}

/** La copie du profil (libellé, prix), les copies du bien (le profil d'abord), les profils
 *  qui peuvent en être propriétaires, et le `modified_at` le plus récent des copies. */
export interface PropertyOwners {
  label: string;
  purchase_price: number;
  purchase_date?: string | null;
  usage?: PropertyUsage | null;
  owners: PropertyOwnerCopy[];
  members: string[];
  modified_at: string;
}

/** Ce que la fiche a lu, renvoyé avec la modification : périmé → 409. */
export interface PropertySeen {
  copies: { profile_id: string; property_id: string }[];
  modified_at: string;
}

/** D'où vient un CRD : l'échéancier des prêts du bien, ou les relevés. */
export type CrdSource = "pret" | "releve";

export interface PropertyUpdate {
  id: string;
  property_id: string;
  date: string;
  estimated_value: number;
  /** Lu par utils/propertyEquity.ts seulement (CRD effectif à la date du relevé). */
  crd: number;
  /** Absent des serveurs et caches d'avant les prêts (= relevé). */
  crd_source?: CrdSource;
  operation_id?: string | null;
}

export interface PropertySummary {
  property_id: string;
  label: string;
  purchase_price: number;
  estimated_value: number;
  /** CRD du bien entier au jour du calcul ; lu par utils/propertyEquity.ts seulement. */
  crd: number;
  crd_source?: CrdSource;
  share: number;
  equity: number;
}

// ─── Prêts (src-tauri/src/loans.rs) ──────────────────────────────────────────

export type LoanKind = "amortissable" | "in_fine";
/** partiel : intérêts (et assurance) payés pendant le différé ; total : intérêts capitalisés. */
export type DeferralKind = "partiel" | "total";
export type InsuranceMode = "fixed" | "rate_on_crd";

/** Ce que l'utilisateur saisit d'un prêt. Taux en décimal (0,035 = 3,5 %), 0 = PTZ. */
export interface LoanFields {
  label: string;
  kind: LoanKind;
  principal: number;
  annual_rate: number;
  /** Nombre total d'échéances, différé compris. */
  duration_months: number;
  /** Déblocage des fonds. */
  start_date: string;
  first_payment_date: string;
  deferral_months: number;
  deferral_kind: DeferralKind;
}

export interface Loan extends LoanFields {
  id: string;
  property_id?: string | null;
  modified_at?: string;
}

/** Restant dû lu sur un relevé de la banque : l'échéancier est recalé à partir de sa date. */
export interface LoanAdjustment {
  id: string;
  loan_id: string;
  date: string;
  outstanding: number;
  modified_at?: string;
}

/** Une période d'assurance : assureur, date d'effet, montant fixe ou taux annuel sur le CRD. */
export interface InsuranceFields {
  start_date: string;
  label: string;
  mode: InsuranceMode;
  monthly?: number | null;
  annual_rate?: number | null;
}

export interface LoanInsurancePeriod extends InsuranceFields {
  id: string;
  loan_id: string;
  modified_at?: string;
}

/** Une échéance. `payment` = capital + intérêts (assurance à part). */
export interface Installment {
  number: number;
  date: string;
  payment: number;
  principal: number;
  interest: number;
  insurance: number;
  crd_after: number;
}

export interface LoanView {
  loan_id: string;
  /** Échéance après différé, hors assurance. */
  monthly_payment: number;
  /** Assurance de la prochaine échéance (0 une fois remboursé). */
  current_insurance: number;
  end_date: string;
  /** CRD effectif (échéancier corrigé). */
  crd_today: number;
  capital_repaid: number;
  interest_paid: number;
  insurance_paid: number;
  total_interest: number;
  total_insurance: number;
  /** Intérêts + assurance sur toute la durée. */
  total_cost: number;
  schedule: Installment[];
}

/** Un prêt tel que /api/all le rend : saisi, et calculé au jour du tableau de bord. */
export interface DashboardLoan {
  loan: Loan;
  adjustments: LoanAdjustment[];
  insurance_periods: LoanInsurancePeriod[];
  view: LoanView;
}

export interface LoanTarget {
  profile_id: string;
  property_id: string;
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
  /** Ligne sans cotation, valorisée à son dernier cours saisi : le jour de ce cours. */
  manual_price_date?: string;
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
  /** Écart à l'allocation cible (allocation.rs, lot D) ; null sans cible. */
  rebalance?: Rebalance | null;
}

/** Part visée d'une classe, en % du patrimoine financier classé. */
export interface AllocationTarget {
  asset_class: AssetClass;
  pct: number;
}

export interface RebalanceRow {
  asset_class: AssetClass;
  amount: number;
  /** Part actuelle de la base, en %. */
  pct: number;
  /** Part visée, en % (0 : détenue sans cible). */
  target_pct: number;
  /** Montant − cible : négatif sous la cible. */
  gap: number;
  /** Impôt d'une vente de l'excédent, au moins cher (PFU sur les plus-values de CTO et crypto). */
  sale_tax: number;
}

export interface Rebalance {
  /** Patrimoine financier classé : hors immobilier et hors « à classer ». */
  base: number;
  rows: RebalanceRow[];
  sale_tax: number;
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
  /** 70 ans ou plus cette année : versements non déductibles. Absent des serveurs d'avant. */
  closed?: boolean;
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
  /** Année des versements que plafonne `ceiling_amount` ; absente : 2026. */
  ceiling_year?: number | null;
  /** Couple « en couple » : enfants rattachés à ce déclarant (ses parts). */
  children?: number | null;
  /** Moins-values en report au 1er janvier de `loss_carry_year` (avis d'impôt). */
  loss_carry?: number | null;
  loss_carry_year?: number | null;
}

/** Mariés ou pacsés : imposition commune. En couple : un foyer fiscal chacun
 *  (src-tauri/src/foyer_fiscal.rs). */
export type CoupleStatus = "married" | "cohabiting";

export interface Household {
  id: string;
  label: string;
  parts: number;
  declarants: Declarant[];
  mutualize_ceilings?: boolean;
  /** Enfants à charge ; absent = jamais saisi (foyer d'avant : se déduit des parts). */
  children?: number | null;
  /** Absent : mariés ou pacsés. */
  status?: CoupleStatus;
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
  /** Cases PER de la déclaration de printemps (revenus de l'an passé). Absent des serveurs d'avant. */
  declaration?: PerDeclaration;
}

/** Déclaration de printemps : versements PER déductibles de `income_year`,
 *  dans l'ordre des déclarants (6NS, 6NT, 6NU), et 6QR quand elle sert. */
export interface PerDeclaration {
  income_year: number;
  per_declarant: { profile_id: string; deductible: number }[];
  mutualize: boolean;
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
  /** "read" (lien de partage) ou "agent" (jeton MCP) ; absent = "read". */
  kind?: "read" | "agent";
}

/** Un import de relevé par l'agent (journal d'imports). */
export interface ImportRecord {
  id: string;
  account_id: string;
  source: string;
  period_from: string;
  period_to: string;
  key: string;
  created_at: string;
  added: string[];
  corrected: { operation_id: string }[];
  confirmed: unknown[];
  summary: string;
  undone_at?: string | null;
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
  /** Prêts (format 3), avec leur échéancier. Absent des caches et serveurs antérieurs. */
  loans?: DashboardLoan[];
  /** Versements programmés (format 4). Absent des caches et serveurs antérieurs. */
  plans?: RecurringPlan[];
  /** Échéances à confirmer, par date, avec leur proposition. */
  due_occurrences?: DueOccurrence[];
  /** Zones géographiques saisies, par ticker (format 5) ; un ticker absent suit
   *  la table par défaut (utils/tickerGeo). Absent des caches et serveurs antérieurs. */
  ticker_zones?: Record<string, ZoneWeight[]>;
  /** Abonnements de consommation (format 8). Absent des caches et serveurs antérieurs. */
  subscriptions?: Subscription[];
  /** Projets (format 9). Absent des caches et serveurs antérieurs. */
  projects?: Project[];
  /** Réserve de précaution du profil (format 9) ; somme des profils en foyer. */
  project_reserve?: number;
  /** Projet épinglé du profil (format 12). */
  pinned_project?: ProjectPin | null;
  /** Argent mis de côté par ce profil, sur ses comptes (format 10). */
  project_parts?: ProjectPart[];
  /** Titres suivis dans Marchés (format 11), dans l'ordre d'ajout. */
  watchlist?: WatchItem[];
  /** Alertes de prix (format 11), une par titre. */
  price_alerts?: PriceAlert[];
  /** Cours des titres suivis et sous alerte. */
  market_quotes?: Record<string, MarketQuote>;
}

// ─── Marchés (src-tauri/src/storage/market_ops.rs, candles.rs) ──────────────

/** Titre suivi ; `added_at` « AAAA-MM-JJ » : « Depuis le suivi » part de là. */
export interface WatchItem {
  ticker: string;
  label: string;
  added_at: string;
  modified_at: string;
}

export interface PriceAlert {
  ticker: string;
  direction: "below" | "above";
  price: number;
  modified_at: string;
}

export interface MarketQuote {
  price: number;
  change_pct: number;
  currency: string;
  updated_at: string;
}

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CandleSeries {
  ticker: string;
  /** Devise de cotation ; vide si inconnue. */
  currency: string;
  candles: Candle[];
}

// ─── Projets (src-tauri/src/storage/project_ops.rs) ──────────────────────────

/** Une somme à réunir (une montre, un voyage, un apport), avec une date
 *  facultative. L'argent est mis de côté par compte (`ProjectPart`). */
export type ProjectKind = "other" | "property" | "net_worth";

/** Crédit d'un projet : exactement un de `payment` / `principal` est renseigné. */
export interface LoanTerms { rate: number; months: number; payment: number | null; principal: number | null }

/** Un bien du patrimoine (celui qu'un projet revend). */
export interface PropertyRef { profile_id: string; property_id: string }

/** Projet épinglé ; `project_profile_id` nul = son propre projet. */
export interface ProjectPin { project_profile_id: string | null; project_id: string }

export interface Project {
  id: string;
  label: string;
  /** Montant à réunir, net d'impôt ; `null` : pas de prix (bien à date). */
  amount: number | null;
  /** Absent = « other ». */
  kind?: ProjectKind;
  notary_rate?: number | null;
  loan?: LoanTerms | null;
  sale?: PropertyRef | null;
  /** « AAAA-MM » ; `null` : sans date. */
  month: string | null;
  /** Projet du foyer : visible dans la vue perso de chacun. */
  shared: boolean;
  /** Reste dans le patrimoine plutôt que dépensé. */
  keeps_value: boolean;
  status: "active" | "done";
  /** « AAAA-MM-JJ » : réponse à « C'est fait ? ». */
  done_at: string | null;
  modified_at: string;
}

/** Ce que l'utilisateur saisit (`POST` et `PUT /api/projects/{profile}`). */
export interface ProjectFields {
  label: string;
  amount: number | null;
  kind: ProjectKind;
  notary_rate: number | null;
  loan: LoanTerms | null;
  sale: PropertyRef | null;
  month: string | null;
  shared: boolean;
  keeps_value: boolean;
}

/** Argent mis de côté sur un compte du profil pour un projet (le sien, ou un
 *  projet commun stocké chez l'autre : `project_profile_id`). Part prévue =
 *  `base_amount` + `monthly` × mois depuis `base_month` jusqu'à la dernière
 *  saisie du compte. */
export interface ProjectPart {
  project_profile_id: string;
  project_id: string;
  account_id: string;
  base_amount: number;
  /** « AAAA-MM ». */
  base_month: string;
  monthly: number;
  modified_at: string;
}

/** Une part saisie (`PUT /api/project-parts/...`). */
export interface ProjectPartFields {
  account_id: string;
  base_amount: number;
  base_month: string;
  monthly: number;
}

/** Réponse à « C'est fait ? » : dépensé (un retrait par compte, chez son
 *  titulaire) ou conservé. */
export interface FinishProjectRequest {
  spent: boolean;
  date: string;
  withdrawals: { profile_id: string; account_id: string; amount: number }[];
}

// ─── Abonnements de consommation (src-tauri/src/storage/subscription_ops.rs) ─

/** Saisi une fois pour en voir le coût. `debit_date` : un jour de prélèvement,
 *  qui donne le jour du mois (et le mois, s'il n'est pas mensuel). */
export interface Subscription {
  id: string;
  label: string;
  /** Montant d'un prélèvement. */
  amount: number;
  /** Un prélèvement tous les 1, 2, 3, 6 ou 12 mois. */
  every_months: number;
  debit_date: string;
  /** Payé à deux (compte joint). */
  shared: boolean;
  modified_at: string;
}

/** Ce que l'utilisateur saisit (`POST` et `PUT /api/subscriptions/{profile}`). */
export interface SubscriptionFields {
  label: string;
  amount: number;
  every_months: number;
  debit_date: string;
  shared: boolean;
}

// ─── Versements programmés (src-tauri/src/plans.rs) ──────────────────────────

export type PlanKind = "deposit" | "buy";

/** `preset` : un préréglage de src/rules/broker_fees.json (son barème fait
 *  foi) ; sinon frais = max(min, fixed + pct × montant), pct en décimal. */
export interface FeeModel {
  preset?: string;
  fixed: number;
  pct: number;
  min: number;
}

export interface RecurringPlan {
  id: string;
  account_id: string;
  kind: PlanKind;
  amount: number;
  /** 1–28, ou 0 = dernier jour du mois. */
  day_of_month: number;
  /** Une échéance tous les 1, 2, 3, 6 ou 12 mois (absent : chaque mois). */
  every_months?: number;
  start_date: string;
  end_date?: string;
  paused: boolean;
  position_id?: string;
  fees: FeeModel;
  label: string;
  modified_at: string;
}

export interface PlanOccurrence {
  plan_id: string;
  date: string;
  status: "confirmed" | "skipped";
  operation_id?: string;
}

export interface PlanProposal {
  position_id?: string;
  /** null : cours inconnu (à saisir), ou versement. */
  price: number | null;
  price_date: string | null;
  /** null : cours inconnu ; 0 : versement seul. */
  shares: number | null;
  fees: number;
  cost: number;
  remainder: number;
}

/** Ce qui contient déjà une échéance passée : un relevé du compte, ou le début
 *  de l'historique des parts (absent : ligne sans historique). */
export interface DueCoverage {
  kind: "statement" | "shares_history";
  date?: string;
}

export interface DueOccurrence {
  plan_id: string;
  account_id: string;
  kind: PlanKind;
  date: string;
  amount: number;
  proposal: PlanProposal;
  /** Déjà comptée : à passer, pas à confirmer. */
  covered_by?: DueCoverage;
  /** Un relevé du compte le même jour : confirmer peut compter deux fois. */
  statement_same_day?: boolean;
}

/** Ce que l'utilisateur saisit d'un plan (`POST` et `PUT /api/plans/{profile}`). */
export interface PlanFields {
  account_id: string;
  kind: PlanKind;
  amount: number;
  day_of_month: number;
  /** 1, 2, 3, 6 ou 12 ; absent : chaque mois. */
  every_months?: number;
  start_date: string;
  end_date?: string | null;
  paused?: boolean;
  position_id?: string | null;
  fees: FeeModel;
  label?: string;
}

/** Ce que l'utilisateur corrige avant de confirmer un achat. */
export interface PlanOverrides {
  price?: number;
  shares?: number;
  fees?: number;
}

/** Une échéance de « Tout confirmer » ; `profile_id` absent : le profil de la requête. */
export interface ConfirmItem {
  profile_id?: string;
  plan_id: string;
  date: string;
  overrides?: PlanOverrides;
}

/** Une échéance confirmée et son opération ; des intérêts de fin d'année
 *  (« Tout confirmer ») n'ont que leur opération. */
export interface ConfirmedOccurrence {
  occurrence?: PlanOccurrence;
  operation: OperationRecord;
}

/** Intérêts d'un livret réglementé pour l'année `year`, écrits au 31/12 (S2). */
export interface InterestItem {
  profile_id?: string;
  account_id: string;
  year: number;
  amount: number;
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
  | "fee"
  | "position_fix"
  | "property_valuation";

export interface ReleveLine {
  position_id: string;
  shares: number;
  avg_cost?: number;
  /** Cours saisi d'une ligne sans cotation, gardé au jour du relevé. */
  price?: number;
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
      /** Frais de l'ordre : réglés avec lui, comptés dans le PRU. */
      fees?: number;
      /** Versement préalable déduit (PER). */
      deductible?: boolean;
    }
  | { kind: "sell"; account_id: string; date: string; position_id: string; shares: number; price: number; fees?: number }
  | { kind: "fee"; account_id: string; date: string; amount: number }
  | { kind: "position_fix"; position_id: string; shares: number; avg_cost: number; asset_class?: AssetClass }
  | { kind: "property_valuation"; date: string; estimated_value: number; crd?: number; targets: ValuationTarget[] };

/** Ce qu'une opération a changé (pour l'annuler) ; le front lit ses saisies et ses parts. */
export type OpEffect =
  | { type: "entry"; entry_id: string }
  | { type: "position_created"; position_id: string }
  | { type: "shares"; position_id: string; date: string; delta: number; row_created: boolean }
  | { type: "avg_cost"; position_id: string; before: number; after: number; basis: number; shares?: number }
  | { type: "asset_class"; position_id: string; before: AssetClass | null }
  | { type: "total_deposits"; account_id: string; delta: number }
  | { type: "property_update"; profile_id: string; update_id: string; replaced?: ReplacedStatement[] }
  | { type: "manual_quote"; ticker: string; date: string; price: number; before?: number };

/** Relevé du même jour remplacé par un relevé de bien, et son rang : rendu à l'annulation. */
export interface ReplacedStatement {
  index: number;
  update: PropertyUpdate;
}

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
