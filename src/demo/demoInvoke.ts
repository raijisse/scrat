import type { CommandMap, WebCommand } from "../command-map";
import type {
  Account, DailyPoint, DashboardData, Entry, Household, Portfolio, PortfolioLine, Position, Profile,
  Property, PropertyUpdate, SearchResult, ShareLink, SimResult,
} from "../types";
import { todayLocalIso } from "../utils/dates";

/**
 * Backend de la démo publique : le même contrat que web-invoke.ts, servi en
 * mémoire à partir de réponses get_all_data figées (foyer fictif).
 *
 * Lectures : copies des données. Écritures : appliquées en mémoire pour que
 * l'interface réagisse (relevé, objectif, compte, position, bien, foyer), sans
 * refaire les calculs du serveur : soldes, patrimoine et courbes bougent de
 * l'écart saisi, les indicateurs dérivés (rendements, projections, fiscalité)
 * restent ceux du jeu de données. Rien ne sort de la page, rien n'est gardé.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

/** Une fonction par commande du front : en oublier une ne compile pas. */
type Handlers = { [C in WebCommand]: (args: CommandMap[C]) => unknown };

export interface DemoSeed {
  profiles: Profile[];
  data: Record<string, DashboardData>;
}

export interface DemoOptions {
  /** Date du jour (AAAA-MM-JJ) ; injectée par les tests. */
  today?: () => string;
}

export const DEMO_RESTORE_REFUSED = "Restauration indisponible dans la démo : rien n'y est enregistré.";

const clone = <T,>(x: T): T => structuredClone(x);

function latestEntry(entries: Entry[], accountId: string): Entry | undefined {
  let best: Entry | undefined;
  for (const e of entries) {
    if (e.account_id !== accountId) continue;
    if (!best || e.date > best.date || (e.date === best.date && (e.modified_at ?? "") >= (best.modified_at ?? ""))) best = e;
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
  pf.total_value = pf.lines.reduce((t, l) => t + (l.market_value ?? 0), 0);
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
    dividends_received: [],
  };
}

