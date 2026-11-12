import type { Account, DailyPoint, DashboardData, Entry, EnvelopeType, PeriodPerf, Property, PropertyUpdate } from "../types";
import type { RichText } from "./richText";

/**
 * D'où vient la variation du patrimoine — portage TypeScript de model.py
 * (maquette « premium »). Règle d'honnêteté : une hausse n'est jamais verte en
 * bloc ; elle se décompose en épargne (versements + capital remboursé), comptes
 * ajoutés au suivi (ni épargne ni gain) et valorisation (marchés, intérêts,
 * réestimation immobilière, crypto). Fonctions pures, dates « AAAA-MM-JJ ».
 */

// ─── Séries step-hold ────────────────────────────────────────────────────────

/** Valeur d'une série journalière à `date` : dernier point ≤ date (step-hold),
 *  0 avant le premier. Série triée par date croissante (cas du backend). */
export function valueAt(series: DailyPoint[], date: string): number {
  let lo = 0;
  let hi = series.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found < 0 ? 0 : series[found].total;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) -
    Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000);
}

/** Valeur estimée et capital restant dû d'un bien à `date`, interpolés
 *  linéairement entre deux mises à jour (comme l'historique du backend), tenus
 *  après la dernière, null avant la première. */
export function propertyAt(updates: PropertyUpdate[], date: string): { value: number; crd: number } | null {
  if (!updates.length || date < updates[0].date) return null;
  let prev = updates[0];
  for (const u of updates.slice(1)) {
    if (u.date <= date) {
      prev = u;
      continue;
    }
    const t = dayDiff(prev.date, date) / dayDiff(prev.date, u.date);
    return {
      value: prev.estimated_value + t * (u.estimated_value - prev.estimated_value),
      crd: prev.crd + t * (u.crd - prev.crd),
    };
  }
  return { value: prev.estimated_value, crd: prev.crd };
}

// ─── Classement des comptes ──────────────────────────────────────────────────

/** Comptes dont le backend mesure la perf (is_investment côté Rust). */
const INVESTMENT: EnvelopeType[] = ["pea", "pea_pme", "cto", "assurance_vie", "per", "pee"];
const REGULATED: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel"];

export type ValuationKind = "placements" | "livrets" | "crypto" | "autres";

/** Où range-t-on l'effet marché d'un compte. « placements » = exactement le
 *  périmètre de period_perf, pour que la part « marchés » égale son gain_eur. */
export function valuationKind(a: Pick<Account, "envelope_type" | "asset_class">): ValuationKind {
  if (INVESTMENT.includes(a.envelope_type)) return "placements";
  if (a.asset_class === "crypto") return "crypto";
  if (REGULATED.includes(a.envelope_type)) return "livrets";
  return "autres";
}

// ─── Décomposition ───────────────────────────────────────────────────────────

export interface AccountBreakdown {
  accountId: string;
  kind: ValuationKind;
  start: number;
  end: number;
  versements: number;
  /** Premier solde d'un compte dont le suivi démarre dans la période, hors
   *  versement du même jour. */
  ajoute: number;
  /** Le reste : cours, intérêts, valorisation. */
  marche: number;
}

export interface PeriodBreakdown {
  from: string;
  to: string;
  start: number;
  end: number;
  delta: number;
  /** Σ entries.contribution dans ]from, to]. */
  versements: number;
  /** Comptes (et biens) entrés dans le suivi pendant la période. */
  ajoutes: number;
  /** Quote-part × baisse du capital restant dû. */
  capitalRembourse: number;
  /** Quote-part × variation de la valeur estimée des biens. */
  reval: number;
  /** Effet marché des placements : égale period_perf.<fenêtre>.gain_eur. */
  marches: number;
  interetsLivrets: number;
  crypto: number;
  /** Comptes « autre » non crypto (compte courant…). */
  autres: number;
  /** delta − somme des parts : 0 quand l'historique est cohérent. */
  residu: number;
  /** versements + capitalRembourse. */
  epargne: number;
  /** marches + interetsLivrets + crypto + autres + reval. */
  valorisation: number;
  perAccount: AccountBreakdown[];
  /** Ids des comptes entrés dans le suivi pendant la période. */
  addedAccountIds: string[];
  addedPropertyIds: string[];
}

