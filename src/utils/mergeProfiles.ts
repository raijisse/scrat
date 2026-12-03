import type {
  Allocation,
  AllocationSlice,
  DailyPoint,
  DashboardData,
  DashboardLoan,
  Op,
  OpEffect,
  OperationRecord,
  PerfStat,
  PeriodPerf,
  PropertySummary,
} from "../types";
import { deaccent } from "./profileId";
import { sumStepHold } from "./stepHold";
import { computePeriodPerf } from "./householdPerf";
import { mergeLevels } from "./benchmark";
import { mergeRebalance } from "./rebalance";

export type ProfilePart = { profileId: string; data: DashboardData };

export type MergeResult =
  | { ok: true; data: DashboardData }
  | { ok: false; reason: "currency"; profileId: string; currency: string };

/** Trim, minuscules, sans accents : clé de rapprochement des libellés
 *  (biens immobiliers, comptes « other » / crypto) entre profils. */
export function normalizeLabel(s: string): string {
  return deaccent(s.trim()).toLowerCase();
}

const PERIODS: (keyof PeriodPerf)[] = ["m1", "m3", "y1", "ytd", "all"];

/** Préfixe un id par l'id du profil : `<profil>:<id>`. */
const px = (profileId: string, id: string) => `${profileId}:${id}`;

function prefixKeys<T>(profileId: string, rec: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [px(profileId, k), v]));
}

/** Ids d'une opération préfixés comme le reste du foyer : ses saisies et ses
 *  lignes se retrouvent dans les données fusionnées. Le bien d'un relevé
 *  appartient au profil de sa cible, pas forcément à celui du journal. */
function prefixOperation(o: OperationRecord, p: (id: string) => string): OperationRecord {
  const r: Op = o.request;
  let request: Op;
  switch (r.kind) {
    case "property_valuation":
      request = { ...r, targets: r.targets.map((t) => ({ ...t, property_id: px(t.profile_id, t.property_id) })) };
      break;
    case "position_fix":
      request = { ...r, position_id: p(r.position_id) };
      break;
    case "buy":
      request = { ...r, account_id: p(r.account_id), ...(r.position_id ? { position_id: p(r.position_id) } : {}) };
      break;
    case "sell":
      request = { ...r, account_id: p(r.account_id), position_id: p(r.position_id) };
      break;
    case "dividend":
      request = { ...r, account_id: p(r.account_id), ...(r.reinvest ? { reinvest: { ...r.reinvest, position_id: p(r.reinvest.position_id) } } : {}) };
      break;
    case "releve":
      request = { ...r, account_id: p(r.account_id), ...(r.positions ? { positions: r.positions.map((l) => ({ ...l, position_id: p(l.position_id) })) } : {}) };
      break;
    default:
      request = { ...r, account_id: p(r.account_id) };
  }
  const effect = (e: OpEffect): OpEffect => {
    switch (e.type) {
      case "entry": return { ...e, entry_id: p(e.entry_id) };
      case "total_deposits": return { ...e, account_id: p(e.account_id) };
      case "property_update": return { ...e, update_id: px(e.profile_id, e.update_id) };
      // Un cours saisi vise un ticker, pas un id : rien à préfixer.
      case "manual_quote": return e;
      default: return { ...e, position_id: p(e.position_id) };
    }
  };
  return { ...o, id: p(o.id), ...(o.account_id ? { account_id: p(o.account_id) } : {}), request, effects: o.effects.map(effect) };
}

/** Un prêt du foyer : ids préfixés comme son bien. Un bien commun a une copie
 *  du prêt par profil (même id d'origine) : chacune suit sa copie du bien et
 *  compte pour sa quote-part (utils/propertyEquity). */
function prefixLoan(l: DashboardLoan, p: (id: string) => string): DashboardLoan {
  const id = p(l.loan.id);
  return {
    loan: { ...l.loan, id, ...(l.loan.property_id ? { property_id: p(l.loan.property_id) } : {}) },
    adjustments: l.adjustments.map((a) => ({ ...a, id: p(a.id), loan_id: id })),
    insurance_periods: l.insurance_periods.map((x) => ({ ...x, id: p(x.id), loan_id: id })),
    view: { ...l.view, loan_id: id },
  };
}

