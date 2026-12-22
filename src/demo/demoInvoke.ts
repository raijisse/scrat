import type { CommandMap, WebCommand } from "../command-map";
import type {
  Account, ConfirmedOccurrence, DailyPoint, DashboardData, DividendReceived, DueOccurrence, Entry, Household, InsuranceFields, Loan, LoanAdjustment,
  LoanFields, LoanInsurancePeriod, LoanTarget, Op, OpEffect, OperationRecord, PlanFields, PlanOccurrence, PlanOverrides, Portfolio,
  PortfolioLine, Position, Profile, Property, PropertyFacts, PropertyOwner, PropertyUsage, PropertySeen, PropertyUpdate, RecurringPlan, ReplacedStatement,
  SearchResult, ShareLink, SimResult, Project, ProjectFields, ProjectPart, ProjectPartFields, Subscription, SubscriptionFields,
  WatchItem, PriceAlert, MarketQuote,
} from "../types";
import { DEMO_PRICES, quoteOf, syntheticCandles } from "./market";
import { ApiError } from "../api-error";
import { todayLocalIso } from "../utils/dates";
import { coverageStart, lastAnchorDate, round2, round6, statementDays } from "../utils/operations";
import { loanView, validateAdjustment, validateInsurance, validateLoan } from "../utils/loans";
import { coveredBy, dueDates, planDate, presetById, propose } from "../utils/plans";
import { crdAt, currentOf, equityCurve, hasLoans, loansOf, type EquityData } from "../utils/propertyEquity";
import { normalizeLabel } from "../utils/mergeProfiles";
import { exitTaxes, propertyExitTax, totalExitTax } from "../utils/exitTax";
import { ownersError } from "../utils/propertyOwners";
import { asIsin } from "../utils/isin";
import { choosePace, respot } from "./demoPace";
import { demoRebalance } from "./demoRebalance";
import { demoSimulate, demoTaxes } from "./demoTax";

/**
 * Backend de la démo publique : le même contrat que web-invoke.ts, servi en
 * mémoire à partir de réponses get_all_data figées (foyer fictif).
 *
 * Lectures : copies des données. Écritures : appliquées en mémoire pour que
 * l'interface réagisse (relevé, objectif, compte, position, bien, prêt, foyer),
 * sans refaire les calculs du serveur : soldes, patrimoine et courbes bougent
 * de l'écart saisi, les indicateurs dérivés (rendements, projections, fiscalité)
 * restent ceux du jeu de données. Les prêts, eux, sont calculés comme par le
 * serveur (utils/loans.ts). Rien ne sort de la page, rien n'est gardé.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

/** Une fonction par commande du front : en oublier une ne compile pas. */
/** ISIN des lignes de démo (réponse de `get_isin`, sans réseau). */
const DEMO_ISINS: Record<string, string> = {
  "CW8.PA": "LU1681043599", "PAEEM.PA": "FR0013412020", "AI.PA": "FR0000120073",
  "VWCE.DE": "IE00BK5BQT80", "MC.PA": "FR0000121014",
};

/** Fonds d'assurance-vie que la recherche de la démo connaît (lot F), avec le
 *  ticker que Yahoo leur donne et un cours figé : un vrai ISIN d'UC courante
 *  se cherche, se choisit et se valorise seul. Carmignac Investissement A
 *  (FR0010148981), lui, n'est pas trouvé par son ISIN chez Yahoo : il devient
 *  une ligne sans cotation, au cours saisi. */
const DEMO_FUNDS: (SearchResult & { isin: string; price: number })[] = [
  { symbol: "Y9U6.F", name: "Carmignac Patrimoine A EUR Acc", exchange: "FRA", quote_type: "MUTUALFUND", isin: "FR0010135103", price: 820.4 },
  { symbol: "0P0000TO0A.F", name: "Comgest Monde I", exchange: "FRA", quote_type: "MUTUALFUND", isin: "FR0011007251", price: 38.04 },
];

/** Cours saisis des lignes sans cotation, gardés avec les données du profil
 *  (copiés et restaurés avec elles, comme manual_quotes côté serveur). */
type TypedQuotes = Record<string, Record<string, number>>;
const typedOf = (d: DashboardData): TypedQuotes => ((d as DashboardData & { typed_quotes?: TypedQuotes }).typed_quotes ??= {});
function lastTyped(d: DashboardData, ticker: string): { date: string; price: number } | null {
  const book = typedOf(d)[ticker];
  const date = book ? Object.keys(book).sort().pop() : undefined;
  return date ? { date, price: book![date] } : null;
}

type Handlers = { [C in WebCommand]: (args: CommandMap[C]) => unknown };

export interface DemoSeed {
  profiles: Profile[];
  data: Record<string, DashboardData>;
  /** Prêts fictifs posés au démarrage, comme saisis (bien commun : une copie par profil). */
  loans?: DemoLoan[];
  /** Versements programmés posés au démarrage. */
  plans?: DemoPlan[];
  /** Biens fictifs ajoutés au démarrage, avec leurs relevés (une copie par propriétaire). */
  properties?: DemoProperty[];
  /** Dividendes estimés ajoutés au démarrage (brut, comme le serveur) ; rendus une fois leur date passée. */
  dividends?: (DividendReceived & { profile_id: string })[];
  /** Abonnements de consommation posés au démarrage, dans le profil qui les a saisis. */
  subscriptions?: DemoSubscription[];
  /** Projets posés au démarrage, dans le profil qui les a saisis. */
  projects?: DemoProject[];
  /** Projet épinglé de chaque profil au démarrage. */
  pins?: Record<string, { project_profile_id: string | null; project_id: string }>;
  /** Réserve de précaution de chaque profil. */
  reserves?: Record<string, number>;
  /** Titres suivis et alertes de prix au démarrage (Marchés). */
  watchlist?: (WatchItem & { profile_id: string })[];
  price_alerts?: (PriceAlert & { profile_id: string })[];
  /** Argent mis de côté au démarrage, dans le profil titulaire du compte. */
  project_parts?: (ProjectPartFields & { profile_id: string; project_profile_id: string; project_id: string })[];
}