/**
 * Variation d'UN compte sur ]from, to] — la seule définition, partagée par la
 * décomposition du patrimoine (decompose) et l'objectif de l'année
 * (annualObjectives) : départ = valeur tenue à `from` (flux du jour compris),
 * versements datés de ]from, to], compte entré dans le suivi pendant la
 * période = son premier solde hors versement du même jour (`ajoute`), effet
 * marché = le reste. null sans historique.
 */
export function accountPeriod(
  series: DailyPoint[] | undefined,
  entries: Pick<Entry, "account_id" | "date" | "contribution">[],
  accountId: string,
  from: string,
  to: string,
): Omit<AccountBreakdown, "accountId" | "kind"> & { addedOn: string | null } | null {
  if (!series?.length) return null;
  const start = valueAt(series, from);
  const end = valueAt(series, to);
  const first = series[0].date;
  let versements = 0;
  let sameDayAsStart = 0;
  for (const e of entries) {
    if (e.account_id !== accountId) continue;
    if (e.date > from && e.date <= to) versements += e.contribution;
    if (e.date === first) sameDayAsStart += e.contribution;
  }
  const added = from < first && first <= to;
  const ajoute = added ? series[0].total - sameDayAsStart : 0;
  return { start, end, versements, ajoute, marche: end - start - versements - ajoute, addedOn: added ? first : null };
}

type Data = Pick<
  DashboardData,
  "accounts" | "entries" | "history" | "account_history" | "properties" | "property_updates"
>;

function sortedUpdates(data: Data, p: Property): PropertyUpdate[] {
  return data.property_updates.filter((u) => u.property_id === p.id).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Décompose la variation du patrimoine entre `from` (valeur tenue à cette date)
 * et `to`. Les flux datés de `from` lui-même appartiennent à la période
 * précédente : ]from, to].
 */
export function decompose(data: Data, from: string, to: string): PeriodBreakdown {
  const start = valueAt(data.history, from);
  const end = valueAt(data.history, to);
  const perAccount: AccountBreakdown[] = [];
  const addedAccountIds: string[] = [];
  const addedPropertyIds: string[] = [];
  const bucket = { placements: 0, livrets: 0, crypto: 0, autres: 0 };
  let versements = 0;
  let ajoutes = 0;

  for (const acc of data.accounts) {
    const p = accountPeriod(data.account_history[acc.id], data.entries, acc.id, from, to);
    if (!p) continue;
    if (p.addedOn) addedAccountIds.push(acc.id);
    const kind = valuationKind(acc);
    versements += p.versements;
    ajoutes += p.ajoute;
    bucket[kind] += p.marche;
    perAccount.push({ accountId: acc.id, kind, start: p.start, end: p.end, versements: p.versements, ajoute: p.ajoute, marche: p.marche });
  }

  let capitalRembourse = 0;
  let reval = 0;
  for (const p of data.properties) {
    const ups = sortedUpdates(data, p);
    const pb = propertyAt(ups, to);
    if (!pb) continue;
    let pa = propertyAt(ups, from);
    if (!pa) {
      // Bien entré dans le suivi pendant la période : sa part nette du premier
      // relevé est un ajout, la suite se décompose normalement.
      pa = { value: ups[0].estimated_value, crd: ups[0].crd };
      ajoutes += p.share * (pa.value - pa.crd);
      addedPropertyIds.push(p.id);
    }
    capitalRembourse += p.share * (pa.crd - pb.crd);
    reval += p.share * (pb.value - pa.value);
  }

  const delta = end - start;
  const valorisation = bucket.placements + bucket.livrets + bucket.crypto + bucket.autres + reval;
  const epargne = versements + capitalRembourse;
  return {
    from,
    to,
    start,
    end,
    delta,
    versements,
    ajoutes,
    capitalRembourse,
    reval,
    marches: bucket.placements,
    interetsLivrets: bucket.livrets,
    crypto: bucket.crypto,
    autres: bucket.autres,
    residu: delta - (epargne + ajoutes + valorisation),
    epargne,
    valorisation,
    perAccount,
    addedAccountIds,
    addedPropertyIds,
  };
}

// ─── Séries « Apports » de la courbe ─────────────────────────────────────────