/** Préfixe tout ce qui est indexé par id de compte / de bien (cf. spec
 *  « Collision d'ids » : `default_data()` sème les mêmes ids dans chaque profil). */
function prefixPart({ profileId, data }: ProfilePart): DashboardData {
  const p = (id: string) => px(profileId, id);
  return {
    ...data,
    accounts: data.accounts.map((a) => ({ ...a, id: p(a.id) })),
    entries: data.entries.map((e) => ({ ...e, id: p(e.id), account_id: p(e.account_id), ...(e.operation_id ? { operation_id: p(e.operation_id) } : {}) })),
    projection: {
      ...data.projection,
      per_account: data.projection.per_account.map((a) => ({ ...a, account_id: p(a.account_id) })),
    },
    snapshots: data.snapshots.map((s) => ({ ...s, account_id: p(s.account_id) })),
    properties: data.properties.map((pr) => ({ ...pr, id: p(pr.id) })),
    net_worth: {
      ...data.net_worth,
      properties: data.net_worth.properties.map((pr) => ({ ...pr, property_id: p(pr.property_id) })),
    },
    positions: data.positions.map((pos) => ({ ...pos, id: p(pos.id), account_id: p(pos.account_id) })),
    portfolios: Object.fromEntries(
      Object.entries(data.portfolios).map(([k, pf]) => [
        p(k),
        {
          ...pf,
          lines: pf.lines.map((l) => ({
            ...l,
            position: { ...l.position, id: p(l.position.id), account_id: p(l.position.account_id) },
          })),
        },
      ]),
    ),
    property_updates: data.property_updates.map((u) => ({ ...u, id: p(u.id), property_id: p(u.property_id), ...(u.operation_id ? { operation_id: p(u.operation_id) } : {}) })),
    operations: (data.operations ?? []).map((o) => prefixOperation(o, p)),
    loans: (data.loans ?? []).map((l) => prefixLoan(l, p)),
    plans: (data.plans ?? []).map((x) => ({ ...x, id: p(x.id), account_id: p(x.account_id), ...(x.position_id ? { position_id: p(x.position_id) } : {}) })),
    subscriptions: (data.subscriptions ?? []).map((s) => ({ ...s, id: p(s.id) })),
    projects: (data.projects ?? []).map((x) => ({ ...x, id: p(x.id) })),
    project_parts: (data.project_parts ?? []).map((x) => ({ ...x, account_id: p(x.account_id) })),
    // zones par profil : la clé « profil:ticker » garde celles de chacun
    ticker_zones: prefixKeys(profileId, data.ticker_zones ?? {}),
    due_occurrences: (data.due_occurrences ?? []).map((o) => ({
      ...o, plan_id: p(o.plan_id), account_id: p(o.account_id),
      proposal: { ...o.proposal, ...(o.proposal.position_id ? { position_id: p(o.proposal.position_id) } : {}) },
    })),
    // clés « YYYY-MM_<account_id> » : on ne préfixe que la partie compte
    portfolio_snapshots: Object.fromEntries(
      Object.entries(data.portfolio_snapshots).map(([k, v]) => {
        const i = k.indexOf("_");
        return [i < 0 ? p(k) : `${k.slice(0, i)}_${p(k.slice(i + 1))}`, v];
      }),
    ),
    envelope_summaries: data.envelope_summaries.map((e) => ({ ...e, account_id: p(e.account_id) })),
    allocation: data.allocation && {
      ...data.allocation,
      unclassified: data.allocation.unclassified.map((u) => ({ ...u, id: p(u.id) })),
    },
    maturities: data.maturities.map((m) => ({ ...m, account_id: p(m.account_id) })),
    account_history: prefixKeys(profileId, data.account_history),
    account_returns: prefixKeys(profileId, data.account_returns),
    dividends_received: data.dividends_received.map((d) => ({ ...d, account_id: p(d.account_id) })),
  };
}

