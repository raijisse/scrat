import type { Account, AccountProjection, Allocation, AssetClass, DailyPoint, Entry, EnvelopeType, Profile, Property, PropertyUpdate } from "../../types";
import { CLASS_LABELS } from "../../utils";
import { accountName } from "../../utils/alerts";
import { frenchDay, periodStart, propertyAt, type BreakdownRowKey, type GrowthPeriod, type PeriodBreakdown } from "../../utils/growth";
import { fmtSince } from "../../utils/perfDisplay";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { countPointItems } from "../shell/pointItems";
import type { PatrimoineGroup } from "../shell/routes";
// Une seule règle de rangement des comptes, celle de la page Patrimoine.
import { groupOf } from "../patrimoine/patrimoineModel";

/**
 * Logique pure de l'accueil : fenêtres de période, répartition, libellés de la
 * cascade, annotations de la courbe, résumé du point du mois. Dates
 * « AAAA-MM-JJ » ; aucun montant n'est formaté ici (mode confidentialité).
 */

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

// ─── Périodes ────────────────────────────────────────────────────────────────

export const HOME_PERIODS: GrowthPeriod[] = ["1M", "3M", "YTD", "1A", "Tout"];

/** Fenêtre d'une période, ramenée au premier jour suivi : avant lui, tout
 *  compte passerait pour « ajouté » et la hausse vaudrait le patrimoine. */
export function homeWindow(period: GrowthPeriod, today: string, firstDate?: string): { from: string; to: string } {
  const start = periodStart(period, today, firstDate);
  const from = firstDate && firstDate > start ? firstDate : start;
  return { from: from > today ? today : from, to: today };
}

/** « depuis le 1er janvier », « depuis le 3 janvier 2025 ». */
export function sinceLabel(from: string, to: string): string {
  return `depuis le ${frenchDay(from, from.slice(0, 4) !== to.slice(0, 4))}`;
}

/** Complément du titre de la cascade : « de 2026 » pour l'année civile,
 *  sinon « depuis le 11 octobre ». */
export function periodComplement(period: GrowthPeriod, from: string, to: string): string {
  if (period === "YTD" && from.slice(5) === "01-01") return `de ${to.slice(0, 4)}`;
  return sinceLabel(from, to);
}

/** « du 1er janv. au 11 nov. » */
export function spanLabel(from: string, to: string): string {
  return `du ${fmtSince(from, to)} au ${fmtSince(to, to)}`;
}

/**
 * Le backend tient la valeur nette d'un bien AVANT son premier relevé (série
 * bornée en bas, history.rs `value_at`) : la courbe l'inclut dès le premier
 * jour. decompose() le compterait sinon comme « ajouté » pendant la période,
 * et l'écart (toute la valeur du bien) tomberait en valorisation négative.
 * On recale donc le premier relevé de chaque bien au premier jour suivi.
 */
export function alignPropertyUpdates(updates: PropertyUpdate[], firstDate: string | undefined): PropertyUpdate[] {
  if (!firstDate) return updates;
  const first = new Map<string, PropertyUpdate>();
  for (const u of updates) {
    const f = first.get(u.property_id);
    if (!f || u.date < f.date) first.set(u.property_id, u);
  }
  const extra = [...first.values()].filter((u) => u.date > firstDate).map((u) => ({ ...u, id: `${u.id}~held`, date: firstDate }));
  return extra.length ? [...extra, ...updates] : updates;
}

// ─── Point du mois ───────────────────────────────────────────────────────────

/** Date du dernier point fait AVANT le mois en cours : la phrase récit part de
 *  là. Le point de ce mois-ci une fois fait, elle raconte donc ce qu'il a
 *  changé (et non « rien depuis ce matin »). null si aucun relevé antérieur. */
export function pointBaseline(entries: Pick<Entry, "date">[], updates: Pick<PropertyUpdate, "date">[], today: string): string | null {
  const monthStart = `${today.slice(0, 8)}01`;
  let best: string | null = null;
  for (const { date } of [...entries, ...updates]) {
    if (date < monthStart && (best === null || date > best)) best = date;
  }
  return best;
}