/** Champs « stockés » d'un profil, au format d'une sauvegarde Scrat. */
function rawProfileData(d: DashboardData, year: number) {
  return {
    schema_version: 1,
    accounts: d.accounts,
    entries: d.entries,
    properties: d.properties,
    property_updates: d.property_updates,
    objective_deadline: `${year}-12-31`,
    badges: d.badges,
    ultimate_target: d.ultimate_target,
    currency: d.currency,
    positions: d.positions,
    portfolio_snapshots: d.portfolio_snapshots,
    projection_interest_enabled: d.projection_interest_enabled ?? false,
    projection_interest_rate: d.projection_interest_rate ?? 0.03,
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

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function createDemoInvoke(seed: DemoSeed, opts: DemoOptions = {}): InvokeFn {
  const today = opts.today ?? todayLocalIso;
  const profiles: Profile[] = clone(seed.profiles);
  const data: Record<string, DashboardData> = clone(seed.data);
  let households: Household[] = clone(Object.values(seed.data)[0]?.households ?? []);
  let shares: ShareLink[] = [];
  let current = profiles[0]?.id ?? "";
  let seq = 0;
  const newId = () => `demo-${Date.now().toString(36)}-${++seq}`;
  const stamp = () => new Date().toISOString();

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
        const l = pf.lines.find((x) => x.position.ticker === ticker && x.current_price != null);
        if (l) return { price: l.current_price!, change: l.change_pct };
      }
    }
    return null;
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
      const known = old?.current_price != null ? { price: old.current_price, change: old.change_pct } : knownPrice(position.ticker);
      const line = priceLine(position, known?.price ?? position.avg_cost, known?.change ?? null);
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
    delete_profile: ({ profileId }) => {
      if (!profiles.some((p) => p.id === profileId)) throw new Error(`Profil inconnu : « ${profileId} »`);
      if (profiles.length <= 1) throw new Error("Impossible de supprimer le dernier profil");
      profiles.splice(profiles.findIndex((p) => p.id === profileId), 1);
      delete data[profileId];
      if (current === profileId) current = "";
      return { deleted: profileId, trash: "démo" };
    },

    // --- lecture
    get_all_data: (args) => clone({ ...profileData(args?.profileId ?? current), households }),
    get_badges: () => clone(cur().badges ?? {}),
    unlock_badge: () => false,
    get_portfolio: ({ accountId }) => clone(cur().portfolios[accountId] ?? emptyPortfolio()),
    search_ticker: ({ query }) => {
      const q = fold(query.trim());
      const seen = new Map<string, SearchResult>();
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
        schema_version: 1,
        app_version: "démo",
        exported_at: stamp(),
        profiles,
        data: Object.fromEntries(Object.entries(data).map(([id, d]) => [id, rawProfileData(d, year)])),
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
    add_account: ({ label, envelopeType, initialBalance, target, openingDate, totalDeposits }) => {
      const d = cur();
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
    update_account: ({ accountId, label, envelopeType, openingDate, initialBalance, totalDeposits }) => {
      const d = cur();
      const a = d.accounts.find((x) => x.id === accountId);
      if (!a) return false;
      const before = cashOf(d, accountId);
      Object.assign(a, {
        label, envelope_type: envelopeType, opening_date: openingDate ?? null,
        initial_balance: initialBalance, needs_typing: false,
      });
      if (totalDeposits != null) a.total_deposits = totalDeposits;
      else delete a.total_deposits;
      shiftAccount(d, accountId, today(), cashOf(d, accountId) - before);
      return true;
    },
    delete_account: ({ accountId }) => {
      const d = cur();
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
      d.projection.per_account = d.projection.per_account.filter((p) => p.account_id !== accountId);
      d.snapshots = d.snapshots.filter((s) => s.account_id !== accountId);
      d.envelope_summaries = d.envelope_summaries.filter((s) => s.account_id !== accountId);
      d.maturities = d.maturities.filter((m) => m.account_id !== accountId);
      d.dividends_received = d.dividends_received.filter((x) => x.account_id !== accountId);
      delete d.portfolios[accountId];
      delete d.account_history[accountId];
      delete d.account_returns[accountId];
      for (const k of Object.keys(d.portfolio_snapshots)) if (k.endsWith(`_${accountId}`)) delete d.portfolio_snapshots[k];
      retarget(d);
      return true;
    },
    set_account_target: ({ accountId, target }) => {
      const d = cur();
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
    set_pace_override: ({ accountId, month, included }) => {
      const proj = cur().projection.per_account.find((p) => p.account_id === accountId);
      const months = proj?.pace_months ?? [];
      const m = months.find((x) => x.month === month);
      if (!proj || !m) return true;
      m.excluded = !included;
      m.auto = false;
      if (months.every((x) => x.excluded)) months.forEach((x) => { x.excluded = false; });
      const kept = months.filter((x) => !x.excluded);
      proj.monthly_avg_contribution = kept.length ? kept.reduce((t, x) => t + x.contribution, 0) / kept.length : 0;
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
    set_account_asset_class: ({ accountId, assetClass }) => {
      const a = cur().accounts.find((x) => x.id === accountId);
      if (!a) return false;
      a.asset_class = assetClass ?? null;
      return true;
    },
    set_currency: ({ currency }) => {
      cur().currency = currency;
      return currency;
    },
    set_projection_interest: ({ enabled, rate }) => {
      const d = cur();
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
    add_property: ({ label, purchasePrice, share }) => {
      const d = cur();
      const property: Property = { id: newId(), label, purchase_price: purchasePrice, share };
      d.properties.push(property);
      const equity = purchasePrice * share;
      d.net_worth.properties.push({
        property_id: property.id, label, purchase_price: purchasePrice, estimated_value: purchasePrice, crd: 0, share, equity,
      });
      d.net_worth.total_equity += equity;
      d.net_worth.total += equity;
      shiftSeries(d.history, today(), equity);
      return clone(property);
    },
    add_property_update: ({ propertyId, date, estimatedValue, crd }) => {
      const d = cur();
      const property = d.properties.find((p) => p.id === propertyId);
      if (!property) throw new Error(`Bien inconnu : « ${propertyId} »`);
      const isLatest = d.property_updates.every((u) => u.property_id !== propertyId || u.date <= date);
      const update: PropertyUpdate = { id: newId(), property_id: propertyId, date, estimated_value: estimatedValue, crd };
      d.property_updates.push(update);
      const summary = d.net_worth.properties.find((s) => s.property_id === propertyId);
      if (isLatest && summary) {
        const equity = (estimatedValue - crd) * summary.share;
        const delta = equity - summary.equity;
        Object.assign(summary, { estimated_value: estimatedValue, crd, equity });
        d.net_worth.total_equity += delta;
        d.net_worth.total += delta;
        if (delta) shiftSeries(d.history, date, delta);
      }
      return clone(update);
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
      return true;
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
    simulate_per_contribution: ({ householdId, extra }): SimResult => {
      const rate = cur().tax_savings?.find((t) => t.household_id === householdId)?.marginal_rate ?? 0.3;
      return { saving: Math.round(extra * rate), marginal_rate: rate, deductible_capped: false };
    },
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