/** Biens fusionnés par libellé normalisé : quote-parts et fonds propres sommés ;
 *  valeur estimée / CRD / prix d'achat = ceux du profil dont la dernière mise à
 *  jour du bien est la plus récente (à défaut, du premier profil qui le porte).
 *  Les montants passent tels quels : seul utils/propertyEquity les lit. */
function mergeProperties(parts: DashboardData[]): PropertySummary[] {
  const groups = new Map<string, { summary: PropertySummary; lastUpdate: string }[]>();
  for (const part of parts) {
    for (const s of part.net_worth.properties) {
      const dates = part.property_updates.filter((u) => u.property_id === s.property_id).map((u) => u.date);
      const lastUpdate = dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : "";
      const key = normalizeLabel(s.label);
      groups.set(key, [...(groups.get(key) ?? []), { summary: s, lastUpdate }]);
    }
  }
  return [...groups.values()].map((members) => {
    // reduce strict (>) : à date égale, le premier profil garde la main
    const ref = members.reduce((best, m) => (m.lastUpdate > best.lastUpdate ? m : best));
    return {
      ...ref.summary,
      share: members.reduce((t, m) => t + m.summary.share, 0),
      equity: members.reduce((t, m) => t + m.summary.equity, 0),
    };
  });
}

function mergeAllocation(parts: DashboardData[]): Allocation | undefined {
  const allocs = parts.map((p) => p.allocation).filter((a): a is Allocation => !!a);
  if (allocs.length === 0) return undefined;
  const total = allocs.reduce((t, a) => t + a.total, 0);
  const amounts = new Map<AllocationSlice["asset_class"], number>();
  for (const a of allocs) {
    for (const s of a.slices) amounts.set(s.asset_class, (amounts.get(s.asset_class) ?? 0) + s.amount);
  }
  // pct en [0, 100], « À classer » inclus au dénominateur (cf. allocation.rs)
  const slices = [...amounts.entries()]
    .map(([asset_class, amount]) => ({ asset_class, amount, pct: total > 0 ? (amount / total) * 100 : 0 }))
    .sort((a, b) => b.amount - a.amount);
  return { slices, unclassified: allocs.flatMap((a) => a.unclassified), total, rebalance: mergeRebalance(allocs) };
}

/** Repli quand le XIRR du foyer n'est pas calculable (cf. computePeriodPerf) :
 *  le gain en € s'additionne, un % ne s'additionne pas → masqué plutôt
 *  qu'un ratio d'une autre nature que celui des profils (finding calc08). */
function sumGainOnly(stats: (PerfStat | null)[]): PerfStat | null {
  const present = stats.filter((s): s is PerfStat => !!s);
  if (present.length === 0) return null;
  return {
    gain_eur: present.reduce((t, s) => t + s.gain_eur, 0),
    gain_pct: null,
    return_annualized: null,
    return_cumulative: null,
    return_span_days: null,
  };
}

/** Somme step-hold des historiques, à partir du jour où TOUS les profils ont
 *  un point : avant, un profil pas encore suivi comptait 0 et son arrivée
 *  dessinait une marche fantôme (+87 k€ en un jour, finding calc02). */
export function mergeHistories(series: DailyPoint[][]): DailyPoint[] {
  const firsts = series
    .filter((s) => s.length > 0)
    .map((s) => s.reduce((m, p) => (p.date < m ? p.date : m), s[0].date));
  if (firsts.length === 0) return [];
  const from = firsts.reduce((a, b) => (a > b ? a : b));
  return sumStepHold(series).filter((p) => p.date >= from);
}

/** Fusionne plusieurs DashboardData (cumul de profils). `parts[0]` = profil
 *  courant : référence pour la devise et les champs non fusionnés. */