/** Dernière saisie (compte ou bien) à la date du jour ou avant. */
export function lastPointDate(entries: Pick<Entry, "date">[], updates: Pick<PropertyUpdate, "date">[], today: string): string | null {
  let best: string | null = null;
  for (const { date } of [...entries, ...updates]) {
    if (date <= today && (best === null || date > best)) best = date;
  }
  return best;
}

export interface PointSummary {
  /** « novembre » */
  month: string;
  accounts: number;
  properties: number;
  total: number;
  /** Durée estimée, en minutes (≈ 15 s par solde). */
  minutes: number;
  lastPoint: string | null;
}

const SECONDS_PER_ITEM = 15;

/** Le bloc « Point de novembre » : même règle que le badge de la sidebar. */
export function pointSummary(
  data: { accounts: Account[]; entries: Entry[]; properties: Property[]; propertyUpdates: PropertyUpdate[] },
  now: Date,
  today: string,
): PointSummary {
  const items = countPointItems(data, now);
  return {
    month: MONTHS[now.getMonth()],
    ...items,
    minutes: Math.max(1, Math.ceil((items.total * SECONDS_PER_ITEM) / 60)),
    lastPoint: lastPointDate(data.entries, data.propertyUpdates, today),
  };
}

/** « 10 comptes · 1 bien » */
export function itemsLabel(accounts: number, properties: number): string {
  const parts: string[] = [];
  if (accounts > 0) parts.push(`${accounts} compte${accounts > 1 ? "s" : ""}`);
  if (properties > 0) parts.push(`${properties} bien${properties > 1 ? "s" : ""}`);
  return parts.join(" · ");
}

// ─── Répartition ─────────────────────────────────────────────────────────────

export interface AllocationRow {
  key: string;
  label: string;
  /** Libellé court (téléphone). */
  short: string;
  value: number;
  /** Part en % du total positif. */
  pct: number;
}

const GROUP_LABEL: Record<PatrimoineGroup, [string, string]> = {
  immo: ["Immobilier", "Immobilier"],
  livrets: ["Épargne réglementée", "Épargne réglementée"],
  bourse: ["Bourse", "Bourse"],
  av: ["Assurance-vie", "Assurance-vie"],
  retraite: ["Retraite & épargne salariale", "Retraite & salariale"],
  crypto: ["Crypto", "Crypto"],
};

function withShares(rows: Omit<AllocationRow, "pct">[]): AllocationRow[] {
  const total = rows.reduce((t, r) => t + Math.max(0, r.value), 0);
  return rows
    .sort((a, b) => b.value - a.value)
    .map((r) => ({ ...r, pct: total > 0 ? (Math.max(0, r.value) / total) * 100 : 0 }));
}

/** Patrimoine par groupe d'enveloppes (ceux de la page Patrimoine), trié par
 *  montant. L'immobilier vaut la valeur nette détenue (net_worth.total_equity). */
export function envelopeRows(
  accounts: Account[],
  perAccount: AccountProjection[],
  propertyEquity: number,
): AllocationRow[] {
  const sums = new Map<PatrimoineGroup, number>();
  for (const a of accounts) {
    const balance = perAccount.find((p) => p.account_id === a.id)?.current_balance ?? a.initial_balance;
    const g = groupOf(a);
    sums.set(g, (sums.get(g) ?? 0) + balance);
  }
  if (propertyEquity !== 0) sums.set("immo", propertyEquity);
  return withShares(
    [...sums.entries()]
      .filter(([, v]) => Math.round(v) !== 0)
      .map(([key, value]) => ({ key, label: GROUP_LABEL[key][0], short: GROUP_LABEL[key][1], value })),
  );
}

export const UNCLASSIFIED_KEY = "unclassified";

/** Patrimoine par classe d'actifs (allocation du backend), « À classer » en dernier. */
export function classRows(allocation: Allocation | null | undefined): AllocationRow[] {
  if (!allocation) return [];
  const rows = withShares(
    allocation.slices
      .filter((s) => Math.round(s.amount) !== 0)
      .map((s) => ({ key: s.asset_class, label: CLASS_LABELS[s.asset_class as AssetClass], short: CLASS_LABELS[s.asset_class as AssetClass], value: s.amount })),
  );
  const unclassified = allocation.unclassified.reduce((t, u) => t + u.amount, 0);
  if (Math.round(unclassified) === 0) return rows;
  // Recalcul des parts avec « À classer » au dénominateur, sans le trier parmi les classes.
  const all = withShares([...rows, { key: UNCLASSIFIED_KEY, label: "À classer", short: "À classer", value: unclassified }]);
  return [...all.filter((r) => r.key !== UNCLASSIFIED_KEY), all.find((r) => r.key === UNCLASSIFIED_KEY)!];
}