export interface ApportsPoint {
  date: string;
  /** Patrimoine net (history). */
  value: number;
  /** Valeur de départ + versements + comptes ajoutés + capital remboursé. */
  apports: number;
}

/**
 * Couche « Apports » sous la courbe de valeur, alignée sur les dates de
 * `history` dans [from, to] (plus un point à `from` s'il n'y en a pas). La
 * bande entre les deux est la valorisation. Linéaire en nombre de points.
 */
export function apportsSeries(data: Data, from: string, to: string): ApportsPoint[] {
  const dates = data.history.filter((p) => p.date > from && p.date <= to).map((p) => p.date);
  dates.unshift(from);
  const start = valueAt(data.history, from);

  // Flux ponctuels : versements et premiers soldes des comptes ajoutés.
  const events: { date: string; amount: number }[] = [];
  for (const acc of data.accounts) {
    const s = data.account_history[acc.id];
    if (!s?.length) continue;
    const first = s[0].date;
    let sameDay = 0;
    for (const e of data.entries) {
      if (e.account_id !== acc.id) continue;
      if (e.date > from && e.date <= to) events.push({ date: e.date, amount: e.contribution });
      if (e.date === first) sameDay += e.contribution;
    }
    if (from < first && first <= to) events.push({ date: first, amount: s[0].total - sameDay });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));

  // Biens : capital remboursé interpolé jour par jour (et part nette d'un bien
  // entré pendant la période).
  const props = data.properties
    .map((p) => {
      const ups = sortedUpdates(data, p);
      const pa = propertyAt(ups, from);
      const base = pa ?? (ups.length && ups[0].date <= to ? { value: ups[0].estimated_value, crd: ups[0].crd } : null);
      return base ? { p, ups, base, addedOn: pa ? null : ups[0].date } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  let i = 0;
  let cum = 0;
  return dates.map((date) => {
    while (i < events.length && events[i].date <= date) cum += events[i++].amount;
    let fromProps = 0;
    for (const { p, ups, base, addedOn } of props) {
      if (addedOn && date < addedOn) continue;
      const now = propertyAt(ups, date)!;
      fromProps += p.share * (base.crd - now.crd) + (addedOn ? p.share * (base.value - base.crd) : 0);
    }
    return { date, value: valueAt(data.history, date), apports: start + cum + fromProps };
  });
}

/**
 * « Versé net » d'un compte (fiche compte) : versements cumulés depuis
 * l'ouverture, alignés sur son historique. Si `total_deposits` est déclaré, la
 * série est recalée pour finir dessus (le détail daté reste celui des saisies).
 */
export function accountApportsSeries(
  data: Pick<DashboardData, "accounts" | "entries" | "account_history">,
  accountId: string,
  from?: string,
  to?: string,
): ApportsPoint[] {
  const acc = data.accounts.find((a) => a.id === accountId);
  const series = data.account_history[accountId] ?? [];
  if (!acc) return [];
  const entries = data.entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date));
  const all = entries.reduce((t, e) => t + e.contribution, 0);
  const base = acc.total_deposits != null ? acc.total_deposits - all : acc.initial_balance;
  let i = 0;
  let cum = 0;
  return series
    .filter((p) => (from == null || p.date >= from) && (to == null || p.date <= to))
    .map((p) => {
      while (i < entries.length && entries[i].date <= p.date) cum += entries[i++].contribution;
      return { date: p.date, value: p.total, apports: base + cum };
    });
}

// ─── Périodes ────────────────────────────────────────────────────────────────

export type GrowthPeriod = "1M" | "3M" | "YTD" | "1A" | "Tout";

/** La clé period_perf qui couvre exactement la même fenêtre. */
export const PERF_KEY: Record<GrowthPeriod, keyof PeriodPerf> = {
  "1M": "m1",
  "3M": "m3",
  YTD: "ytd",
  "1A": "y1",
  Tout: "all",
};