export function mergeProfiles(parts: ProfilePart[]): MergeResult {
  const base = parts[0].data.currency;
  const mismatch = parts.find((p) => p.data.currency !== base);
  if (mismatch) {
    return { ok: false, reason: "currency", profileId: mismatch.profileId, currency: mismatch.data.currency };
  }

  const ds = parts.map(prefixPart);
  const ref = ds[0];
  const cat = <T>(pick: (d: DashboardData) => T[]) => ds.flatMap(pick);
  const sum = (pick: (d: DashboardData) => number) => ds.reduce((t, d) => t + pick(d), 0);
  const merge = <T>(pick: (d: DashboardData) => Record<string, T>) =>
    Object.assign({}, ...ds.map(pick)) as Record<string, T>;
  // Un foyer fiscal par id : celui d'un couple marié vient de chaque membre ;
  // en couple, chacun apporte le sien (src-tauri/src/foyer_fiscal.rs).
  const byHousehold = <T extends { household_id: string }>(pick: (d: DashboardData) => T[]) =>
    [...new Map(cat(pick).map((x) => [x.household_id, x] as const)).values()];

  const accounts = cat((d) => d.accounts);
  const entries = cat((d) => d.entries);
  const accountHistory = merge((d) => d.account_history);
  const benchmarkLevels = mergeLevels(ds.map((d) => d.benchmark_levels));
  // Même calcul que le serveur, sur l'union des comptes (cf. householdPerf.ts),
  // comparaison aux indices comprise.
  const foyerPerf = computePeriodPerf({ accounts, entries, account_history: accountHistory }, benchmarkLevels);

  return {
    ok: true,
    data: {
      // non fusionnés : pris du profil courant
      ultimate_target: ref.ultimate_target,
      households: ref.households,
      tax_savings: byHousehold((d) => d.tax_savings),
      badges: ref.badges,
      projection_interest_enabled: ref.projection_interest_enabled,
      projection_interest_rate: ref.projection_interest_rate,
      ceiling_status: byHousehold((d) => d.ceiling_status),
      currency: base,

      accounts,
      entries,
      snapshots: cat((d) => d.snapshots),
      properties: cat((d) => d.properties),
      positions: cat((d) => d.positions),
      property_updates: cat((d) => d.property_updates),
      operations: cat((d) => d.operations ?? []),
      loans: cat((d) => d.loans ?? []),
      plans: cat((d) => d.plans ?? []),
      subscriptions: cat((d) => d.subscriptions ?? []),
      projects: cat((d) => d.projects ?? []),
      project_parts: cat((d) => d.project_parts ?? []),
      watchlist: cat((d) => d.watchlist ?? []),
      price_alerts: cat((d) => d.price_alerts ?? []),
      market_quotes: Object.assign({}, ...ds.map((d) => d.market_quotes ?? {})),
      project_reserve: ds.reduce((t, d) => t + (d.project_reserve ?? 0), 0),
      ticker_zones: merge((d) => d.ticker_zones ?? {}),
      due_occurrences: cat((d) => d.due_occurrences ?? []).sort((a, b) => a.date.localeCompare(b.date)),
      envelope_summaries: cat((d) => d.envelope_summaries),
      maturities: cat((d) => d.maturities),
      dividends_received: cat((d) => d.dividends_received),
      portfolios: merge((d) => d.portfolios),
      portfolio_snapshots: merge((d) => d.portfolio_snapshots),
      account_history: accountHistory,
      account_returns: merge((d) => d.account_returns),
      benchmark_levels: benchmarkLevels,

      projection: {
        per_account: cat((d) => d.projection.per_account),
        total_current: sum((d) => d.projection.total_current),
        total_target: sum((d) => d.projection.total_target),
        estimated_target_date: null,
      },
      net_worth: {
        total_savings: sum((d) => d.net_worth.total_savings),
        total_equity: sum((d) => d.net_worth.total_equity),
        total: sum((d) => d.net_worth.total),
        latent_exit_tax: sum((d) => d.net_worth.latent_exit_tax),
        properties: mergeProperties(ds),
      },
      allocation: mergeAllocation(ds),
      history: mergeHistories(ds.map((d) => d.history)),
      period_perf: Object.fromEntries(
        PERIODS.map((k) => [k, foyerPerf?.[k] ?? sumGainOnly(ds.map((d) => d.period_perf[k]))]),
      ) as unknown as PeriodPerf,
    },
  };
}