// ─── Cascade « D'où vient la hausse » ───────────────────────────────────────

export const ROW_LABEL: Record<BreakdownRowKey, string> = {
  versements: "Versements",
  capitalRembourse: "Capital remboursé",
  ajoutes: "Comptes ajoutés au suivi",
  marches: "Marchés financiers",
  interetsLivrets: "Intérêts des livrets",
  reval: "Immobilier réestimé",
  crypto: "Crypto",
  autres: "Autres comptes",
};

const ENVELOPE_SHORT: Partial<Record<EnvelopeType, string>> = {
  pea: "PEA",
  pea_pme: "PEA-PME",
  cto: "CTO",
  assurance_vie: "AV",
  per: "PER",
  pee: "PEE",
};
const ENVELOPE_ORDER: EnvelopeType[] = ["pea", "pea_pme", "cto", "assurance_vie", "per", "pee"];

/** « Livret A, Livret A » → « Livrets A » ; doublons retirés. */
function distinctLabels(labels: string[]): string[] {
  const counts = new Map<string, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts.entries()].map(([l, n]) => (n > 1 && /^Livret /.test(l) ? l.replace(/^Livret /, "Livrets ") : l));
}

/** « A, B et 2 autres » : au plus trois noms. */
export function listNames(names: string[], max = 3): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max - 1).join(", ")} et ${names.length - max + 1} autres`;
}

export interface BreakdownContext {
  accounts: Account[];
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  profiles?: Pick<Profile, "id" | "name">[];
}

/** Sous-titre d'une ligne de la cascade : sur quoi porte le montant. */
export function breakdownSub(key: BreakdownRowKey, b: PeriodBreakdown, ctx: BreakdownContext): string | undefined {
  const byId = new Map(ctx.accounts.map((a) => [a.id, a]));
  const moved = (kind: string) =>
    b.perAccount.filter((p) => p.kind === kind && Math.abs(p.marche) >= 0.5).map((p) => byId.get(p.accountId)).filter((a): a is Account => !!a);
  switch (key) {
    case "versements": {
      const n = b.perAccount.filter((p) => Math.abs(p.versements) >= 0.5).length;
      return n > 0 ? `sur ${n} compte${n > 1 ? "s" : ""}` : undefined;
    }
    case "capitalRembourse": {
      const labels = ctx.properties
        .filter((p) => {
          const ups = ctx.propertyUpdates.filter((u) => u.property_id === p.id).sort((x, y) => x.date.localeCompare(y.date));
          const a = propertyAt(ups, b.from);
          const z = propertyAt(ups, b.to);
          return a != null && z != null && a.crd - z.crd >= 0.5;
        })
        .map((p) => p.label);
      const names = [...new Map(labels.map((l) => [normalizeLabel(l), l])).values()];
      return names.length ? `prêt · ${listNames(names)}` : "prêt immobilier";
    }
    case "ajoutes": {
      const names = [
        ...b.addedAccountIds.map((id) => accountName(byId.get(id) ?? { id, label: id }, ctx.profiles)),
        ...distinctLabels(ctx.properties.filter((p) => b.addedPropertyIds.includes(p.id)).map((p) => p.label)),
      ];
      return names.length ? listNames(names) : undefined;
    }
    case "marches": {
      const types = new Set(moved("placements").map((a) => a.envelope_type));
      const list = ENVELOPE_ORDER.filter((t) => types.has(t)).map((t) => ENVELOPE_SHORT[t]!);
      return list.length ? list.join(", ") : undefined;
    }
    case "interetsLivrets": {
      const list = distinctLabels(moved("livrets").map((a) => a.label));
      return list.length ? listNames(list) : undefined;
    }
    case "reval": {
      const last = ctx.propertyUpdates.filter((u) => u.date <= b.to).reduce((m, u) => (u.date > m ? u.date : m), "");
      return last ? `estimation au ${fmtSince(last, b.to)}` : "estimation";
    }
    case "crypto":
    case "autres": {
      const list = distinctLabels(moved(key).map((a) => a.label)).filter((l) => l !== ROW_LABEL[key] && l !== "Crypto");
      return list.length ? listNames(list) : undefined;
    }
  }
}

/** Les comptes ajoutés au suivi le sont-ils tous le même jour ? (« … ajoutés
 *  au suivi le 3 janv. ») */
export function addedOn(b: PeriodBreakdown, accountHistory: Record<string, DailyPoint[]>): string | null {
  const dates = new Set(b.addedAccountIds.map((id) => accountHistory[id]?.[0]?.date).filter(Boolean));
  return dates.size === 1 && b.addedPropertyIds.length === 0 ? [...dates][0]! : null;
}

export interface Bar {
  /** Position et largeur, en % de la piste. */
  left: number;
  width: number;
}

/** Une part minuscule garde de quoi se voir. */
const MIN_BAR_PCT = 0.6;

/**
 * Cascade flottante : chaque barre part là où s'arrête la précédente, sur une
 * échelle qui couvre le cumul le plus bas et le plus haut (une part négative
 * revient vers la gauche). La barre du total va de 0 au delta.
 */
export function waterfall(values: number[], total: number): { bars: Bar[]; total: Bar } {
  let cum = 0;
  let lo = 0;
  let hi = 0;
  const spans = values.map((v) => {
    const a = cum;
    cum += v;
    lo = Math.min(lo, cum);
    hi = Math.max(hi, cum);
    return [Math.min(a, cum), Math.max(a, cum)] as const;
  });
  lo = Math.min(lo, total);
  hi = Math.max(hi, total);
  const range = hi - lo || 1;
  const pct = (x: number) => ((x - lo) / range) * 100;
  const bar = (a: number, b: number): Bar => {
    const width = Math.max(MIN_BAR_PCT, pct(b) - pct(a));
    return { left: Math.min(pct(a), 100 - width), width };
  };
  return { bars: spans.map(([a, b]) => bar(a, b)), total: bar(Math.min(0, total), Math.max(0, total)) };
}

// ─── Annotations de la courbe ────────────────────────────────────────────────

export interface ChartEvent {
  date: string;
  label: string;
}

/** Comptes (et biens) entrés dans le suivi pendant la période, regroupés par
 *  jour : « 3 janv. : LDDS et LEP ajoutés (comptés en apports) ». */
export function addedEvents(
  b: Pick<PeriodBreakdown, "addedAccountIds" | "addedPropertyIds" | "to">,
  accounts: Pick<Account, "id" | "label">[],
  accountHistory: Record<string, DailyPoint[]>,
  properties: Property[],
  propertyUpdates: PropertyUpdate[],
): ChartEvent[] {
  const byDate = new Map<string, string[]>();
  const push = (date: string | undefined, label: string) => {
    if (!date) return;
    byDate.set(date, [...(byDate.get(date) ?? []), label]);
  };
  for (const id of b.addedAccountIds) {
    push(accountHistory[id]?.[0]?.date, accounts.find((a) => a.id === id)?.label ?? id);
  }
  for (const id of b.addedPropertyIds) {
    const first = propertyUpdates.filter((u) => u.property_id === id).reduce((m, u) => (m === "" || u.date < m ? u.date : m), "");
    push(first || undefined, properties.find((p) => p.id === id)?.label ?? id);
  }
  return [...byDate.entries()]
    .sort(([a], [c]) => a.localeCompare(c))
    .map(([date, labels]) => {
      const names = [...new Set(labels)];
      const who = names.length > 3 ? `${names.length} comptes` : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
      const verb = names.length > 1 ? "ajoutés" : "ajouté";
      return { date, label: `${fmtSince(date, b.to)} : ${who} ${verb} (compté${names.length > 1 ? "s" : ""} en apports)` };
    });
}

// ─── Objectifs ───────────────────────────────────────────────────────────────

/** « fin 2032 », ou « 30 juin 2032 ». */
export function goalDateLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (iso.slice(5) === "12-31") return `fin ${iso.slice(0, 4)}`;
  return frenchDay(iso, true);
}

// ─── En-tête ─────────────────────────────────────────────────────────────────

/** « Mardi 11 novembre 2026 » */
export function longDate(d: Date): string {
  const s = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