function subMonths(iso: string, n: number): string {
  const y = +iso.slice(0, 4);
  const m = +iso.slice(5, 7) - 1 - n;
  const d = +iso.slice(8, 10);
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  // Fin de mois ramenée au dernier jour (31 mars − 1 mois = 28 févr.), comme chrono.
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Début de la fenêtre, aligné sur le backend (period_perf) : 1M/3M/1A =
 *  aujourd'hui − n mois, YTD = 1er janvier, Tout = premier point d'historique. */
export function periodStart(period: GrowthPeriod, today: string, firstDate?: string): string {
  switch (period) {
    case "1M":
      return subMonths(today, 1);
    case "3M":
      return subMonths(today, 3);
    case "1A":
      return subMonths(today, 12);
    case "YTD":
      return `${today.slice(0, 4)}-01-01`;
    case "Tout":
      return firstDate ?? today;
  }
}

// ─── Arrondi des parts ───────────────────────────────────────────────────────

/** Arrondi « au plus fort reste » : les parts affichées somment exactement au
 *  total affiché (sinon 20 754 + 16 853 + 11 319 ≠ 48 926 à l'euro près). */
export function roundParts(values: number[], total = values.reduce((t, v) => t + v, 0)): number[] {
  const target = Math.round(total);
  const floors = values.map((v) => Math.floor(v));
  let rest = target - floors.reduce((t, v) => t + v, 0);
  const order = values.map((v, i) => ({ i, r: v - floors[i] })).sort((a, b) => b.r - a.r);
  const out = [...floors];
  // rest ∈ [0, n] en pratique ; on borne quand même les deux sens.
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k].i] += 1;
  for (let k = order.length - 1; rest < 0; k = (k - 1 + order.length) % order.length, rest++) out[order[k].i] -= 1;
  return out;
}

export interface SplitParts {
  epargne: number;
  ajoutes: number;
  /** Valorisation + résidu éventuel : ce que la décomposition n'explique pas
   *  autrement est, par construction, de l'effet marché. */
  valorisation: number;
  delta: number;
}

/** Les trois parts de la barre et du récit, arrondies à l'euro et sommant au
 *  delta affiché. */
export function splitParts(b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta">): SplitParts {
  const [epargne, ajoutes, valorisation] = roundParts([b.epargne, b.ajoutes, b.valorisation + b.residu], b.delta);
  return { epargne, ajoutes, valorisation, delta: Math.round(b.delta) };
}

// ─── Cascade « D'où vient la hausse » ───────────────────────────────────────

export type BreakdownRowKey =
  | "versements" | "capitalRembourse" | "ajoutes" | "marches" | "interetsLivrets" | "reval" | "crypto" | "autres";

export interface BreakdownRow {
  key: BreakdownRowKey;
  /** Nature, pour la couleur : épargne (violet), ajout (hachuré), valorisation. */
  group: "epargne" | "ajoutes" | "valorisation";
  /** Montant arrondi à l'euro. */
  value: number;
  /** Estimation (réestimation immobilière) : hachurée, dite « estimée ». */
  estimate?: boolean;
}

/**
 * Les lignes de la cascade, arrondies DANS chaque groupe pour retomber sur les
 * parts de splitParts() : la cascade et la barre du héros affichent les mêmes
 * totaux à l'euro. Les lignes nulles sont omises.
 */
export function breakdownRows(b: PeriodBreakdown): BreakdownRow[] {
  const p = splitParts(b);
  const [versements, capitalRembourse] = roundParts([b.versements, b.capitalRembourse], p.epargne);
  // Le résidu (0 sur un historique cohérent) rejoint les marchés, comme dans splitParts.
  const [marches, interetsLivrets, reval, crypto, autres] = roundParts(
    [b.marches + b.residu, b.interetsLivrets, b.reval, b.crypto, b.autres],
    p.valorisation,
  );
  const rows: BreakdownRow[] = [
    { key: "versements", group: "epargne", value: versements },
    { key: "capitalRembourse", group: "epargne", value: capitalRembourse },
    { key: "ajoutes", group: "ajoutes", value: p.ajoutes },
    { key: "marches", group: "valorisation", value: marches },
    { key: "interetsLivrets", group: "valorisation", value: interetsLivrets },
    { key: "reval", group: "valorisation", value: reval, estimate: true },
    { key: "crypto", group: "valorisation", value: crypto },
    { key: "autres", group: "valorisation", value: autres },
  ];
  return rows.filter((r) => r.value !== 0);
}