export interface DemoProject {
  profile_id: string;
  id: string;
  fields: ProjectFields;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Comme project_ops.rs : nom saisi, montant au centime et positif, mois
 *  « AAAA-MM » ou aucun ; argent conservé par défaut. */
function projectFrom(fields: ProjectFields, id: string): Project {
  const label = fields.label.trim();
  if (!label) throw invalid("Nom du projet manquant");
  // `char::is_control` de Rust : U+0000 à U+001F et U+007F à U+009F.
  const control = [...label].some((c) => c.codePointAt(0)! < 0x20 || (c.codePointAt(0)! >= 0x7f && c.codePointAt(0)! <= 0x9f));
  if ([...label].length > 80 || control) throw invalid("Nom du projet trop long ou illisible");
  const kind = fields.kind ?? "other";
  let amount: number | null = null;
  if (fields.amount !== null && fields.amount !== undefined) {
    amount = round2(fields.amount);
    if (!Number.isFinite(fields.amount) || amount <= 0) throw invalid("Le montant doit être positif");
  }
  const month = fields.month ?? null;
  if (month !== null && !MONTH.test(month)) throw invalid("Mois du projet : AAAA-MM");
  let loan = fields.loan ?? null;
  const sale = fields.sale ?? null;
  let notary_rate: number | null = fields.notary_rate ?? null;
  if (kind === "property") {
    if (amount === null && month === null) throw invalid("Un bien demande un prix ou un mois");
    notary_rate ??= 0.075;
    if (!Number.isFinite(notary_rate) || notary_rate < 0 || notary_rate > 0.2) throw invalid("Frais de notaire entre 0 et 20 %");
  } else {
    if (amount === null) throw invalid("Le montant est obligatoire");
    if (notary_rate !== null) throw invalid("Frais de notaire : réservés à un bien");
    if (loan !== null || sale !== null) throw invalid("Crédit et revente : réservés à un bien");
  }
  if (loan !== null) {
    if (!Number.isInteger(loan.months) || loan.months < 1 || loan.months > 420) throw invalid("Durée du crédit : 1 à 420 mois");
    if (!Number.isFinite(loan.rate) || loan.rate < 0 || loan.rate > 0.2) throw invalid("Taux du crédit entre 0 et 20 %");
    const given = [loan.payment, loan.principal].filter((x) => x !== null && x !== undefined);
    // Au centime, comme le serveur : 0,001 € n'est pas positif.
    const cents = (x: number | null | undefined) => (x === null || x === undefined ? null : round2(x));
    if (given.length !== 1 || !((cents(given[0]) as number) > 0)) throw invalid("Crédit : une mensualité ou un montant, positif");
    loan = { rate: loan.rate, months: loan.months, payment: cents(loan.payment), principal: cents(loan.principal) };
  }
  return {
    id, label, amount, kind, notary_rate, loan, sale, month, shared: fields.shared ?? false, keeps_value: fields.keeps_value ?? true,
    status: "active", done_at: null, modified_at: new Date().toISOString(),
  };
}

/** Comme project_ops.rs::set_project_parts : montants au centime, positifs
 *  ou nuls, mois « AAAA-MM », un compte une fois ; une part 0 / 0 n'est pas gardée. */
function partsFrom(parts: ProjectPartFields[], projectProfileId: string, projectId: string): ProjectPart[] {
  const seen = new Set<string>();
  const out: ProjectPart[] = [];
  for (const p of parts) {
    if (seen.has(p.account_id)) throw invalid("Un compte apparaît deux fois");
    seen.add(p.account_id);
    const base = round2(p.base_amount);
    const monthly = round2(p.monthly);
    if (!Number.isFinite(p.base_amount) || base < 0) throw invalid("Montant mis de côté : positif ou nul");
    if (!Number.isFinite(p.monthly) || monthly < 0) throw invalid("Mise de côté mensuelle : positive ou nulle");
    if (!MONTH.test(p.base_month)) throw invalid("Mois de départ : AAAA-MM");
    if (base === 0 && monthly === 0) continue;
    out.push({
      project_profile_id: projectProfileId, project_id: projectId, account_id: p.account_id,
      base_amount: base, base_month: p.base_month, monthly, modified_at: new Date().toISOString(),
    });
  }
  return out;
}

export interface DemoSubscription {
  profile_id: string;
  id: string;
  fields: SubscriptionFields;
}

const CADENCES = [1, 2, 3, 6, 12];

/** Comme subscription_ops.rs : nom saisi, montant au centime et positif, rythme connu. */
function subscriptionFrom(fields: SubscriptionFields, id: string): Subscription {
  const label = fields.label.trim();
  if (!label) throw invalid("Nom de l'abonnement manquant");
  if ([...label].length > 80) throw invalid("Nom de l'abonnement trop long ou illisible");
  const amount = round2(fields.amount);
  if (!Number.isFinite(fields.amount) || amount <= 0) throw invalid("Le montant doit être positif");
  const every_months = fields.every_months ?? 1;
  if (!CADENCES.includes(every_months)) throw invalid("Rythme : tous les 1, 2, 3, 6 ou 12 mois");
  return {
    id, label, amount, every_months, debit_date: fields.debit_date, shared: fields.shared ?? false,
    modified_at: new Date().toISOString(),
  };
}

/** Sans `start_date`, le plan part de sa dernière date passée : une échéance due à l'ouverture. */
export interface DemoPlan {
  profile_id: string;
  id: string;
  fields: Omit<PlanFields, "start_date"> & { start_date?: string };
}

export interface DemoProperty {
  id: string;
  label: string;
  purchase_price: number;
  share: number;
  purchase_date?: string;
  usage?: PropertyUsage;
  owners: string[];
  statements: { date: string; estimated_value: number; crd: number }[];
}

export interface DemoLoan {
  id: string;
  loan: LoanFields;
  targets: LoanTarget[];
  insurance: (InsuranceFields & { id: string })[];
}

export interface DemoOptions {
  /** Date du jour (AAAA-MM-JJ) ; injectée par les tests. */
  today?: () => string;
}

export const DEMO_RESTORE_REFUSED = "Restauration indisponible dans la démo : rien n'y est enregistré.";

const clone = <T,>(x: T): T => structuredClone(x);

/** Dernière saisie du compte au soir de `until` ; à date égale, la dernière
 *  insérée (règle du serveur, de lastCash et de expected_cash). */
function latestEntry(entries: Entry[], accountId: string, until?: string): Entry | undefined {
  let best: Entry | undefined;
  for (const e of entries) {
    if (e.account_id !== accountId || (until != null && e.date > until)) continue;
    if (!best || e.date >= best.date) best = e;
  }
  return best;
}

/** Solde hors titres : dernier relevé, sinon solde d'ouverture. */
function cashOf(d: DashboardData, accountId: string): number {
  return latestEntry(d.entries, accountId)?.balance ?? d.accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}

/** Décale une courbe à partir d'une date (modèle « step-hold » du serveur). */
function shiftSeries(series: DailyPoint[], from: string, delta: number): void {
  let touched = false;
  for (const p of series) {
    if (p.date >= from) {
      p.total += delta;
      touched = true;
    }
  }
  if (!touched) series.push({ date: from, total: (series.length ? series[series.length - 1].total : 0) + delta });
}

function bumpEnvelope(d: DashboardData, accountId: string, basis: "balance" | "deposits", delta: number): void {
  const s = d.envelope_summaries?.find((x) => x.account_id === accountId && x.basis === basis);
  if (!delta || !s || s.plafond == null || s.plafond <= 0) return;
  s.basis_amount += delta;
  s.remaining = Math.max(0, s.plafond - s.basis_amount);
  const raw = (s.basis_amount / s.plafond) * 100;
  s.pct = Math.min(100, Math.max(0, raw));
  s.near_limit = raw >= 90;
}

/** Un compte vaut `delta` de plus à partir de `from` : solde, patrimoine, courbes. */
function shiftAccount(d: DashboardData, accountId: string, from: string, delta: number): void {
  if (!delta) return;
  const proj = d.projection.per_account.find((p) => p.account_id === accountId);
  if (proj) proj.current_balance += delta;
  d.projection.total_current += delta;
  d.net_worth.total_savings += delta;
  d.net_worth.total += delta;
  shiftSeries(d.history, from, delta);
  shiftSeries((d.account_history[accountId] ??= []), from, delta);
  bumpEnvelope(d, accountId, "balance", delta);
}

/** Valeur d'une courbe à une date (dernier point connu). */
function valueAt(series: DailyPoint[], date: string): number {
  let v = 0;
  for (const p of series) {
    if (p.date > date) break;
    v = p.total;
  }
  return v;
}

function emptyPortfolio(): Portfolio {
  return { lines: [], total_cost: 0, total_value: 0, total_gain: 0, total_gain_pct: 0 };
}

function recomputePortfolio(pf: Portfolio): void {
  pf.total_cost = pf.lines.reduce((t, l) => t + l.position.shares * l.position.avg_cost, 0);
  // Sans cours : au prix de revient, comme le serveur.
  pf.total_value = pf.lines.reduce((t, l) => t + (l.market_value ?? l.position.shares * l.position.avg_cost), 0);
  pf.total_gain = pf.total_value - pf.total_cost;
  pf.total_gain_pct = pf.total_cost > 0 ? (pf.total_gain / pf.total_cost) * 100 : 0;
}

function priceLine(position: Position, price: number, changePct: number | null): PortfolioLine {
  const mv = position.shares * price;
  const cost = position.shares * position.avg_cost;
  return {
    position,
    current_price: price,
    change_pct: changePct,
    market_value: mv,
    unrealized_gain: mv - cost,
    unrealized_gain_pct: cost > 0 ? ((mv - cost) / cost) * 100 : null,
  };
}

function emptyDashboard(currency = "EUR"): DashboardData {
  return {
    accounts: [], entries: [],
    projection: { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
    snapshots: [], properties: [],
    net_worth: { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
    ultimate_target: null, projection_interest_enabled: false, projection_interest_rate: 0.03,
    currency, badges: {}, positions: [], portfolios: {}, property_updates: [], portfolio_snapshots: {},
    envelope_summaries: [], allocation: { slices: [], unclassified: [], total: 0 },
    tax_savings: [], households: [], ceiling_status: [], maturities: [],
    history: [], account_history: {}, account_returns: {},
    period_perf: { m1: null, m3: null, y1: null, ytd: null, all: null },
    dividends_received: [], operations: [], loans: [],
  };
}

/** Champs « stockés » d'un profil, au format d'une sauvegarde Scrat (format 3 :
 *  un relevé garde le CRD saisi, aucun sous un prêt). */
function rawProfileData(d: DashboardData, year: number, typed: (u: PropertyUpdate) => number | null, occurrences: PlanOccurrence[]) {
  const loans = d.loans ?? [];
  return {
    schema_version: 4,
    accounts: d.accounts,
    entries: d.entries,
    properties: d.properties,
    property_updates: d.property_updates.map(({ crd_source: _source, ...u }) => ({ ...u, crd: typed(u) })),
    loans: loans.map((l) => l.loan),
    loan_adjustments: loans.flatMap((l) => l.adjustments),
    loan_insurance_periods: loans.flatMap((l) => l.insurance_periods),
    objective_deadline: `${year}-12-31`,
    badges: d.badges,
    ultimate_target: d.ultimate_target,
    currency: d.currency,
    positions: d.positions,
    portfolio_snapshots: d.portfolio_snapshots,
    projection_interest_enabled: d.projection_interest_enabled ?? false,
    projection_interest_rate: d.projection_interest_rate ?? 0.03,
    operations: d.operations ?? [],
    plans: d.plans ?? [],
    plan_occurrences: occurrences,
  };
}

function quoteType(ticker: string): string {
  if (/-(EUR|USD)$/.test(ticker)) return "CRYPTOCURRENCY";
  return "EQUITY";
}

function exchangeOf(ticker: string): string {
  if (ticker.endsWith(".PA")) return "PAR";
  if (ticker.endsWith(".DE")) return "GER";
  if (/-(EUR|USD)$/.test(ticker)) return "CCC";
  return "";
}

const frDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const invalid = (msg: string) => new ApiError(400, msg);
const conflict = (msg: string) => new ApiError(409, msg);

/** Le compte que vise une opération (espèces ou lignes). */
function accountOfOp(d: DashboardData, op: Op): string | null {
  if (op.kind === "property_valuation") return null;
  if (op.kind === "position_fix") return d.positions.find((p) => p.id === op.position_id)?.account_id ?? null;
  return op.account_id;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Ce que rendra `heir` une fois `gone` annulé : ses relevés sans `gone`, plus
 *  ceux que `gone` avait remplacés, chacun à son rang (operations.rs::hand_over). */
function handedOver(heir: ReplacedStatement[], gone: string, goneReplaced: ReplacedStatement[]): ReplacedStatement[] {
  const k = heir.findIndex((r) => r.update.id === gone);
  if (k < 0) return heir;
  const at = heir[k].index;
  const kept = heir
    .filter((_, i) => i !== k)
    .map((r) => {
      let index = r.index > at ? r.index - 1 : r.index;
      for (const g of goneReplaced) if (g.index <= index) index += 1;
      return { index, update: r.update };
    });
  return [...kept, ...goneReplaced.map(clone)].sort((x, y) => x.index - y.index);
}

export function createDemoInvoke(seed: DemoSeed, opts: DemoOptions = {}): InvokeFn {
  const today = opts.today ?? todayLocalIso;
  const profiles: Profile[] = clone(seed.profiles);
  const data: Record<string, DashboardData> = clone(seed.data);
  // Règle des mois hors rythme (lot D) : recalculée sur la fenêtre des fixtures.
  for (const d of Object.values(data)) {
    for (const p of d.projection?.per_account ?? []) respot(p, d.entries ?? []);
  }
  let households: Household[] = clone(Object.values(seed.data)[0]?.households ?? []);
  let shares: ShareLink[] = [];
  const seenInsights: Record<string, Record<string, string>> = {};
  let current = profiles[0]?.id ?? "";
  let seq = 0;
  const newId = () => `demo-${Date.now().toString(36)}-${++seq}`;
  let lastStamp = 0;
  /** Strictement croissant : une écriture de bien périme les fiches ouvertes avant elle. */
  const stamp = () => new Date((lastStamp = Math.max(Date.now(), lastStamp + 1))).toISOString();
  /** CRD saisi de chaque relevé (`profil|relevé`) ; null : saisi sous un prêt, sans CRD. */
  const typedCrd = new Map<string, number | null>();
  /** Échéances enregistrées (confirmées ou passées), par profil. */
  let occurrences: Record<string, PlanOccurrence[]> = {};
  const crdKey = (pid: string, updateId: string) => `${pid}|${updateId}`;

  function profileData(id: string): DashboardData {
    const d = data[id];
    if (!d) throw new Error(`Profil inconnu : « ${id} »`);
    return d;
  }
  const cur = () => profileData(current);

  function accountOf(d: DashboardData, accountId: string): Account {
    const a = d.accounts.find((x) => x.id === accountId);
    if (!a) throw new Error(`Compte inconnu : « ${accountId} »`);
    return a;
  }

  /** Cours figé d'un titre, cherché dans tous les portefeuilles de la démo. */
  function knownPrice(ticker: string): { price: number; change: number | null } | null {
    for (const d of Object.values(data)) {
      for (const pf of Object.values(d.portfolios ?? {})) {
        // Un cours saisi n'est pas une cotation.
        const l = pf.lines.find((x) => x.position.ticker === ticker && x.current_price != null && !x.manual_price_date);
        if (l) return { price: l.current_price!, change: l.change_pct };
      }
    }
    const fund = DEMO_FUNDS.find((f) => f.symbol === ticker);
    return fund ? { price: fund.price, change: 0 } : null;
  }

  function addEntry(d: DashboardData, e: Omit<Entry, "id" | "modified_at">): Entry {
    const account = accountOf(d, e.account_id);
    const before = cashOf(d, e.account_id);
    const entry: Entry = { id: newId(), ...e, modified_at: stamp() };
    d.entries.push(entry);
    if (e.contribution > 0 && account.total_deposits != null) account.total_deposits += e.contribution;
    bumpEnvelope(d, e.account_id, "deposits", e.contribution);
    shiftAccount(d, e.account_id, e.date, cashOf(d, e.account_id) - before);
    return entry;
  }

  /** Remplace la ligne d'une position (ou la retire) et répercute l'écart de valeur. */
  function repricePosition(d: DashboardData, position: Position, remove = false): void {
    const pf = (d.portfolios[position.account_id] ??= emptyPortfolio());
    const idx = pf.lines.findIndex((l) => l.position.id === position.id);
    const old = idx >= 0 ? pf.lines[idx] : null;
    const oldValue = old?.market_value ?? 0;
    if (remove) {
      if (idx >= 0) pf.lines.splice(idx, 1);
    } else {
      const typed = lastTyped(d, position.ticker);
      const quoted = old?.current_price != null && !old.manual_price_date ? { price: old.current_price, change: old.change_pct } : knownPrice(position.ticker);
      // Ligne sans cotation (un ISIN que rien ne cote) : son dernier cours
      // saisi, sinon aucun cours (valorisée au PRU), comme le serveur.
      const line = quoted
        ? priceLine(position, quoted.price, quoted.change)
        : typed
          ? { ...priceLine(position, typed.price, null), manual_price_date: typed.date }
          : asIsin(position.ticker) === position.ticker
            ? { position, current_price: null, change_pct: null, market_value: null, unrealized_gain: null, unrealized_gain_pct: null }
            : priceLine(position, position.avg_cost, null);
      if (idx >= 0) pf.lines[idx] = line;
      else pf.lines.push(line);
    }
    recomputePortfolio(pf);
    const newValue = remove ? 0 : pf.lines.find((l) => l.position.id === position.id)?.market_value ?? 0;
    shiftAccount(d, position.account_id, today(), newValue - oldValue);
  }

  function findPosition(d: DashboardData, positionId: string): Position | undefined {
    return d.positions.find((p) => p.id === positionId);
  }

  function retarget(d: DashboardData): void {
    for (const p of d.projection.per_account) {
      const a = d.accounts.find((x) => x.id === p.account_id);
      if (a) p.target = a.target;
    }
    d.projection.total_target = d.projection.per_account.reduce((t, p) => t + p.target, 0);
  }

  // --- opérations : les règles de storage::operations, en plus simple (pas
  // de restitution au bit près ; PRU remis tel quel s'il n'a pas bougé depuis).

  /** Espèces au soir du jour `date`. */
  function cashAt(d: DashboardData, accountId: string, date: string): number {
    return latestEntry(d.entries, accountId, date)?.balance ?? accountOf(d, accountId).initial_balance;
  }

  function isAnchor(d: DashboardData, e: Entry): boolean {
    const kind = e.operation_id ? d.operations?.find((o) => o.id === e.operation_id)?.kind : undefined;
    return !e.operation_id || kind == null || kind === "correction" || kind === "releve";
  }

  /** Décale les saisies calculées après (date, rang), jusqu'au prochain solde constaté. */
  function shiftLater(d: DashboardData, accountId: string, date: string, rank: number, shift: number): void {
    if (!shift) return;
    const later = d.entries
      .map((e, i) => ({ e, i }))
      .filter(({ e, i }) => e.account_id === accountId && (e.date > date || (e.date === date && i > rank)))
      .sort((a, b) => a.e.date.localeCompare(b.e.date) || a.i - b.i);
    for (const { e } of later) {
      if (isAnchor(d, e)) break;
      e.balance = round2(e.balance + shift);
      if (e.balance < -0.005) throw conflict(`Espèces négatives le ${frDay(e.date)} : vérifie les montants`);
    }
  }

  function depositsDelta(d: DashboardData, accountId: string, contribution: number): void {
    const account = accountOf(d, accountId);
    if (account.total_deposits != null) account.total_deposits = Math.max(0, account.total_deposits + contribution);
    bumpEnvelope(d, accountId, "deposits", contribution);
  }

  /** Saisie d'une opération au soir du jour `date` (après celles du jour). */
  function opEntry(
    d: DashboardData, opId: string, accountId: string, date: string, contribution: number, deductible: boolean,
    cash: { delta: number } | { balance: number },
  ): OpEffect {
    const latest = cashOf(d, accountId);
    const before = cashAt(d, accountId, date);
    const balance = round2("balance" in cash ? cash.balance : before + cash.delta);
    if (balance < -0.005) throw conflict(`Espèces insuffisantes le ${frDay(date)} : ajoute un versement`);
    shiftLater(d, accountId, date, Number.MAX_SAFE_INTEGER, balance - before);
    const entry: Entry = { id: newId(), account_id: accountId, date, contribution, balance, deductible, operation_id: opId, modified_at: stamp() };
    d.entries.push(entry);
    if (contribution > 0) depositsDelta(d, accountId, contribution);
    shiftAccount(d, accountId, date, cashOf(d, accountId) - latest);
    return { type: "entry", entry_id: entry.id };
  }

  function removeOpEntry(d: DashboardData, entryId: string): void {
    const i = d.entries.findIndex((e) => e.id === entryId);
    if (i < 0) return;
    const e = d.entries[i];
    const latest = cashOf(d, e.account_id);
    const prev = d.entries
      .map((x, j) => ({ x, j }))
      .filter(({ x, j }) => x.account_id === e.account_id && (x.date < e.date || (x.date === e.date && j < i)))
      .sort((a, b) => a.x.date.localeCompare(b.x.date) || a.j - b.j)
      .pop()?.x.balance ?? accountOf(d, e.account_id).initial_balance;
    shiftLater(d, e.account_id, e.date, i, prev - e.balance);
    d.entries.splice(i, 1);
    if (e.contribution > 0) depositsDelta(d, e.account_id, -e.contribution);
    shiftAccount(d, e.account_id, e.date, cashOf(d, e.account_id) - latest);
  }

  /** Parts de la ligne au jour `date` (sans historique : son total). */
  function sharesBase(p: Position, date: string): number {
    if (!p.shares_history?.length) return p.shares;
    let v = 0;
    for (const h of [...p.shares_history].sort((a, b) => a.date.localeCompare(b.date))) if (h.date <= date) v = h.shares;
    return v;
  }

  /** `delta` parts au jour `date` et après. */
  function changeShares(d: DashboardData, p: Position, date: string, delta: number): OpEffect {
    const hist = (p.shares_history ?? []).map((h) => ({ ...h }));
    const base = sharesBase(p, date);
    for (const h of hist) if (h.date >= date) h.shares = round6(h.shares + delta);
    const created = !hist.some((h) => h.date === date);
    if (created) hist.push({ date, shares: round6(base + delta) });
    hist.sort((a, b) => a.date.localeCompare(b.date));
    const total = round6(p.shares + delta);
    if (total < -1e-9 || hist.some((h) => h.shares < -1e-9)) throw conflict(`Parts négatives le ${frDay(date)} : vérifie les quantités`);
    p.shares_history = hist;
    p.shares = Math.max(0, total);
    repricePosition(d, p);
    return { type: "shares", position_id: p.id, date, delta, row_created: created };
  }

  function setAvg(p: Position, after: number): OpEffect {
    const before = p.avg_cost;
    p.avg_cost = after;
    return { type: "avg_cost", position_id: p.id, before, after, basis: 0 };
  }

  const blended = (s0: number, a0: number, n: number, cost: number, fallback: number) =>
    s0 + n > 1e-9 ? round6(Math.max(0, (s0 * a0 + cost) / (s0 + n))) : fallback;

  function lineOf(d: DashboardData, positionId: string, accountId: string): Position {
    const p = findPosition(d, positionId);
    if (!p) throw invalid(`Ligne inconnue : « ${positionId} »`);
    if (p.account_id !== accountId) throw invalid(`La ligne « ${p.label} » n'est pas dans ce compte`);
    return p;
  }

  function checkCoverage(d: DashboardData, accountId: string, date: string): void {
    const lines = d.positions.filter((p) => p.account_id === accountId);
    if (lines.length === 0) return;
    const start = coverageStart(lines);
    if (start && date < start) throw invalid(`Date antérieure au début de l'historique des parts du compte (le ${frDay(start)})`);
    if (!start && date < today()) throw invalid("Historique des parts incomplet : opération datée du jour seulement");
  }

  const positive = (x: number, what: string) => {
    if (!(x > 0)) throw invalid(`${what} : nombre positif attendu`);
    return x;
  };

  /** Applique `op` dans le profil `pid` sous l'id `id` et l'enregistre au journal. */
  function applyOp(pid: string, op: Op, id: string, reuseLine?: string): OperationRecord {
    const d = profileData(pid);
    if ("date" in op && op.date > today()) throw invalid(`Date dans le futur : ${frDay(op.date)}`);
    const now = stamp();
    const effects: OpEffect[] = [];
    const record = (date: string, accountId: string | null): OperationRecord =>
      ({ id, kind: op.kind, date, account_id: accountId, request: clone(op), effects, created_at: now, modified_at: now });

    if (op.kind === "property_valuation") {
      if (!op.targets.some((t) => t.profile_id === pid)) throw invalid("Le relevé doit viser un bien du profil");
      for (const t of op.targets) {
        const td = profileData(t.profile_id);
        if (!td.properties.some((x) => x.id === t.property_id)) throw invalid(`Bien inconnu : « ${t.property_id} »`);
        const { update: u, replaced } = valuate(t.profile_id, t.property_id, op.date, op.estimated_value, op.crd ?? null, id);
        effects.push({ type: "property_update", profile_id: t.profile_id, update_id: u.id, ...(replaced.length ? { replaced } : {}) });
      }
      const r = record(op.date, null);
      for (const t of op.targets) (profileData(t.profile_id).operations ??= []).push(t.profile_id === pid ? r : clone(r));
      return r;
    }

    const accountId = accountOfOp(d, op);
    if (!accountId) throw invalid("Ligne inconnue");
    accountOf(d, accountId);
    const anchor = lastAnchorDate(accountId, d.entries, d.operations ?? [], id);
    // Enregistrée d'abord : ses propres saisies de relevé comptent comme soldes constatés.
    const r = record(op.kind === "position_fix" ? today() : op.date, accountId);
    (d.operations ??= []).push(r);
    const movement = (date: string) => {
      if (anchor && date < anchor) throw invalid(`Date antérieure au dernier relevé du compte (le ${frDay(anchor)})`);
    };
    switch (op.kind) {
      case "deposit":
        movement(op.date);
        effects.push(opEntry(d, id, accountId, op.date, positive(op.amount, "Montant"), !!op.deductible, { delta: op.amount }));
        break;
      case "withdrawal":
        movement(op.date);
        effects.push(opEntry(d, id, accountId, op.date, -positive(op.amount, "Montant"), false, { delta: -op.amount }));
        break;
      case "fee":
        movement(op.date);
        effects.push(opEntry(d, id, accountId, op.date, 0, false, { delta: -positive(op.amount, "Montant") }));
        break;
      case "interest":
        movement(op.date);
        effects.push(opEntry(d, id, accountId, op.date, 0, false, { delta: positive(op.amount, "Montant") }));
        break;
      case "dividend":
        if (op.reinvest) {
          const p = lineOf(d, op.reinvest.position_id, accountId);
          checkCoverage(d, accountId, op.date);
          const n = positive(op.amount, "Montant") / positive(op.reinvest.price, "Cours");
          const [s0, a0] = [p.shares, p.avg_cost];
          effects.push(changeShares(d, p, op.date, n), setAvg(p, blended(s0, a0, n, op.amount, a0)));
          repricePosition(d, p);
        } else {
          movement(op.date);
          effects.push(opEntry(d, id, accountId, op.date, 0, false, { delta: positive(op.amount, "Montant") }));
        }
        break;
      case "correction":
        effects.push(opEntry(d, id, accountId, op.date, 0, false, { balance: op.balance }));
        break;
      case "releve": {
        effects.push(opEntry(d, id, accountId, op.date, op.contribution ?? 0, !!op.deductible, { balance: op.balance }));
        if (op.positions?.length) checkCoverage(d, accountId, op.date);
        for (const line of op.positions ?? []) {
          const p = lineOf(d, line.position_id, accountId);
          const delta = line.shares - sharesBase(p, op.date);
          if (Math.abs(delta) > 1e-9) effects.push(changeShares(d, p, op.date, delta));
          if (line.avg_cost != null && line.avg_cost !== p.avg_cost) effects.push(setAvg(p, line.avg_cost));
          if (line.price != null) {
            const price = positive(line.price, "Cours");
            const book = (typedOf(d)[p.ticker] ??= {});
            const before = book[op.date];
            book[op.date] = round6(price);
            effects.push({ type: "manual_quote", ticker: p.ticker, date: op.date, price: round6(price), ...(before != null ? { before } : {}) });
          }
          repricePosition(d, p);
        }
        break;
      }
      case "buy": {
        const n = positive(op.shares, "Parts");
        const price = positive(op.price, "Cours");
        const paid = op.paid ?? true;
        const dep = round2(op.deposit ?? 0);
        const fees = round2(op.fees ?? 0);
        if (!(fees >= 0)) throw invalid("Frais : nombre positif ou nul attendu");
        const anchored = anchor != null && op.date < anchor;
        if (paid && anchored && dep > 0) throw invalid(`Versement impossible avant le dernier relevé du compte (le ${frDay(anchor!)})`);
        checkCoverage(d, accountId, op.date);
        let p: Position;
        if (op.position_id) p = lineOf(d, op.position_id, accountId);
        else if (op.new_line) {
          const kept = reuseLine ? findPosition(d, reuseLine) : undefined;
          if (kept) p = kept;
          else {
            const ticker = op.new_line.ticker.trim();
            if (!ticker) throw invalid("Nouvelle ligne : symbole manquant");
            p = {
              id: reuseLine ?? newId(), account_id: accountId, ticker, label: op.new_line.label?.trim() || ticker,
              shares: 0, avg_cost: price, shares_history: [], asset_class: op.new_line.asset_class ?? null,
            };
            d.positions.push(p);
            effects.push({ type: "position_created", position_id: p.id });
          }
        } else throw invalid("Achat : une ligne détenue (position_id) ou une nouvelle ligne (new_line)");
        const [s0, a0] = [p.shares, p.avg_cost];
        effects.push(changeShares(d, p, op.date, n), setAvg(p, blended(s0, a0, n, n * price + fees, price)));
        repricePosition(d, p);
        if (paid && !anchored) {
          if (dep > 0) effects.push(opEntry(d, id, accountId, op.date, dep, !!op.deductible, { delta: dep }));
          effects.push(opEntry(d, id, accountId, op.date, 0, false, { delta: -round2(n * price + fees) }));
        }
        break;
      }
      case "sell": {
        const n = positive(op.shares, "Parts");
        const price = positive(op.price, "Cours");
        const fees = round2(op.fees ?? 0);
        if (fees < 0) throw invalid("Frais invalides");
        if (fees > round2(n * price)) throw invalid("Frais supérieurs au produit de la vente");
        const p = lineOf(d, op.position_id, accountId);
        checkCoverage(d, accountId, op.date);
        effects.push(changeShares(d, p, op.date, -n));
        // Une vente garde le PRU : l'effet le note, comme le serveur (plus-value réalisée).
        effects.push(setAvg(p, p.avg_cost));
        if (!(anchor != null && op.date < anchor)) effects.push(opEntry(d, id, accountId, op.date, 0, false, { delta: round2(n * price - fees) }));
        break;
      }
      case "position_fix": {
        const p = findPosition(d, op.position_id)!;
        const delta = op.shares - sharesBase(p, today());
        if (Math.abs(delta) > 1e-9) effects.push(changeShares(d, p, today(), delta));
        if (op.avg_cost !== p.avg_cost) effects.push(setAvg(p, op.avg_cost));
        if (op.asset_class && op.asset_class !== p.asset_class) {
          effects.push({ type: "asset_class", position_id: p.id, before: p.asset_class ?? null });
          p.asset_class = op.asset_class;
        }
        repricePosition(d, p);
        break;
      }
    }
    return r;
  }

  /** Défait l'opération `id` et la retire de chaque journal qui l'enregistre. */
  function undoOp(pid: string, id: string): { record: OperationRecord; at: number } {
    const d = profileData(pid);
    const at = (d.operations ?? []).findIndex((o) => o.id === id);
    if (at < 0) throw new ApiError(404, `Opération introuvable : « ${id} »`);
    const record = d.operations![at];
    for (const e of [...record.effects].reverse()) {
      switch (e.type) {
        case "entry":
          removeOpEntry(d, e.entry_id);
          break;
        case "shares": {
          const p = findPosition(d, e.position_id);
          if (!p) break;
          const hist = (p.shares_history ?? []).map((h) => (h.date >= e.date ? { ...h, shares: round6(h.shares - e.delta) } : h));
          p.shares_history = e.row_created ? hist.filter((h) => h.date !== e.date) : hist;
          p.shares = Math.max(0, round6(p.shares - e.delta));
          repricePosition(d, p);
          break;
        }
        case "avg_cost": {
          const p = findPosition(d, e.position_id);
          if (p && p.avg_cost === e.after) p.avg_cost = e.before;
          break;
        }
        case "asset_class": {
          const p = findPosition(d, e.position_id);
          if (p) p.asset_class = e.before;
          break;
        }
        case "position_created": {
          const targeted = d.operations!.some(
            (o) => o.id !== id && o.effects.some((x) => (x.type === "shares" || x.type === "avg_cost") && x.position_id === e.position_id),
          );
          const p = findPosition(d, e.position_id);
          if (p && !targeted && Math.abs(p.shares) < 1e-9) {
            d.positions = d.positions.filter((x) => x.id !== p.id);
            repricePosition(d, p, true);
          }
          break;
        }
        case "property_update":
          if (data[e.profile_id]) unvaluate(e.profile_id, e.update_id, e.replaced);
          break;
        case "manual_quote": {
          const book = typedOf(d)[e.ticker];
          if (book && book[e.date] === e.price) {
            if (e.before != null) book[e.date] = e.before;
            else delete book[e.date];
          }
          for (const p of d.positions.filter((x) => x.ticker === e.ticker)) repricePosition(d, p);
          break;
        }
        default:
          break;
      }
    }
    for (const h of Object.values(data)) if (h.operations) h.operations = h.operations.filter((o) => o.id !== id);
    return { record, at };
  }

  /** Tout ou rien, comme une transaction : l'état d'avant revient sur un refus. */
  function atomically<T>(fn: () => T): T {
    const snapshot = clone(data);
    const recorded = clone(occurrences);
    try {
      return fn();
    } catch (e) {
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, snapshot);
      occurrences = recorded;
      throw e;
    }
  }

  function checkExpectedCash(pid: string, ops: Op[], expected: number | null | undefined): void {
    if (expected == null) return;
    const d = profileData(pid);
    const accounts = [...new Set(ops.map((op) => accountOfOp(d, op)).filter((x): x is string => !!x))];
    if (accounts.length !== 1) throw invalid("expected_cash : les opérations doivent viser un seul compte");
    if (Math.abs(cashOf(d, accounts[0]) - expected) > 0.005) {
      throw conflict("Les espèces de ce compte ont changé entre-temps : recharge puis recommence.");
    }
  }

  // --- biens et prêts : les règles de property_equity.rs et loan_ops.rs. Un
  // relevé garde le CRD saisi (typedCrd) ; un bien qui a des prêts prend celui
  // de leurs échéanciers, partout ; supprimer les prêts rend les CRD saisis.

  /** CRD saisi d'un relevé : le sien, sinon celui du dernier relevé saisi avant lui, sinon 0. */
  function typedCrdOf(pid: string, d: DashboardData, u: PropertyUpdate): number {
    const own = typedCrd.get(crdKey(pid, u.id));
    if (own != null) return own;
    const at = d.property_updates.indexOf(u);
    let best: { date: string; i: number; crd: number } | null = null;
    d.property_updates.forEach((v, i) => {
      if (v.property_id !== u.property_id || !(v.date < u.date || (v.date === u.date && i < at))) return;
      const crd = typedCrd.get(crdKey(pid, v.id));
      if (crd == null) return;
      if (!best || v.date > best.date || (v.date === best.date && i > best.i)) best = { date: v.date, i, crd };
    });
    return (best as { crd: number } | null)?.crd ?? 0;
  }

  /** Dernier CRD saisi connu à `date` (relevés datés au plus ce jour), 0 sans relevé. */
  function knownCrd(pid: string, d: DashboardData, propertyId: string, date: string): number {
    let last: PropertyUpdate | null = null;
    for (const u of d.property_updates) if (u.property_id === propertyId && u.date <= date && (!last || u.date >= last.date)) last = u;
    return last ? typedCrdOf(pid, d, last) : 0;
  }

  /** Ce que la courbe compte d'un bien, figé avant un changement. */
  function snapshotProperty(d: DashboardData, propertyId: string): EquityData {
    return clone({
      properties: d.properties.filter((p) => p.id === propertyId),
      property_updates: d.property_updates.filter((u) => u.property_id === propertyId),
      loans: loansOf(d, propertyId),
    });
  }

  /** Après un changement d'un bien ou de ses prêts : échéanciers, CRD des
   *  relevés, patrimoine net du jour, et la courbe de l'écart à chaque date. */
  function syncProperty(pid: string, propertyId: string, before: EquityData): void {
    const d = profileData(pid);
    const property = d.properties.find((p) => p.id === propertyId);
    if (!property) return;
    for (const l of loansOf(d, propertyId)) l.view = loanView(l.loan, l.adjustments, l.insurance_periods, today());
    const withLoans = hasLoans(d, propertyId);
    for (const u of d.property_updates) {
      if (u.property_id !== propertyId) continue;
      u.crd = withLoans ? crdAt(d, propertyId, u.date) : typedCrdOf(pid, d, u);
      u.crd_source = withLoans ? "pret" : "releve";
    }
    const now = currentOf(d, propertyId, today());
    const summary = d.net_worth.properties.find((s) => s.property_id === propertyId);
    if (summary) {
      const equity = (now.value - now.crd) * summary.share;
      const delta = equity - summary.equity;
      Object.assign(summary, { estimated_value: now.value, crd: now.crd, crd_source: now.source, equity });
      d.net_worth.total_equity += delta;
      d.net_worth.total += delta;
    }
    const after = equityCurve({ properties: [property], property_updates: d.property_updates, loans: d.loans }, today());
    // `before` garde sa propre copie du bien : une quote-part ou un prix changés comptent.
    const was = equityCurve(before, today());
    for (const p of d.history) p.total += after(p.date) - was(p.date);
  }

  /** Relevé de bien : sous un prêt, aucun CRD n'est gardé (l'échéancier fait
   *  foi). Un relevé par bien et par jour : ceux du jour sont remplacés, et
   *  rendus (à leur rang) par l'annulation, comme take_same_day_statements. */
  function valuate(
    pid: string, propertyId: string, date: string, estimatedValue: number, crd: number | null, operationId?: string,
  ): { update: PropertyUpdate; replaced: ReplacedStatement[] } {
    const d = profileData(pid);
    const before = snapshotProperty(d, propertyId);
    // Lu avant le remplacement : sans CRD saisi, celui du relevé remplacé reste.
    const typed = hasLoans(d, propertyId) ? null : crd ?? knownCrd(pid, d, propertyId, date);
    const sameDay = (u: PropertyUpdate) => u.property_id === propertyId && u.date === date;
    const replaced = d.property_updates.flatMap((u, index) => (sameDay(u) ? [{ index, update: clone(u) }] : []));
    d.property_updates = d.property_updates.filter((u) => !sameDay(u));
    const update: PropertyUpdate = {
      id: newId(), property_id: propertyId, date, estimated_value: estimatedValue, crd: 0, ...(operationId ? { operation_id: operationId } : {}),
    };
    typedCrd.set(crdKey(pid, update.id), typed);
    d.property_updates.push(update);
    syncProperty(pid, propertyId, before);
    return { update, replaced };
  }

  /** Le relevé `gone` de la copie `pid` a été remplacé par une opération du
   *  même jour : elle hérite de ce qu'il remplaçait, dans chaque journal
   *  (operations.rs::hand_over_statement). Sinon, l'annuler la ferait revenir. */
  function handOver(pid: string, gone: string, goneReplaced: ReplacedStatement[]): void {
    const lists = (o: OperationRecord) =>
      o.effects.some((e) => e.type === "property_update" && e.profile_id === pid && (e.replaced ?? []).some((r) => r.update.id === gone));
    const heir = (profileData(pid).operations ?? []).find(lists);
    if (!heir) return;
    for (const h of Object.values(data)) {
      for (const o of h.operations ?? []) {
        if (o.id !== heir.id) continue;
        for (const e of o.effects) {
          if (e.type !== "property_update" || e.profile_id !== pid) continue;
          const next = handedOver(e.replaced ?? [], gone, goneReplaced);
          if (next.length) e.replaced = next;
          else delete e.replaced;
        }
      }
    }
  }

  /** Défait un relevé et rend ceux qu'il remplaçait ; déjà remplacé lui-même :
   *  son remplaçant hérite de ce qu'il remplaçait. */
  function unvaluate(pid: string, updateId: string, replaced: ReplacedStatement[] = []): void {
    const d = profileData(pid);
    const u = d.property_updates.find((x) => x.id === updateId);
    if (!u) {
      handOver(pid, updateId, replaced);
      typedCrd.delete(crdKey(pid, updateId));
      return;
    }
    const before = snapshotProperty(d, u.property_id);
    d.property_updates = d.property_updates.filter((x) => x.id !== updateId);
    typedCrd.delete(crdKey(pid, updateId));
    for (const r of replaced) d.property_updates.splice(Math.min(r.index, d.property_updates.length), 0, clone(r.update));
    syncProperty(pid, u.property_id, before);
  }

  /** Un bien des données de démo, ajouté avec ses relevés chez chaque propriétaire. */
  function seedProperty(pid: string, p: DemoProperty): void {
    const d = profileData(pid);
    const equity = p.purchase_price * p.share;
    d.properties.push({
      id: p.id, label: p.label, purchase_price: p.purchase_price, share: p.share,
      ...(p.purchase_date && { purchase_date: p.purchase_date }), ...(p.usage && { usage: p.usage }),
    });
    d.net_worth.properties.push({
      property_id: p.id, label: p.label, purchase_price: p.purchase_price, estimated_value: p.purchase_price, crd: 0, crd_source: "releve", share: p.share, equity,
    });
    d.net_worth.total_equity += equity;
    d.net_worth.total += equity;
    // Sans relevé, la courbe compte le prix d'achat partout ; chaque relevé la recale (syncProperty).
    for (const pt of d.history) pt.total += equity;
    for (const s of p.statements) valuate(pid, p.id, s.date, s.estimated_value, s.crd);
  }

  const loanNotFound = (id: string) => new ApiError(404, `Prêt introuvable : « ${id} »`);

  /** Les profils qui ont une copie du prêt : `pid` d'abord (404 s'il ne l'a pas). */
  function loanHolders(pid: string, loanId: string): string[] {
    if (!(profileData(pid).loans ?? []).some((l) => l.loan.id === loanId)) throw loanNotFound(loanId);
    return [pid, ...Object.keys(data).filter((id) => id !== pid && (data[id].loans ?? []).some((l) => l.loan.id === loanId))];
  }

  /** Change chaque copie du prêt, puis recalcule son bien. */
  function eachCopy(pid: string, loanId: string, change: (d: DashboardData, at: number) => void): void {
    for (const h of loanHolders(pid, loanId)) {
      const d = profileData(h);
      const at = d.loans!.findIndex((l) => l.loan.id === loanId);
      const propertyId = d.loans![at].loan.property_id ?? "";
      const before = snapshotProperty(d, propertyId);
      change(d, at);
      syncProperty(h, propertyId, before);
    }
  }

  function cleanLabel(label: string, empty: string): string {
    const l = label.trim();
    if (!l) throw invalid(empty);
    return l;
  }

  function checkLoan(fields: LoanFields): LoanFields {
    const loan = { ...fields, label: cleanLabel(fields.label, "Donne un nom au prêt.") };
    const err = validateLoan(loan);
    if (err) throw invalid(err);
    return loan;
  }

  function checkPeriod(fields: InsuranceFields): InsuranceFields {
    const period: InsuranceFields = {
      start_date: fields.start_date, label: cleanLabel(fields.label, "Indique l'assureur."), mode: fields.mode,
      ...(fields.monthly != null ? { monthly: fields.monthly } : {}),
      ...(fields.annual_rate != null ? { annual_rate: fields.annual_rate } : {}),
    };
    const err = validateInsurance(period);
    if (err) throw invalid(err);
    return period;
  }

  function addLoan(pid: string, fields: LoanFields, targets: LoanTarget[], insurance: InsuranceFields[], ids?: { loan: string; periods: string[] }): Loan {
    profileData(pid);
    if (!targets.some((t) => t.profile_id === pid)) throw invalid("Le prêt doit financer un bien du profil.");
    const checked = checkLoan(fields);
    const periods = insurance.map(checkPeriod);
    const id = ids?.loan ?? newId();
    const periodIds = periods.map((_, i) => ids?.periods[i] ?? newId());
    let created: Loan | null = null;
    targets.forEach((t, i) => {
      if (targets.slice(0, i).some((u) => u.profile_id === t.profile_id)) throw invalid(`Profil visé deux fois : « ${t.profile_id} »`);
      const d = profileData(t.profile_id);
      if (!d.properties.some((p) => p.id === t.property_id)) throw invalid(`Bien inconnu : « ${t.property_id} »`);
      const before = snapshotProperty(d, t.property_id);
      const loan: Loan = { id, property_id: t.property_id, ...checked, modified_at: stamp() };
      const insurance_periods: LoanInsurancePeriod[] = periods.map((p, k) => ({ id: periodIds[k], loan_id: id, ...p, modified_at: stamp() }));
      (d.loans ??= []).push({ loan, adjustments: [], insurance_periods, view: loanView(loan, [], insurance_periods, today()) });
      syncProperty(t.profile_id, t.property_id, before);
      if (t.profile_id === pid) created = loan;
    });
    return created!;
  }

  // --- versements programmés : les règles de plan_ops.rs. Les cours de la
  // démo sont figés : la clôture d'une échéance est le cours du jeu de données.

  const planNotFound = (id: string) => new ApiError(404, `Versement programmé introuvable : « ${id} »`);
  const subscriptionNotFound = (id: string) => new ApiError(404, `Abonnement introuvable : « ${id} »`);
  /** Comme project_ops.rs::unpin_own : lâche l'épingle si elle vise son propre projet. */
  const unpinOwn = (d: DashboardData, id: string) => {
    if (d.pinned_project && d.pinned_project.project_profile_id === null && d.pinned_project.project_id === id) d.pinned_project = null;
  };
  const projectNotFound = (id: string) => new ApiError(404, `Projet introuvable : « ${id} »`);
  /** Comme project_ops.rs::check_sale : la revente vise un bien du profil indiqué, dont il détient une part. */
  const checkSale = (sale: Project["sale"]) => {
    if (!sale) return;
    const owned = (data[sale.profile_id]?.properties ?? []).some((p) => p.id === sale.property_id && p.share > 0);
    if (!owned) throw invalid("Bien à vendre introuvable");
  };
  /** Comme project_ops.rs::drop_parts : retire, chez chacun (le titulaire seulement si `ownerToo`), les parts du projet. */
  const dropParts = (pid: string, projectId: string, ownerToo: boolean) => {
    for (const [other, od] of Object.entries(data)) {
      if ((ownerToo || other !== pid) && od.project_parts) {
        od.project_parts = od.project_parts.filter((x) => !(x.project_profile_id === pid && x.project_id === projectId));
      }
    }
  };

  // Marchés : le cours de référence d'un titre (celui d'une ligne détenue, sinon la table de la démo).
  function anchorOf(ticker: string): number {
    for (const d of Object.values(data)) {
      for (const p of Object.values(d.portfolios ?? {})) {
        const line = p.lines.find((l) => l.position.ticker === ticker && l.current_price != null);
        if (line) return line.current_price!;
      }
    }
    return DEMO_PRICES[ticker] ?? 100;
  }
  function cleanTicker(ticker: string): string {
    const t = ticker.trim();
    if (!t || [...t].length > 32 || /[\s/]/.test(t)) throw invalid("Ticker illisible");
    return t;
  }
  function marketQuotesOf(d: DashboardData): Record<string, MarketQuote> {
    const out: Record<string, MarketQuote> = {};
    // Comme le cache de cours du serveur : les lignes détenues ont aussi leur cours du jour.
    const tickers = [...(d.watchlist ?? []).map((w) => w.ticker), ...(d.price_alerts ?? []).map((a) => a.ticker), ...d.positions.map((p) => p.ticker)];
    for (const t of tickers) {
      const q = quoteOf(syntheticCandles(t, anchorOf(t), today()));
      if (q) out[t] = q;
    }
    return out;
  }
  const occurrencesOf = (pid: string) => (occurrences[pid] ??= []);

  function planFrom(d: DashboardData, f: PlanFields, id: string): RecurringPlan {
    const account = d.accounts.find((a) => a.id === f.account_id);
    if (!account) throw invalid(`Compte inconnu : « ${f.account_id} »`);
    if (!(round2(f.amount) > 0)) throw invalid("Le montant doit être positif");
    if (!(Number.isInteger(f.day_of_month) && f.day_of_month >= 0 && f.day_of_month <= 28)) throw invalid("Jour du mois : de 1 à 28, ou le dernier jour");
    const every = f.every_months ?? 1;
    if (![1, 2, 3, 6, 12].includes(every)) throw invalid("Cadence : tous les 1, 2, 3, 6 ou 12 mois");
    if (f.end_date && f.end_date < f.start_date) throw invalid("La fin précède le début");
    let positionId: string | undefined;
    if (f.kind === "buy") {
      if (!f.position_id) throw invalid("Achat programmé : choisis une ligne");
      if (!d.positions.some((p) => p.id === f.position_id && p.account_id === f.account_id)) throw invalid(`Ligne inconnue sur ce compte : « ${f.position_id} »`);
      positionId = f.position_id;
    }
    const fee = (x: number) => {
      if (!(Number.isFinite(x) && x >= 0)) throw invalid("Frais : nombre positif ou nul attendu");
      return x;
    };
    const fees = { ...(f.fees.preset ? { preset: f.fees.preset } : {}), fixed: fee(f.fees.fixed), pct: fee(f.fees.pct), min: fee(f.fees.min) };
    if (fees.pct >= 1) throw invalid("Frais : pourcentage en décimal (0.005 = 0,5 %)");
    if (fees.preset) {
      const p = presetById(fees.preset);
      if (!p) throw invalid(`Préréglage de frais inconnu : « ${fees.preset} »`);
      if (!p.kinds.includes(f.kind) || !p.envelopes.includes(account.envelope_type)) throw invalid(`Préréglage « ${p.label} » : pas pour ce compte`);
    }
    if (f.kind === "deposit" && (fees.fixed > 0 || fees.pct > 0 || fees.min > 0)) throw invalid("Un versement programmé n'a pas de frais");
    return {
      id, account_id: f.account_id, kind: f.kind, amount: round2(f.amount), day_of_month: f.day_of_month, every_months: every, start_date: f.start_date,
      ...(f.end_date ? { end_date: f.end_date } : {}), paused: !!f.paused, ...(positionId ? { position_id: positionId } : {}),
      fees, label: (f.label ?? "").trim(), modified_at: stamp(),
    };
  }

  /** Le cours figé de la ligne achetée ; null : versement, ou cours inconnu. */
  function closeOf(d: DashboardData, plan: RecurringPlan, date: string): { date: string; price: number } | null {
    const line = plan.position_id ? findPosition(d, plan.position_id) : undefined;
    const known = line ? knownPrice(line.ticker) : null;
    return known ? { date, price: known.price } : null;
  }

  function dueOf(pid: string): DueOccurrence[] {
    const d = profileData(pid);
    const out: DueOccurrence[] = [];
    for (const plan of d.plans ?? []) {
      const account = d.accounts.find((a) => a.id === plan.account_id);
      if (!account || (plan.kind === "buy" && !d.positions.some((p) => p.id === plan.position_id && p.account_id === account.id))) continue;
      const statements = statementDays(plan.account_id, d.entries, d.operations ?? []);
      for (const date of dueDates(plan, occurrencesOf(pid), today())) {
        try {
          const proposal = propose(plan, account.envelope_type, closeOf(d, plan, date));
          const covered = coveredBy(d, plan.account_id, date, plan.kind === "buy" && proposal.shares !== 0, today());
          out.push({
            plan_id: plan.id, account_id: plan.account_id, kind: plan.kind, date, amount: plan.amount, proposal,
            ...(covered ? { covered_by: covered } : statements.includes(date) ? { statement_same_day: true } : {}),
          });
        } catch {
          /* proposition impossible : rien à confirmer */
        }
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  function planOf(pid: string, planId: string): RecurringPlan {
    const plan = (profileData(pid).plans ?? []).find((p) => p.id === planId);
    if (!plan) throw planNotFound(planId);
    return plan;
  }

  function checkDue(pid: string, plan: RecurringPlan, date: string): void {
    if (occurrencesOf(pid).some((o) => o.plan_id === plan.id && o.date.slice(0, 7) === date.slice(0, 7))) {
      throw conflict(`Échéance de ${date.slice(5, 7)}/${date.slice(0, 4)} déjà enregistrée`);
    }
    if (!dueDates(plan, occurrencesOf(pid), today()).includes(date)) throw invalid(`Pas d'échéance due le ${frDay(date)}`);
  }

  function confirmIn(pid: string, planId: string, date: string, overrides: PlanOverrides = {}): ConfirmedOccurrence {
    const d = profileData(pid);
    const plan = planOf(pid, planId);
    checkDue(pid, plan, date);
    const envelope = accountOf(d, plan.account_id).envelope_type;
    let proposal;
    try {
      proposal = propose(plan, envelope, closeOf(d, plan, date), overrides);
    } catch (e) {
      throw invalid((e as Error).message);
    }
    const covered = coveredBy(d, plan.account_id, date, plan.kind === "buy" && proposal.shares !== 0, today());
    if (covered) {
      const where = covered.kind === "statement" ? "le relevé" : "les parts";
      throw invalid(`Échéance du ${frDay(date)} déjà dans ${where}${covered.date ? ` du ${frDay(covered.date)}` : " de la ligne"} : passe-la`);
    }
    const deductible = envelope === "per";
    const deposit: Op = { kind: "deposit", account_id: plan.account_id, date, amount: plan.amount, deductible };
    let op: Op;
    if (plan.kind === "deposit" || (proposal.shares != null && proposal.shares <= 0)) op = deposit;
    else if (proposal.shares != null && proposal.price != null) {
      op = {
        kind: "buy", account_id: plan.account_id, date, position_id: plan.position_id, shares: proposal.shares, price: proposal.price,
        deposit: plan.amount, paid: true, fees: proposal.fees, deductible,
      };
    } else throw invalid(`Cours inconnu au ${frDay(date)} : indique-le`);
    const operation = applyOp(pid, op, newId());
    const occurrence: PlanOccurrence = { plan_id: plan.id, date, status: "confirmed", operation_id: operation.id };
    occurrencesOf(pid).push(occurrence);
    return { occurrence, operation };
  }

  /** L'échéance confirmée par l'opération redevient due (opération supprimée ou remplacée). */
  function releaseOccurrence(pid: string, operationId: string): void {
    occurrences[pid] = occurrencesOf(pid).filter((o) => o.operation_id !== operationId);
  }

  /** Plans (et leurs échéances) dont le compte ou la ligne disparaît. */
  function dropPlansWhere(pid: string, gone: (p: RecurringPlan) => boolean): void {
    const d = profileData(pid);
    const dropped = new Set((d.plans ?? []).filter(gone).map((p) => p.id));
    if (dropped.size === 0) return;
    d.plans = (d.plans ?? []).filter((p) => !dropped.has(p.id));
    occurrences[pid] = occurrencesOf(pid).filter((o) => !dropped.has(o.plan_id));
  }

  /** Un achat programmé suit sa ligne, partie avec l'achat qui l'avait ouverte (operations.rs). */
  function dropPlansOfGoneLines(pid: string): void {
    const d = profileData(pid);
    dropPlansWhere(pid, (p) => !!p.position_id && !d.positions.some((l) => l.id === p.position_id));
  }

  // --- propriétaires d'un bien (property_ops.rs) : une copie par propriétaire,
  // reliées par le libellé normalisé ; un geste change toutes les copies.

  const nameOf = (pid: string) => profiles.find((p) => p.id === pid)?.name ?? pid;

  /** Le profil et ses co-déclarants. */
  function householdMembers(pid: string): string[] {
    const out = [pid];
    for (const h of households) {
      if (!h.declarants.some((x) => x.profile_id === pid)) continue;
      for (const x of h.declarants) if (!out.includes(x.profile_id) && data[x.profile_id]) out.push(x.profile_id);
    }
    return out;
  }

  /** Les copies du bien : celle du profil d'abord (404 sinon), puis celles des co-déclarants. */
  function propertyCopies(pid: string, propertyId: string, members: string[]): { pid: string; property: Property }[] {
    const own = profileData(pid).properties.find((p) => p.id === propertyId);
    if (!own) throw new ApiError(404, `Bien introuvable : « ${propertyId} »`);
    const key = normalizeLabel(own.label);
    const out = [{ pid, property: own }];
    for (const m of members) {
      const p = m === pid ? undefined : data[m].properties.find((x) => normalizeLabel(x.label) === key);
      if (p) out.push({ pid: m, property: p });
    }
    return out;
  }

  /** Date d'achat et usage : communs à toutes les copies (property_ops.rs::set_facts).
   *  Absent : inchangé ; null : effacé. */
  function setFacts(pid: string, property: Property | null, facts: PropertyFacts): void {
    if (!property || (facts.purchaseDate === undefined && facts.usage === undefined)) return;
    for (const c of propertyCopies(pid, property.id, householdMembers(pid))) {
      if (facts.purchaseDate !== undefined) c.property.purchase_date = facts.purchaseDate;
      if (facts.usage !== undefined) c.property.usage = facts.usage;
    }
  }

  /** 409 si un de ces profils a un autre bien de ce libellé (`except` : sa copie de ce bien). */
  function checkFree(pids: string[], key: string, except: (pid: string) => string | undefined): void {
    for (const m of pids) {
      const taken = data[m].properties.find((x) => normalizeLabel(x.label) === key && x.id !== except(m));
      if (taken) throw conflict(`${nameOf(m)} a déjà un bien « ${taken.label} ».`);
    }
  }

  function checkOwners(label: string, purchasePrice: number, owners: PropertyOwner[], members: string[]): string {
    const err = ownersError(label, purchasePrice, owners, members, nameOf);
    if (err) throw invalid(err);
    return label.trim();
  }

  // Horodatage des copies (Property.modified_at du serveur ; absent = jamais écrit).
  const EPOCH = "1970-01-01T00:00:00.000Z";
  const latestStamp = (copies: { property: Property }[]) =>
    copies.map((c) => c.property.modified_at ?? EPOCH).reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));

  /** 409 si les copies ne sont plus celles que la fiche a lues (property_ops.rs::check_seen). */
  function checkSeen(copies: { pid: string; property: Property }[], seen: PropertySeen): void {
    const ids = (xs: string[]) => [...xs].sort().join(" ");
    const now = ids(copies.map((c) => `${c.pid}:${c.property.id}`));
    const then = ids(seen.copies.map((c) => `${c.profile_id}:${c.property_id}`));
    if (now !== then || Date.parse(latestStamp(copies)) !== Date.parse(seen.modified_at)) throw conflict("Le bien a changé, rouvre la fiche.");
  }

  /** Change un bien en place (libellé et prix s'ils sont donnés, quote-part), puis patrimoine et courbe. */
  function retouchProperty(pid: string, propertyId: string, fields: Partial<Omit<Property, "id">> & { share: number }): Property {
    const d = profileData(pid);
    const before = snapshotProperty(d, propertyId);
    const property = d.properties.find((p) => p.id === propertyId)!;
    Object.assign(property, fields, { modified_at: stamp() });
    const summary = d.net_worth.properties.find((s) => s.property_id === propertyId);
    if (summary) Object.assign(summary, { label: property.label, purchase_price: property.purchase_price, share: property.share });
    syncProperty(pid, propertyId, before);
    return property;
  }

  /** Nouvelle copie : les relevés (ids neufs, CRD saisis gardés) et les prêts du bien modèle. */
  function addCopy(pid: string, property: Property, model: { pid: string; propertyId: string }): void {
    const d = profileData(pid);
    const src = profileData(model.pid);
    const loans = loansOf(src, model.propertyId);
    const clash = loans.find((l) => (d.loans ?? []).some((x) => x.loan.id === l.loan.id));
    if (clash) throw conflict(`Prêt déjà présent : « ${clash.loan.label} »`);
    d.properties.push(property);
    for (const u of src.property_updates.filter((x) => x.property_id === model.propertyId)) {
      const copy: PropertyUpdate = { ...clone(u), id: newId(), property_id: property.id };
      typedCrd.set(crdKey(pid, copy.id), typedCrd.get(crdKey(model.pid, u.id)) ?? null);
      d.property_updates.push(copy);
      if (copy.operation_id) joinOperation(copy.operation_id, { profile_id: pid, property_id: property.id }, copy);
    }
    for (const l of loans) (d.loans ??= []).push({ ...clone(l), loan: { ...clone(l.loan), property_id: property.id } });
    d.net_worth.properties.push({
      property_id: property.id, label: property.label, purchase_price: property.purchase_price,
      estimated_value: 0, crd: 0, crd_source: "releve", share: property.share, equity: 0,
    });
    syncProperty(pid, property.id, { properties: [], property_updates: [], loans: [] });
  }

  /** La copie entre dans l'opération de son relevé, dans chaque journal (property_ops.rs::join_operation). */
  function joinOperation(opId: string, target: { profile_id: string; property_id: string }, update: PropertyUpdate): void {
    let joined: OperationRecord | null = null;
    for (const h of Object.values(data)) {
      const op = h.operations?.find((o) => o.id === opId);
      if (!op) continue;
      op.effects.push({ type: "property_update", profile_id: target.profile_id, update_id: update.id });
      if (op.request.kind === "property_valuation") op.request.targets.push({ ...target });
      joined ??= op;
    }
    if (!joined) {
      delete update.operation_id;
      return;
    }
    const journal = (profileData(target.profile_id).operations ??= []);
    if (journal.some((o) => o.id === opId)) return;
    const at = journal.findIndex((o) => o.created_at > joined.created_at);
    journal.splice(at < 0 ? journal.length : at, 0, clone(joined));
  }

  /** La copie (`pid`, `propertyId`, ses relevés `gone`) quitte les opérations du journal de `holder`. */
  function leaveOperations(holder: string, pid: string, propertyId: string, gone: Set<string>): void {
    const h = data[holder];
    if (!h.operations) return;
    for (const o of h.operations) {
      o.effects = o.effects.filter((e) => !(e.type === "property_update" && e.profile_id === pid && gone.has(e.update_id)));
      if (o.request.kind === "property_valuation") {
        o.request.targets = o.request.targets.filter((t) => !(t.profile_id === pid && t.property_id === propertyId));
      }
    }
    h.operations = h.operations.filter((o) => o.kind !== "property_valuation" || o.effects.some((e) => e.type === "property_update"));
  }

  /** « Séparer les biens » (property_ops.rs::separate) : seule la copie du profil change. */
  function separateCopy(pid: string, copies: { pid: string; property: Property }[], members: string[], label: string, purchasePrice: number, owners: PropertyOwner[]): Property {
    if (owners.length !== 1 || owners[0].profile_id !== pid) throw invalid("Pour séparer, indique seulement ta part.");
    const own = copies[0].property;
    const key = normalizeLabel(label);
    if (key === normalizeLabel(own.label)) throw invalid("Change le nom pour séparer les biens.");
    checkFree(members, key, (m) => (m === pid ? own.id : undefined));
    const loans = loansOf(profileData(pid), own.id);
    for (const c of copies.slice(1)) {
      const clash = loans.find((l) => (profileData(c.pid).loans ?? []).some((x) => x.loan.id === l.loan.id));
      if (clash) throw conflict(`Prêt commun « ${clash.loan.label} » : supprime-le avant de séparer les biens.`);
    }
    const updatesOf = (p: string, id: string) => new Set(profileData(p).property_updates.filter((u) => u.property_id === id).map((u) => u.id));
    const mine = updatesOf(pid, own.id);
    for (const c of copies.slice(1)) {
      leaveOperations(pid, c.pid, c.property.id, updatesOf(c.pid, c.property.id));
      leaveOperations(c.pid, pid, own.id, mine);
    }
    return retouchProperty(pid, own.id, { label, ...(purchasePrice !== own.purchase_price ? { purchase_price: purchasePrice } : {}), share: owners[0].share });
  }

  /** Retire une copie avec ses relevés, ses relevés au journal et ses prêts (ops::drop_property) ; elle
   *  quitte les opérations des autres journaux (property_ops.rs::leave_operations). */
  function dropCopy(pid: string, propertyId: string): void {
    const d = profileData(pid);
    const was = equityCurve(snapshotProperty(d, propertyId), today());
    const gone = new Set(d.property_updates.filter((u) => u.property_id === propertyId).map((u) => u.id));
    for (const q of Object.keys(data)) if (q !== pid) leaveOperations(q, pid, propertyId, gone);
    d.properties = d.properties.filter((p) => p.id !== propertyId);
    d.property_updates = d.property_updates.filter((u) => !gone.has(u.id));
    for (const id of gone) typedCrd.delete(crdKey(pid, id));
    d.operations = (d.operations ?? []).filter((o) => {
      const mine = o.effects.flatMap((e) => (e.type === "property_update" && e.profile_id === pid ? [e.update_id] : []));
      return mine.length === 0 || !mine.every((id) => gone.has(id));
    });
    d.loans = (d.loans ?? []).filter((l) => l.loan.property_id !== propertyId);
    const summary = d.net_worth.properties.find((s) => s.property_id === propertyId);
    if (summary) {
      d.net_worth.total_equity -= summary.equity;
      d.net_worth.total -= summary.equity;
      d.net_worth.properties = d.net_worth.properties.filter((s) => s !== summary);
    }
    for (const p of d.history) p.total -= was(p.date);
  }

  /** Un bien neuf, une copie par propriétaire (le profil en fait partie). Déjà saisi par des
   *  membres tous listés : rejoint (property_ops.rs::create_property). */
  function createProperty(pid: string, label: string, purchasePrice: number, owners: PropertyOwner[]): Property {
    const members = householdMembers(pid);
    const clean = checkOwners(label, purchasePrice, owners, members);
    if (!owners.some((o) => o.profile_id === pid)) throw invalid("Tu dois faire partie des propriétaires.");
    const key = normalizeLabel(clean);
    checkFree([pid], key, () => undefined);
    const existing = members.filter((m) => m !== pid).flatMap((m) => {
      const property = data[m].properties.find((x) => normalizeLabel(x.label) === key);
      return property ? [{ pid: m, property }] : [];
    });
    const unlisted = existing.find((e) => !owners.some((o) => o.profile_id === e.pid));
    if (unlisted) throw conflict(`${nameOf(unlisted.pid)} a déjà « ${unlisted.property.label.trim()} » : indique aussi sa part.`);
    let mine: Property | null = null;
    for (const o of owners) {
      const copy = existing.find((e) => e.pid === o.profile_id);
      if (copy) {
        retouchProperty(o.profile_id, copy.property.id, { share: o.share });
        continue;
      }
      const property: Property = { id: newId(), label: clean, purchase_price: purchasePrice, share: o.share, modified_at: stamp() };
      if (o.profile_id === pid) mine = property;
      if (existing.length) {
        addCopy(o.profile_id, property, { pid: existing[0].pid, propertyId: existing[0].property.id });
        continue;
      }
      const d = profileData(o.profile_id);
      d.properties.push(property);
      const equity = purchasePrice * o.share;
      d.net_worth.properties.push({
        property_id: property.id, label: clean, purchase_price: purchasePrice, estimated_value: purchasePrice, crd: 0, crd_source: "releve", share: o.share, equity,
      });
      d.net_worth.total_equity += equity;
      d.net_worth.total += equity;
      shiftSeries(d.history, today(), equity);
    }
    return mine!;
  }

  function updateProperty(
    pid: string, propertyId: string, label: string, purchasePrice: number, owners: PropertyOwner[], seen: PropertySeen, detach = false,
  ): Property | null {
    const members = householdMembers(pid);
    const copies = propertyCopies(pid, propertyId, members);
    checkSeen(copies, seen);
    const clean = checkOwners(label, purchasePrice, owners, members);
    if (detach) return separateCopy(pid, copies, members, clean, purchasePrice, owners);
    const key = normalizeLabel(clean);
    if (key !== normalizeLabel(copies[0].property.label)) checkFree(members, key, (m) => copies.find((c) => c.pid === m)?.property.id);
    // Comme le serveur : libellé et prix touchés seulement s'ils changent.
    const own = copies[0].property;
    const change = {
      ...(clean !== own.label.trim() ? { label: clean } : {}),
      ...(purchasePrice !== own.purchase_price ? { purchase_price: purchasePrice } : {}),
    };
    let mine: Property | null = null;
    for (const o of owners) {
      const copy = copies.find((c) => c.pid === o.profile_id);
      if (copy) {
        const p = retouchProperty(o.profile_id, copy.property.id, { ...change, share: o.share });
        if (o.profile_id === pid) mine = p;
      } else {
        addCopy(o.profile_id, { id: newId(), label: clean, purchase_price: purchasePrice, share: o.share, modified_at: stamp() }, { pid, propertyId });
      }
    }
    for (const c of copies) if (!owners.some((o) => o.profile_id === c.pid)) dropCopy(c.pid, c.property.id);
    return mine;
  }

  for (const [pid, d] of Object.entries(data)) for (const u of d.property_updates) typedCrd.set(crdKey(pid, u.id), u.crd);
  for (const p of seed.properties ?? []) for (const pid of p.owners) seedProperty(pid, p);
  /** Plus-value des biens du profil s'ils étaient vendus aujourd'hui (exit_tax.rs::property_exit_tax). */
  const propertiesExitTax = (d: DashboardData) =>
    d.properties.reduce((t, p) => t + (propertyExitTax(p, currentOf(d, p.id, today()).value, today())?.tax ?? 0), 0);
  for (const l of seed.loans ?? []) {
    addLoan(l.targets[0].profile_id, l.loan, l.targets, l.insurance, { loan: l.id, periods: l.insurance.map((p) => p.id) });
  }
  for (const { profile_id, ...d } of seed.dividends ?? []) profileData(profile_id).dividends_received.push(d);
  for (const s of seed.subscriptions ?? []) {
    (profileData(s.profile_id).subscriptions ??= []).push(subscriptionFrom(s.fields, s.id));
  }
  for (const p of seed.projects ?? []) {
    (profileData(p.profile_id).projects ??= []).push(projectFrom(p.fields, p.id));
  }
  for (const { profile_id, ...w } of seed.watchlist ?? []) (profileData(profile_id).watchlist ??= []).push(w);
  for (const { profile_id, ...a } of seed.price_alerts ?? []) (profileData(profile_id).price_alerts ??= []).push(a);
  for (const { profile_id, project_profile_id, project_id, ...fields } of seed.project_parts ?? []) {
    (profileData(profile_id).project_parts ??= []).push(...partsFrom([fields], project_profile_id, project_id));
  }
  for (const [profile, pin] of Object.entries(seed.pins ?? {})) profileData(profile).pinned_project = pin;
  for (const [profile, amount] of Object.entries(seed.reserves ?? {})) profileData(profile).project_reserve = amount;
  for (const s of seed.plans ?? []) {
    const t = today();
    const [y, m] = [+t.slice(0, 4), +t.slice(5, 7)];
    const thisMonth = planDate(s.fields.day_of_month, y, m);
    const start = s.fields.start_date ?? (thisMonth <= t ? thisMonth : planDate(s.fields.day_of_month, m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1));
    const d = profileData(s.profile_id);
    (d.plans ??= []).push(planFrom(d, { ...s.fields, start_date: start }, s.id));
  }

  const handlers: Handlers = {
    // --- profils
    get_profiles: () => clone(profiles),
    get_current_profile: () => current,
    set_current_profile: ({ profileId }) => {
      current = profileId;
      return profileId;
    },
    add_profile: ({ id, name, color }) => {
      if (profiles.some((p) => p.id === id)) throw new Error(`Le profil « ${id} » existe déjà`);
      const p = { id, name, color };
      profiles.push(p);
      data[id] = emptyDashboard();
      return clone(p);
    },
    rename_profile: ({ profileId, name }) => {
      const p = profiles.find((x) => x.id === profileId);
      if (!p) throw new Error(`Profil inconnu : « ${profileId} »`);
      p.name = name;
      return clone(p);
    },
    set_birth_year: ({ profileId, birthYear }) => {
      const p = profiles.find((x) => x.id === profileId);
      if (!p) throw new Error(`Profil inconnu : « ${profileId} »`);
      if (birthYear != null && (birthYear < 1900 || birthYear > +today().slice(0, 4))) throw invalid("Année de naissance invalide");
      if (birthYear == null) delete p.birth_year;
      else p.birth_year = birthYear;
      return clone(p);
    },
    delete_profile: ({ profileId }) => {
      if (!profiles.some((p) => p.id === profileId)) throw new Error(`Profil inconnu : « ${profileId} »`);
      if (profiles.length <= 1) throw new Error("Impossible de supprimer le dernier profil");
      profiles.splice(profiles.findIndex((p) => p.id === profileId), 1);
      delete data[profileId];
      if (current === profileId) current = "";
      return { deleted: profileId, trash: "démo" };
    },

    // --- lecture
    get_all_data: (args) => {
      const pid = args?.profileId ?? current;
      const d = profileData(pid);
      // Fiscalité recalculée depuis les foyers : le statut du couple se voit (demoTax.ts).
      const taxes = demoTaxes(households, pid, data, today().slice(0, 4));
      // Comme le serveur : l'impôt latent se calcule sur les comptes du moment (exit_tax.rs),
      // pas sur la valeur figée du jeu de données, plus la plus-value des biens.
      const accountsTax = totalExitTax(exitTaxes({ ...d, ...taxes, households }, () => pid));
      const net_worth = { ...d.net_worth, latent_exit_tax: accountsTax + propertiesExitTax(d) };
      // Comme le serveur : un dividende n'est connu qu'une fois sa date passée.
      const dividends_received = d.dividends_received.filter((x) => x.date <= today());
      return clone({
        ...d, ...taxes, net_worth, dividends_received, plans: d.plans ?? [], due_occurrences: dueOf(pid), households,
        market_quotes: marketQuotesOf(d),
      });
    },
    get_badges: () => clone(cur().badges ?? {}),
    unlock_badge: () => false,
    get_portfolio: ({ accountId }) => clone(cur().portfolios[accountId] ?? emptyPortfolio()),
    // Hors ligne : les ISIN des lignes de démo, sinon celui que porte le ticker.
    get_isin: ({ ticker }) => DEMO_ISINS[ticker] ?? (/^[A-Z]{2}[A-Z0-9]{9}[0-9]\./.test(ticker) ? ticker.split(".")[0] : null),
    search_ticker: ({ query }) => {
      const q = fold(query.trim());
      const seen = new Map<string, SearchResult>();
      // Fonds connus (par ISIN ou par nom), comme la recherche de Yahoo.
      const isin = asIsin(query);
      for (const f of DEMO_FUNDS) {
        if (isin ? f.isin === isin : fold(f.name).includes(q) || fold(f.symbol).includes(q)) {
          seen.set(f.symbol, { symbol: f.symbol, name: f.name, exchange: f.exchange, quote_type: f.quote_type });
        }
      }
      for (const d of Object.values(data)) {
        for (const p of d.positions) {
          if (seen.has(p.ticker) || !(fold(p.ticker).includes(q) || fold(p.label).includes(q))) continue;
          seen.set(p.ticker, { symbol: p.ticker, name: p.label, exchange: exchangeOf(p.ticker), quote_type: quoteType(p.ticker) });
        }
      }
      return [...seen.values()];
    },

    // --- portabilité
    export_data: () => {
      const year = Number(today().slice(0, 4));
      return clone({
        format: "scrat-export",
        schema_version: 4,
        app_version: "démo",
        exported_at: stamp(),
        profiles,
        data: Object.fromEntries(
          Object.entries(data).map(([id, d]) => [id, rawProfileData(d, year, (u) => typedCrd.get(crdKey(id, u.id)) ?? null, occurrencesOf(id))]),
        ),
        households: { households },
      });
    },
    import_data: () => {
      throw new Error(DEMO_RESTORE_REFUSED);
    },
    import_entries: ({ entries }) => {
      const d = cur();
      for (const e of entries) accountOf(d, e.accountId);
      const key = (accountId: string, date: string, balance: number) => `${accountId}|${date}|${Math.round(balance * 100)}`;
      const known = new Set(d.entries.map((e) => key(e.account_id, e.date, e.balance)));
      let added = 0;
      let skipped = 0;
      for (const e of entries) {
        const k = key(e.accountId, e.date, e.balance);
        if (known.has(k)) {
          skipped++;
          continue;
        }
        known.add(k);
        addEntry(d, { account_id: e.accountId, date: e.date, contribution: e.contribution, balance: e.balance, deductible: false });
        added++;
      }
      return { added, skipped };
    },

    // --- comptes et relevés
    add_entry: ({ accountId, date, contribution, balance, deductible }) =>
      clone(addEntry(cur(), { account_id: accountId, date, contribution, balance, deductible: deductible ?? false })),
    delete_entry: ({ entryId }) => {
      const d = cur();
      const idx = d.entries.findIndex((e) => e.id === entryId);
      if (idx < 0) return false;
      const removed = d.entries[idx];
      const before = cashOf(d, removed.account_id);
      d.entries.splice(idx, 1);
      const account = d.accounts.find((a) => a.id === removed.account_id);
      if (account?.total_deposits != null) account.total_deposits = Math.max(0, account.total_deposits - removed.contribution);
      bumpEnvelope(d, removed.account_id, "deposits", -removed.contribution);
      shiftAccount(d, removed.account_id, removed.date, cashOf(d, removed.account_id) - before);
      return true;
    },
    add_account: ({ profileId, label, envelopeType, initialBalance, target, openingDate, totalDeposits }) => {
      const d = profileData(profileId || current);
      const account: Account = {
        id: newId(), label, initial_balance: initialBalance, target,
        color: ["pea", "pea_pme", "cto", "per", "pee", "assurance_vie"].includes(envelopeType) ? "#b388ff" : "#7c6fd8",
        target_history: {}, envelope_type: envelopeType, opening_date: openingDate ?? null,
        needs_typing: false, asset_class: null,
        ...(totalDeposits != null ? { total_deposits: totalDeposits } : {}),
      };
      d.accounts.push(account);
      d.projection.per_account.push({
        account_id: account.id, current_balance: 0, target, monthly_avg_contribution: 0, monthly_avg_gain: 0,
        estimated_target_date: null, on_track: false, pace_months: [],
      });
      retarget(d);
      shiftAccount(d, account.id, today(), initialBalance);
      return clone(account);
    },
    update_account: ({ profileId, accountId, label, envelopeType, openingDate, initialBalance, totalDeposits, abroad }) => {
      const d = profileData(profileId || current);
      const a = d.accounts.find((x) => x.id === accountId);
      if (!a) return false;
      const before = cashOf(d, accountId);
      Object.assign(a, {
        label, envelope_type: envelopeType, opening_date: openingDate ?? null,
        initial_balance: initialBalance, needs_typing: false,
      });
      if (totalDeposits != null) a.total_deposits = totalDeposits;
      else delete a.total_deposits;
      if (abroad === true) a.abroad = true;
      else if (abroad === false) delete a.abroad;
      shiftAccount(d, accountId, today(), cashOf(d, accountId) - before);
      return true;
    },
    delete_account: ({ profileId, accountId }) => {
      const pid = profileId || current;
      const d = profileData(pid);
      if (!d.accounts.some((a) => a.id === accountId)) return false;
      const series = d.account_history[accountId] ?? [];
      for (const p of d.history) p.total -= valueAt(series, p.date);
      const proj = d.projection.per_account.find((p) => p.account_id === accountId);
      const balance = proj?.current_balance ?? cashOf(d, accountId);
      d.projection.total_current -= balance;
      d.net_worth.total_savings -= balance;
      d.net_worth.total -= balance;
      d.accounts = d.accounts.filter((a) => a.id !== accountId);
      d.entries = d.entries.filter((e) => e.account_id !== accountId);
      d.positions = d.positions.filter((p) => p.account_id !== accountId);
      if (d.project_parts) d.project_parts = d.project_parts.filter((p) => p.account_id !== accountId);
      d.projection.per_account = d.projection.per_account.filter((p) => p.account_id !== accountId);
      d.snapshots = d.snapshots.filter((s) => s.account_id !== accountId);
      d.envelope_summaries = d.envelope_summaries.filter((s) => s.account_id !== accountId);
      d.maturities = d.maturities.filter((m) => m.account_id !== accountId);
      d.dividends_received = d.dividends_received.filter((x) => x.account_id !== accountId);
      delete d.portfolios[accountId];
      delete d.account_history[accountId];
      delete d.account_returns[accountId];
      for (const k of Object.keys(d.portfolio_snapshots)) if (k.endsWith(`_${accountId}`)) delete d.portfolio_snapshots[k];
      dropPlansWhere(pid, (p) => p.account_id === accountId);
      retarget(d);
      return true;
    },
    set_account_target: ({ profileId, accountId, target }) => {
      const d = profileData(profileId || current);
      const a = d.accounts.find((x) => x.id === accountId);
      if (!a) return false;
      a.target = target;
      retarget(d);
      return true;
    },
    set_yearly_targets: ({ archiveYear, targets }) => {
      const d = cur();
      for (const a of d.accounts) {
        a.target_history = { ...a.target_history, [archiveYear]: a.target };
        const t = targets.find((x) => x.account_id === a.id);
        if (t) a.target = t.target;
      }
      retarget(d);
      return true;
    },
    set_pace_override: ({ profileId, accountId, month, included, rule }) => {
      const proj = profileData(profileId || current).projection.per_account.find((p) => p.account_id === accountId);
      if (proj) choosePace(proj, month, rule ?? (included ? "monthly" : "once"));
      return true;
    },
    set_allocation_targets: ({ profileId, targets }) => {
      const total = targets.reduce((t, x) => t + x.pct, 0);
      if (targets.length > 0 && Math.abs(total - 100) > 0.05) throw invalid(`La cible doit faire 100 % (ici ${total.toFixed(1)} %)`);
      const d = profileData(profileId || current);
      const kept = targets.filter((t) => t.pct > 0);
      d.allocation = { ...(d.allocation ?? { slices: [], unclassified: [], total: 0 }), rebalance: demoRebalance(d, kept) };
      return true;
    },
    set_account_envelope: ({ accountId, envelopeType, openingDate }) => {
      const a = cur().accounts.find((x) => x.id === accountId);
      if (!a) return false;
      a.envelope_type = envelopeType;
      a.opening_date = openingDate ?? null;
      a.needs_typing = false;
      return true;
    },
    set_account_euro_rate: ({ profileId, accountId, rate }) => {
      const a = profileData(profileId || current).accounts.find((x) => x.id === accountId);
      if (!a) return false;
      if (a.envelope_type !== "assurance_vie" && a.envelope_type !== "per") throw new ApiError(400, "Un taux de fonds euros ne vaut que pour une assurance-vie ou un PER");
      if (rate != null && !(rate >= 0 && rate <= 0.2)) throw new ApiError(400, "Taux du fonds euros hors bornes (0 à 20 %)");
      a.euro_fund_rate = rate;
      return true;
    },
    set_account_for_projects: ({ profileId, accountId, forProjects }) => {
      const a = profileData(profileId || current).accounts.find((x) => x.id === accountId);
      if (!a) return false;
      a.for_projects = forProjects;
      return true;
    },
    set_account_asset_class: ({ profileId, accountId, assetClass }) => {
      const a = profileData(profileId || current).accounts.find((x) => x.id === accountId);
      if (!a) return false;
      a.asset_class = assetClass ?? null;
      return true;
    },
    set_currency: ({ currency }) => {
      cur().currency = currency;
      return currency;
    },
    set_projection_interest: ({ profileId, enabled, rate }) => {
      const d = profileData(profileId || current);
      d.projection_interest_enabled = enabled;
      d.projection_interest_rate = rate;
      return true;
    },
    set_ultimate_target: ({ amount, targetDate }) => {
      cur().ultimate_target = { amount, target_date: targetDate ?? null };
      return true;
    },
    clear_ultimate_target: () => {
      cur().ultimate_target = null;
      return true;
    },

    // --- immobilier
    add_property: ({ label, purchasePrice, owners, purchaseDate, usage }) =>
      clone(atomically(() => {
        const mine = createProperty(current, label, purchasePrice, owners);
        setFacts(current, mine, { purchaseDate, usage });
        return mine;
      })),
    get_property_owners: ({ profileId, propertyId }) => {
      const pid = profileId || current;
      const members = householdMembers(pid);
      const copies = propertyCopies(pid, propertyId, members);
      const owners = copies.map(({ pid: p, property }) => {
        const d = profileData(p);
        return {
          profile_id: p, property_id: property.id, share: property.share,
          statements: d.property_updates.filter((u) => u.property_id === property.id).length,
          loans: loansOf(d, property.id).length,
        };
      });
      const own = copies[0].property;
      return clone({
        label: own.label, purchase_price: own.purchase_price, purchase_date: own.purchase_date ?? null, usage: own.usage ?? null,
        owners, members, modified_at: latestStamp(copies),
      });
    },
    update_property: ({ profileId, propertyId, label, purchasePrice, owners, seen, detach, purchaseDate, usage }) =>
      clone(atomically(() => {
        const mine = updateProperty(profileId || current, propertyId, label, purchasePrice, owners, seen, detach);
        setFacts(profileId || current, mine, { purchaseDate, usage });
        return mine;
      })),
    add_property_update: ({ propertyId, date, estimatedValue, crd }) => {
      if (!cur().properties.some((p) => p.id === propertyId)) throw new Error(`Bien inconnu : « ${propertyId} »`);
      return clone(valuate(current, propertyId, date, estimatedValue, crd).update);
    },

    // --- prêts (bien commun : chaque copie suit, comme loan_ops.rs)
    add_loan: ({ profileId, loan, targets, insurance }) =>
      clone(atomically(() => addLoan(profileId || current, loan, targets, insurance ?? []))),
    update_loan: ({ profileId, loanId, loan }) => {
      const fields = checkLoan(loan);
      let updated: Loan | null = null;
      atomically(() =>
        eachCopy(profileId || current, loanId, (d, at) => {
          const l = d.loans![at];
          const next: Loan = { ...l.loan, ...fields, modified_at: stamp() };
          for (const a of l.adjustments) {
            const err = validateAdjustment(next, a);
            if (err) throw invalid(err);
          }
          l.loan = next;
          updated ??= next;
        }),
      );
      return clone(updated!);
    },
    delete_loan: ({ profileId, loanId }) => {
      atomically(() => eachCopy(profileId || current, loanId, (d, at) => void d.loans!.splice(at, 1)));
      return true;
    },
    add_loan_adjustment: ({ profileId, loanId, date, outstanding }) => {
      if (date > today()) throw invalid(`Date dans le futur : ${frDay(date)}`);
      const adjustment: LoanAdjustment = { id: newId(), loan_id: loanId, date, outstanding, modified_at: stamp() };
      atomically(() =>
        eachCopy(profileId || current, loanId, (d, at) => {
          const err = validateAdjustment(d.loans![at].loan, adjustment);
          if (err) throw invalid(err);
          d.loans![at].adjustments.push({ ...adjustment });
        }),
      );
      return clone(adjustment);
    },
    delete_loan_adjustment: ({ profileId, adjustmentId }) => {
      const pid = profileId || current;
      const loan = (profileData(pid).loans ?? []).find((l) => l.adjustments.some((a) => a.id === adjustmentId));
      if (!loan) throw new ApiError(404, `Correction introuvable : « ${adjustmentId} »`);
      atomically(() =>
        eachCopy(pid, loan.loan.id, (d, at) => {
          d.loans![at].adjustments = d.loans![at].adjustments.filter((a) => a.id !== adjustmentId);
        }),
      );
      return true;
    },
    add_loan_insurance: ({ profileId, loanId, period }) => {
      const p: LoanInsurancePeriod = { id: newId(), loan_id: loanId, ...checkPeriod(period), modified_at: stamp() };
      atomically(() => eachCopy(profileId || current, loanId, (d, at) => void d.loans![at].insurance_periods.push({ ...p })));
      return clone(p);
    },
    update_loan_insurance: ({ profileId, periodId, period }) => {
      const pid = profileId || current;
      const loan = (profileData(pid).loans ?? []).find((l) => l.insurance_periods.some((x) => x.id === periodId));
      if (!loan) throw new ApiError(404, `Assurance introuvable : « ${periodId} »`);
      const p: LoanInsurancePeriod = { id: periodId, loan_id: loan.loan.id, ...checkPeriod(period), modified_at: stamp() };
      atomically(() =>
        eachCopy(pid, loan.loan.id, (d, at) => {
          d.loans![at].insurance_periods = d.loans![at].insurance_periods.map((x) => (x.id === periodId ? { ...p } : x));
        }),
      );
      return clone(p);
    },
    delete_loan_insurance: ({ profileId, periodId }) => {
      const pid = profileId || current;
      const loan = (profileData(pid).loans ?? []).find((l) => l.insurance_periods.some((x) => x.id === periodId));
      if (!loan) throw new ApiError(404, `Assurance introuvable : « ${periodId} »`);
      atomically(() =>
        eachCopy(pid, loan.loan.id, (d, at) => {
          d.loans![at].insurance_periods = d.loans![at].insurance_periods.filter((x) => x.id !== periodId);
        }),
      );
      return true;
    },

    // --- titres
    add_position: ({ accountId, ticker, label, shares, avgCost }) => {
      const d = cur();
      accountOf(d, accountId);
      const position: Position = {
        id: newId(), account_id: accountId, ticker, label, shares, avg_cost: avgCost,
        shares_history: [{ date: today(), shares }], asset_class: null,
      };
      d.positions.push(position);
      repricePosition(d, position);
      return clone(position);
    },
    update_position: ({ positionId, shares, avgCost }) => {
      const d = cur();
      const p = findPosition(d, positionId);
      if (!p) return false;
      p.shares = shares;
      p.avg_cost = avgCost;
      p.shares_history = [...(p.shares_history ?? []).filter((s) => s.date !== today()), { date: today(), shares }];
      repricePosition(d, p);
      return true;
    },
    set_position_asset_class: ({ positionId, assetClass }) => {
      const d = cur();
      const p = findPosition(d, positionId);
      if (!p) return false;
      p.asset_class = assetClass ?? null;
      const line = d.portfolios[p.account_id]?.lines.find((l) => l.position.id === positionId);
      if (line) line.position = p;
      return true;
    },
    delete_position: ({ positionId }) => {
      const d = cur();
      const p = findPosition(d, positionId);
      if (!p) return false;
      d.positions = d.positions.filter((x) => x.id !== positionId);
      repricePosition(d, p, true);
      dropPlansWhere(current, (x) => x.position_id === positionId);
      return true;
    },

    // --- opérations atomiques
    apply_operation: ({ profileId, ops, replaces, expectedCash, confirms = [] }) => {
      const pid = profileId || current;
      profileData(pid);
      if (ops.length === 0 && !replaces?.length && confirms.length === 0) throw invalid("Aucune opération");
      const other = confirms.find((c) => c.profile_id && c.profile_id !== pid);
      if (other) throw invalid(`Échéance d'un autre profil (« ${other.profile_id} ») : une requête par profil`);
      return clone(atomically(() => {
        checkExpectedCash(pid, ops, expectedCash);
        const order = (replaces ?? []).map((id) => {
          const at = (profileData(pid).operations ?? []).findIndex((o) => o.id === id);
          if (at < 0) throw new ApiError(404, `Opération introuvable : « ${id} »`);
          return { id, at };
        });
        for (const { id } of order.sort((a, b) => b.at - a.at)) {
          undoOp(pid, id);
          releaseOccurrence(pid, id);
        }
        // Les échéances d'abord (plan_ops.rs::apply_with_confirms), puis le relevé qui les contient.
        const confirmed = confirms.map((c) => confirmIn(pid, c.plan_id, c.date, c.overrides).operation);
        const created = [...confirmed, ...ops.map((op) => applyOp(pid, op, newId()))];
        dropPlansOfGoneLines(pid);
        return created;
      }));
    },
    update_operation: ({ profileId, operationId, op, expectedCash }) => {
      const pid = profileId || current;
      return clone(atomically(() => {
        checkExpectedCash(pid, [op], expectedCash);
        const { record, at } = undoOp(pid, operationId);
        const created = record.effects.find((e) => e.type === "position_created");
        const reuse = created?.type === "position_created" && op.kind === "buy" && op.new_line ? created.position_id : undefined;
        const next = applyOp(pid, op, operationId, reuse);
        next.created_at = record.created_at;
        for (const h of Object.values(data)) {
          const i = (h.operations ?? []).findIndex((o) => o.id === operationId);
          if (i < 0) continue;
          const [moved] = h.operations!.splice(i, 1);
          moved.created_at = record.created_at;
          h.operations!.splice(Math.min(at, h.operations!.length), 0, moved);
        }
        dropPlansOfGoneLines(pid);
        return next;
      }));
    },
    delete_operation: ({ profileId, operationId }) => {
      const pid = profileId || current;
      atomically(() => {
        undoOp(pid, operationId);
        releaseOccurrence(pid, operationId);
        dropPlansOfGoneLines(pid);
      });
      return true;
    },

    // Alertes vues, par personne : en mémoire, comme le reste de la démo.
    get_seen_insights: ({ profileId }) => ({ seen: { ...(seenInsights[profileId] ?? {}) } }),
    mark_insights_seen: ({ profileId, add = [], remove = [] }) => {
      const next = { ...(seenInsights[profileId] ?? {}) };
      for (const k of remove) delete next[k];
      for (const k of add) next[k] ??= today();
      seenInsights[profileId] = next;
      return { seen: { ...next } };
    },
    set_ticker_zones: ({ profileId, ticker, zones }) => {
      const d = profileData(profileId || current);
      const next = { ...(d.ticker_zones ?? {}) };
      if (zones.length > 0) next[ticker] = clone(zones);
      else delete next[ticker];
      d.ticker_zones = next;
      return true;
    },
    // --- Marchés (market_ops.rs, candles.rs)
    follow_stock: ({ profileId, ticker, label }) => {
      const d = profileData(profileId || current);
      const t = cleanTicker(ticker);
      const l = label.trim();
      if (!l || [...l].length > 80) throw invalid("Nom du titre manquant ou trop long");
      const list = (d.watchlist ??= []);
      if (list.some((w) => w.ticker === t)) throw conflict("Déjà suivi");
      if (list.length >= 20) throw conflict("20 titres suivis au plus");
      const item: WatchItem = { ticker: t, label: l, added_at: today(), modified_at: new Date().toISOString() };
      list.push(item);
      return clone(item);
    },
    unfollow_stock: ({ profileId, ticker }) => {
      const d = profileData(profileId || current);
      const list = d.watchlist ?? [];
      if (!list.some((w) => w.ticker === ticker)) throw new ApiError(404, `Titre non suivi : « ${ticker} »`);
      d.watchlist = list.filter((w) => w.ticker !== ticker);
      if (!d.positions.some((p) => p.ticker === ticker && p.shares > 0)) d.price_alerts = (d.price_alerts ?? []).filter((a) => a.ticker !== ticker);
      return true;
    },
    set_price_alert: ({ profileId, ticker, direction, price }) => {
      const d = profileData(profileId || current);
      const t = cleanTicker(ticker);
      const rounded = Math.round(price * 10_000) / 10_000;
      if (!Number.isFinite(rounded) || rounded <= 0) throw invalid("Le seuil doit être positif");
      const alert: PriceAlert = { ticker: t, direction, price: rounded, modified_at: new Date().toISOString() };
      const list = (d.price_alerts ??= []);
      const at = list.findIndex((a) => a.ticker === t);
      if (at >= 0) list[at] = alert;
      else list.push(alert);
      return clone(alert);
    },
    delete_price_alert: ({ profileId, ticker }) => {
      const d = profileData(profileId || current);
      if (!(d.price_alerts ?? []).some((a) => a.ticker === ticker)) throw new ApiError(404, `Pas d'alerte sur « ${ticker} »`);
      d.price_alerts = d.price_alerts!.filter((a) => a.ticker !== ticker);
      return true;
    },
    get_candles: ({ ticker }) => ({ ticker, currency: "EUR", candles: syntheticCandles(ticker, anchorOf(ticker), today()) }),
    // --- projets et réserve (project_ops.rs)
    add_project: ({ profileId, project }) => {
      const created = projectFrom(project, newId());
      checkSale(created.sale);
      (profileData(profileId || current).projects ??= []).push(created);
      return clone(created);
    },
    update_project: ({ profileId, projectId, project }) => {
      const list = profileData(profileId || current).projects ?? [];
      const at = list.findIndex((p) => p.id === projectId);
      const next = projectFrom(project, projectId);
      if (at < 0) throw projectNotFound(projectId);
      checkSale(next.sale);
      const pid = profileId || current;
      // Devenu Patrimoine : plus aucune part, chez personne ; plus commun :
      // l'argent que l'autre y avait mis de côté est libéré.
      if (next.kind === "net_worth") dropParts(pid, projectId, true);
      else if (list[at].shared && !next.shared) dropParts(pid, projectId, false);
      list[at] = { ...next, status: list[at].status, done_at: list[at].done_at };
      return clone(list[at]);
    },
    delete_project: ({ profileId, projectId }) => {
      const pid = profileId || current;
      const d = profileData(pid);
      if (!(d.projects ?? []).some((p) => p.id === projectId)) throw projectNotFound(projectId);
      d.projects = d.projects!.filter((p) => p.id !== projectId);
      unpinOwn(d, projectId);
      dropParts(pid, projectId, true);
      return true;
    },
    set_project_parts: ({ profileId, projectProfileId, projectId, parts }) => {
      const pid = profileId || current;
      const d = profileData(pid);
      const stored = partsFrom(parts, projectProfileId, projectId);
      const project = (data[projectProfileId]?.projects ?? []).find((p) => p.id === projectId);
      if (!project) throw projectNotFound(projectId);
      if (project.status !== "active") throw invalid("Projet terminé");
      if (projectProfileId !== pid && !project.shared) throw invalid("Projet personnel d'un autre profil");
      if (project.kind === "net_worth") throw invalid("Un objectif patrimoine n'a pas de parts");
      const unknown = stored.find((p) => !d.accounts.some((a) => a.id === p.account_id));
      if (unknown) throw new ApiError(404, `Compte introuvable : « ${unknown.account_id} »`);
      d.project_parts = [
        ...(d.project_parts ?? []).filter((x) => !(x.project_profile_id === projectProfileId && x.project_id === projectId)),
        ...stored,
      ];
      return clone(stored);
    },
    finish_project: ({ profileId, projectId, request }) => {
      const pid = profileId || current;
      if (!request.spent && request.withdrawals.length > 0) throw invalid("Rien à retirer : l'argent est conservé");
      return clone(atomically(() => {
        const project = (profileData(pid).projects ?? []).find((p) => p.id === projectId);
        if (!project) throw projectNotFound(projectId);
        if (project.status !== "active") throw invalid("Projet déjà terminé");
        for (const w of request.withdrawals) {
          if (w.profile_id !== pid && !project.shared) throw invalid("Projet personnel d'un autre profil");
          applyOp(w.profile_id, { kind: "withdrawal", account_id: w.account_id, date: request.date, amount: w.amount }, newId());
        }
        unpinOwn(profileData(pid), projectId);
        Object.assign(project, { status: "done", done_at: request.date, modified_at: new Date().toISOString() });
        return project;
      }));
    },
    set_project_reserve: ({ profileId, amount }) => {
      const value = round2(amount);
      if (!Number.isFinite(amount) || value < 0) throw invalid("La réserve doit être positive ou nulle");
      profileData(profileId || current).project_reserve = value;
      return value;
    },
    set_pinned_project: ({ profileId, pin }) => {
      const pid = profileId || current;
      const d = profileData(pid);
      if (pin === null) {
        d.pinned_project = null;
        return null;
      }
      const owner = pin.project_profile_id ?? pid;
      const project = (data[owner]?.projects ?? []).find((p) => p.id === pin.project_id);
      if (!project) throw projectNotFound(pin.project_id);
      if (project.status !== "active") throw invalid("Projet terminé");
      if (owner !== pid && !project.shared) throw invalid("Projet personnel d'un autre profil");
      d.pinned_project = { project_profile_id: owner === pid ? null : owner, project_id: pin.project_id };
      return clone(d.pinned_project);
    },
    // --- abonnements de consommation (subscription_ops.rs)
    add_subscription: ({ profileId, subscription }) => {
      const created = subscriptionFrom(subscription, newId());
      (profileData(profileId || current).subscriptions ??= []).push(created);
      return clone(created);
    },
    update_subscription: ({ profileId, subscriptionId, subscription }) => {
      const list = profileData(profileId || current).subscriptions ?? [];
      const at = list.findIndex((s) => s.id === subscriptionId);
      const next = subscriptionFrom(subscription, subscriptionId);
      if (at < 0) throw subscriptionNotFound(subscriptionId);
      list[at] = next;
      return clone(next);
    },
    delete_subscription: ({ profileId, subscriptionId }) => {
      const d = profileData(profileId || current);
      if (!(d.subscriptions ?? []).some((s) => s.id === subscriptionId)) throw subscriptionNotFound(subscriptionId);
      d.subscriptions = d.subscriptions!.filter((s) => s.id !== subscriptionId);
      return true;
    },
    // --- versements programmés (plan_ops.rs) : une échéance n'est enregistrée
    // que confirmée (avec son opération) ou passée.
    add_plan: ({ profileId, plan }) => {
      const d = profileData(profileId || current);
      const created = planFrom(d, plan, newId());
      (d.plans ??= []).push(created);
      return clone(created);
    },
    update_plan: ({ profileId, planId, plan }) => {
      const d = profileData(profileId || current);
      const at = (d.plans ?? []).findIndex((p) => p.id === planId);
      if (at < 0) throw planNotFound(planId);
      const next = planFrom(d, plan, planId);
      if (d.plans![at].paused && !next.paused && next.start_date < today()) next.start_date = today();
      d.plans![at] = next;
      return clone(next);
    },
    delete_plan: ({ profileId, planId }) => {
      const pid = profileId || current;
      planOf(pid, planId);
      dropPlansWhere(pid, (p) => p.id === planId);
      return true;
    },
    confirm_plan_occurrence: ({ profileId, planId, date, overrides }) =>
      clone(atomically(() => confirmIn(profileId || current, planId, date, overrides))),
    skip_plan_occurrence: ({ profileId, planId, date }) => {
      const pid = profileId || current;
      const plan = planOf(pid, planId);
      checkDue(pid, plan, date);
      const occurrence: PlanOccurrence = { plan_id: plan.id, date, status: "skipped" };
      occurrencesOf(pid).push(occurrence);
      return clone(occurrence);
    },
    unskip_plan_occurrence: ({ profileId, planId, date }) => {
      const pid = profileId || current;
      planOf(pid, planId);
      const at = occurrencesOf(pid).findIndex((o) => o.plan_id === planId && o.date === date);
      if (at < 0) throw new ApiError(404, `Pas d'échéance passée le ${frDay(date)}`);
      if (occurrencesOf(pid)[at].status === "confirmed") {
        throw conflict(`Échéance du ${frDay(date)} confirmée : supprime son opération du journal du compte`);
      }
      occurrencesOf(pid).splice(at, 1);
      return true;
    },
    confirm_plan_occurrences: ({ profileId, items, interest = [] }) => {
      if (items.length === 0 && interest.length === 0) throw invalid("Aucune échéance à confirmer");
      const pid = profileId || current;
      return clone(atomically((): ConfirmedOccurrence[] => [
        ...items.map((i) => confirmIn(i.profile_id || pid, i.plan_id, i.date, i.overrides)),
        // Intérêts de fin d'année (plan_ops.rs::interest_in) : une opération au 31/12, sur un livret réglementé.
        ...interest.map((i) => {
          const owner = i.profile_id || pid;
          const envelope = accountOf(profileData(owner), i.account_id).envelope_type;
          if (!["livret_a", "ldds", "lep"].includes(envelope)) throw invalid("Intérêts de fin d'année : un Livret A, un LDDS ou un LEP");
          return { operation: applyOp(owner, { kind: "interest", account_id: i.account_id, date: `${i.year}-12-31`, amount: i.amount }, newId()) };
        }),
      ]));
    },

    // --- fiscalité et foyer (le foyer est commun à l'instance)
    set_household: ({ household }) => {
      const h = clone(household);
      const idx = households.findIndex((x) => x.id === h.id);
      if (idx >= 0) households[idx] = h;
      else households.push(h);
      return true;
    },
    delete_household: ({ householdId }) => {
      households = households.filter((h) => h.id !== householdId);
      return true;
    },
    simulate_per_contribution: ({ householdId, extra }): SimResult =>
      demoSimulate(households, householdId, extra, data, today().slice(0, 4)),
    // --- partage : la démo est l'instance du propriétaire ; les liens vivent en mémoire.
    whoami: () => ({ owner: true, profile_ids: null, household_id: null }),
    list_shares: () => clone(shares),
    create_share: ({ label, profileId, householdId, expiresAt }): ShareLink => {
      const link: ShareLink = {
        id: `demo-share-${shares.length + 1}`,
        token: `demo-${shares.length + 1}`,
        label,
        created_at: new Date().toISOString(),
        expires_at: expiresAt ?? null,
        profile_id: profileId ?? null,
        household_id: householdId ?? null,
      };
      shares = [...shares, link];
      return clone(link);
    },
    list_imports: () => [],
    undo_import: () => {
      throw conflict("Aucun import à annuler dans la démo.");
    },
    revoke_share: ({ id }) => {
      shares = shares.filter((s) => s.id !== id);
      return null;
    },
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (cmd: string, args?: Record<string, any>) => {
    // Même dispatch dynamique que web-invoke.ts (cf. son commentaire).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = handlers[cmd as WebCommand] as ((a: any) => unknown) | undefined;
    if (!handler) throw new Error(`Unknown invoke command in demo: ${cmd}`);
    return handler(args);
  };
}