/**
 * Part de chaque nature dans la hausse, en % entiers qui somment à 100 (« ton
 * épargne explique 42 % »). null si la variation n'est pas une hausse ou si une
 * part est négative : un pourcentage d'une baisse ne se lit pas.
 */
export function breakdownShares(b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta">): { epargne: number; ajoutes: number; valorisation: number } | null {
  const p = splitParts(b);
  if (p.delta <= 0 || p.epargne < 0 || p.ajoutes < 0 || p.valorisation < 0) return null;
  const [epargne, ajoutes, valorisation] = roundParts(
    [(p.epargne / p.delta) * 100, (p.ajoutes / p.delta) * 100, (p.valorisation / p.delta) * 100],
    100,
  );
  return { epargne, ajoutes, valorisation };
}

// ─── Récit ───────────────────────────────────────────────────────────────────

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 1er janvier », « 3 octobre » (+ année si demandée). */
export function frenchDay(iso: string, withYear = false): string {
  const d = +iso.slice(8, 10);
  return `${d === 1 ? "1er" : d} ${MONTHS[+iso.slice(5, 7) - 1]}${withYear ? ` ${iso.slice(0, 4)}` : ""}`;
}

/** Ouverture de la phrase : « En octobre » pour un mois civil, sinon
 *  « Depuis le 3 octobre » (l'année si elle diffère de celle de `to`). */
export function periodLead(from: string, to: string): string {
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const nextFirst = subMonths(to, 1).slice(0, 7) === from.slice(0, 7) && to.slice(8) === "01";
  if (from.slice(8) === "01" && (sameMonth || nextFirst) && from !== to) {
    return `En ${MONTHS[+from.slice(5, 7) - 1]}`;
  }
  return `Depuis le ${frenchDay(from, from.slice(0, 4) !== to.slice(0, 4))}`;
}

function joinFr(items: RichText[]): RichText {
  const out: RichText = [];
  items.forEach((it, k) => {
    if (k > 0) out.push(k === items.length - 1 ? " et " : ", ");
    out.push(...it);
  });
  return out;
}

/**
 * La phrase récit sous le chiffre héros et dans le récap du point :
 * « En octobre, ton patrimoine a pris +1 088 € : 927 € épargnés et 161 €
 * d'effet marché. » Montants en morceaux (cf. RichText) pour le mode
 * confidentialité. Variantes : recul, marchés négatifs, comptes ajoutés, rien.
 */
export function narrative(
  b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta">,
  lead: string,
): RichText {
  const p = splitParts(b);
  if (p.delta === 0 && p.epargne === 0 && p.ajoutes === 0 && p.valorisation === 0) {
    return [`${lead}, ton patrimoine n'a pas bougé.`];
  }
  const head: RichText =
    p.delta > 0
      ? [`${lead}, ton patrimoine a pris `, { money: p.delta, signed: true }]
      : p.delta < 0
        ? [`${lead}, ton patrimoine a reculé de `, { money: -p.delta }]
        : [`${lead}, ton patrimoine est resté stable`];

  const gains: RichText[] = [];
  if (p.epargne > 0) gains.push([{ money: p.epargne }, " épargnés"]);
  if (p.ajoutes !== 0) gains.push([{ money: p.ajoutes }, " de comptes ajoutés au suivi"]);
  if (p.valorisation > 0) gains.push([{ money: p.valorisation }, " d'effet marché"]);
  const costs: RichText[] = [];
  if (p.epargne < 0) costs.push([{ money: -p.epargne }, " retirés"]);
  if (p.valorisation < 0) costs.push(["les marchés t'ont coûté ", { money: -p.valorisation }]);

  // Une seule cause : la phrase la nomme sans la répéter en chiffres.
  if (gains.length === 1 && costs.length === 0 && p.delta > 0) {
    const only = p.epargne > 0 ? ", entièrement épargnés." : p.valorisation > 0 ? ", entièrement d'effet marché." : ", uniquement des comptes ajoutés au suivi.";
    return [...head, only];
  }
  if (gains.length === 0) return [...head, " : ", ...joinFr(costs), "."];
  if (costs.length === 0) return [...head, " : ", ...joinFr(gains), "."];
  return [...head, " : ", ...joinFr(gains), ", mais ", ...joinFr(costs), "."];
}
