import type {
  Account, EnvelopeSummary, EnvelopeType, Entry, Portfolio, Position, Projection, Property, PropertyUpdate,
} from "../../types";
import { splitScopedId } from "../../ScopeContext";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { localIsoDate } from "../../utils/dates";
import { lastCash } from "../../utils/cash";
import { propertyAt, roundParts, splitParts, valuationKind, type PeriodBreakdown, type ValuationKind } from "../../utils/growth";
import { crdMonthlyDrop } from "../../utils/projections";
import type { RichText } from "../../utils/richText";

/**
 * « Faire le point » pas à pas : quelles étapes, dans quel ordre, avec quelles
 * valeurs pré-remplies. Fonctions pures — l'écran (PointFlow) n'orchestre que
 * la saisie et les écritures.
 */

export interface PointInput {
  accounts: Account[];
  entries: Entry[];
  positions: Position[];
  portfolios: Record<string, Portfolio>;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  envelopeSummaries?: EnvelopeSummary[];
  projection?: Projection | null;
}

/** À qui appartient un id : en foyer, préfixé « profil:id » ; sinon le profil affiché. */
export interface OwnerCtx {
  isFoyer: boolean;
  /** Profil affiché (périmètre profil) ou profil courant (foyer). */
  profileId: string;
  /** Ordre des profils du périmètre (pastille pleine pour le premier). */
  memberOrder: string[];
}

export function ownerOf(id: string, ctx: OwnerCtx): { profileId: string; localId: string } {
  if (ctx.isFoyer) {
    const s = splitScopedId(id);
    if (s) return s;
  }
  return { profileId: ctx.profileId, localId: id };
}

export interface PointPosition {
  id: string;
  localId: string;
  ticker: string;
  label: string;
  shares: number;
  avgCost: number;
  /** Cours du jour ; null si la cotation manque (on retombe sur le PRU). */
  price: number | null;
}

export interface PropertyRef {
  id: string;
  localId: string;
  profileId: string;
  share: number;
}

interface StepBase {
  /** Clé stable de l'étape (id du compte, ou « bien:<libellé> »). */
  key: string;
  label: string;
  /** Profils concernés : un bien commun en a deux. */
  owners: string[];
  /** Dernière saisie (AAAA-MM-JJ), null si jamais. */
  lastDate: string | null;
  /** Valeur affichée dans l'intro. */
  value: number;
}

export interface CashStep extends StepBase {
  kind: "cash";
  accountId: string;
  localId: string;
  profileId: string;
  envelope: EnvelopeType;
  valuation: ValuationKind;
  lastCash: number;
  /** L'écart peut contenir des intérêts ou de l'effet marché (AV, PER, PEE,
   *  livret qui a passé le 1er janvier) : « dont versé » n'en est pas déduit. */
  ambiguous: boolean;
  /** Versement mensuel régulier lu sur les saisies (regularMonthly) : seul
   *  lui pré-remplit « dont versé » d'un compte ambigu ; 0 sinon. */
  regularMonthly: number;
  /** Versement mensuel moyen (projection) : proposé d'un geste, jamais pré-rempli. */
  habitualMonthly: number;
  /** % du plafond réglementaire, s'il y en a un. */
  ceilingPct: number | null;
  /** Plafond réglementaire : sur le solde (livrets) ou sur les versements
   *  (PEA) ; `amount` = la base actuelle (solde ou cumul versé). */
  ceiling?: { plafond: number; basis: "balance" | "deposits"; amount: number } | null;
}

export interface PortfolioStep extends StepBase {
  kind: "portfolio";
  accountId: string;
  localId: string;
  profileId: string;
  envelope: EnvelopeType;
  lastCash: number;
  positions: PointPosition[];
}

export interface PropertyStep extends StepBase {
  kind: "property";
  refs: PropertyRef[];
  /** Somme des quotes-parts du périmètre. */
  share: number;
  lastValue: number;
  lastCrd: number;
  /** Baisse mensuelle du CRD (bien entier), 0 sans prêt connu. */
  crdMonthly: number;
}

export type PointStep = CashStep | PortfolioStep | PropertyStep;

/** Ordre des enveloppes dans le point : l'épargne réglementée, puis les placements. */
const ENVELOPE_ORDER: EnvelopeType[] = [
  "livret_a", "ldds", "lep", "pel", "pea", "pea_pme", "assurance_vie", "per", "pee", "cto", "other",
];

export function monthStartIso(now: Date): string {
  return localIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « novembre » ; « Point de novembre » / « Point d'octobre ». */
export function monthName(now: Date): string {
  return MONTHS[now.getMonth()];
}
export function pointTitle(now: Date): string {
  const m = monthName(now);
  return /^[aeiou]/.test(m) ? `Point d'${m}` : `Point de ${m}`;
}

function lastDates<T>(items: T[], key: (t: T) => string, date: (t: T) => string): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of items) {
    const k = key(it);
    const d = date(it);
    if (d > (out.get(k) ?? "")) out.set(k, d);
  }
  return out;
}

function daysBetween(a: string, b: string): number {
  const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Les étapes du point. Même règle que le badge de la sidebar (countPointItems) :
 * tout compte dont la dernière saisie précède le 1er du mois — y compris un
 * compte à positions, dont liquidités et quantités sont saisies à la main —
 * et tout bien sans relevé ce mois-ci ; un bien commun aux deux profils du
 * foyer est une seule étape. Un compte périmé compte même si un autre est à
 * jour (calc07). `all` : tout reprendre, même à jour (« refaire le point »).
 * Ordre : par profil, puis par enveloppe ; les biens à la fin.
 */
export function buildPointSteps(input: PointInput, ctx: OwnerCtx, now: Date, all = false): PointStep[] {
  const monthStart = monthStartIso(now);
  const today = localIsoDate(now);
  const yearStart = `${now.getFullYear()}-01-01`;
  const lastEntry = lastDates(input.entries, (e) => e.account_id, (e) => e.date);
  const ownerRank = (p: string) => {
    const i = ctx.memberOrder.indexOf(p);
    return i < 0 ? ctx.memberOrder.length : i;
  };

  const accounts = input.accounts
    .map((a, i) => ({ a, i, owner: ownerOf(a.id, ctx), last: lastEntry.get(a.id) ?? null }))
    .filter((x) => all || x.last === null || x.last < monthStart)
    .sort(
      (x, y) =>
        ownerRank(x.owner.profileId) - ownerRank(y.owner.profileId) ||
        ENVELOPE_ORDER.indexOf(x.a.envelope_type) - ENVELOPE_ORDER.indexOf(y.a.envelope_type) ||
        x.i - y.i,
    );

  const steps: PointStep[] = accounts.map(({ a, owner, last }) => {
    const cash = lastCash(a.id, input.entries, input.accounts);
    const lines = input.portfolios[a.id]?.lines ?? [];
    // Une ligne vendue (0 part, gardée pour son historique) n'est plus détenue.
    const positions: PointPosition[] = input.positions
      .filter((p) => p.account_id === a.id && p.shares > 0)
      .map((p) => ({
        id: p.id,
        localId: ownerOf(p.id, ctx).localId,
        ticker: p.ticker,
        label: p.label,
        shares: p.shares,
        avgCost: p.avg_cost,
        price: lines.find((l) => l.position.id === p.id)?.current_price ?? null,
      }));
    const base = { key: a.id, label: a.label, owners: [owner.profileId], lastDate: last, accountId: a.id, localId: owner.localId, profileId: owner.profileId, envelope: a.envelope_type };
    if (positions.length > 0) {
      return { ...base, kind: "portfolio", lastCash: cash, positions, value: portfolioValue(cash, positions, positions.map((p) => p.shares)) };
    }
    const valuation = valuationKind(a);
    const ceiling = input.envelopeSummaries?.find((e) => e.account_id === a.id && e.plafond != null);
    return {
      ...base,
      kind: "cash",
      valuation,
      lastCash: cash,
      value: cash,
      ambiguous:
        valuation === "placements" || valuation === "crypto" ||
        (valuation === "livrets" && last !== null && last < yearStart && today >= yearStart),
      regularMonthly: regularMonthly(input.entries, a.id, now),
      habitualMonthly: input.projection?.per_account.find((p) => p.account_id === a.id)?.monthly_avg_contribution ?? 0,
      ceilingPct: ceiling ? ceiling.pct : null,
      ceiling: ceiling?.plafond != null
        ? { plafond: ceiling.plafond, basis: ceiling.basis === "deposits" ? "deposits" : "balance", amount: ceiling.basis_amount }
        : null,
    };
  });

  // Biens : regroupés par libellé (un bien commun = une étape, écrit chez chacun).
  const groups = new Map<string, Property[]>();
  for (const p of input.properties) {
    const k = normalizeLabel(p.label);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const [k, props] of groups) {
    const ups = input.propertyUpdates
      .filter((u) => props.some((p) => p.id === u.property_id))
      .sort((a, b) => a.date.localeCompare(b.date));
    const last = ups[ups.length - 1];
    // À faire tant qu'UNE des copies (un bien commun en a une par profil) n'a
    // pas son relevé du mois : sinon, après un point en vue profil, la copie
    // de l'autre resterait sur l'ancienne estimation.
    const fresh = props.every((p) => ups.some((u) => u.property_id === p.id && u.date >= monthStart));
    if (!all && fresh) continue;
    const refs = props
      .map((p) => ({ id: p.id, ...ownerOf(p.id, ctx), share: p.share }))
      .sort((a, b) => ownerRank(a.profileId) - ownerRank(b.profileId));
    const share = refs.reduce((t, r) => t + r.share, 0);
    // Le relevé le plus récent fait foi ; la pente du CRD se lit sur les relevés
    // de tous les propriétaires (chacun porte la valeur et le CRD du bien entier).
    const lastValue = last?.estimated_value ?? props[0].purchase_price;
    const lastCrd = last?.crd ?? 0;
    steps.push({
      kind: "property",
      key: `bien:${k}`,
      label: props[0].label,
      owners: refs.map((r) => r.profileId),
      lastDate: last?.date ?? null,
      value: share * (lastValue - lastCrd),
      refs,
      share,
      lastValue,
      lastCrd,
      crdMonthly: crdMonthlyDrop(ups),
    });
  }
  return steps;
}

/** Durée annoncée : une quinzaine de secondes par écran, au moins une minute. */
export function estimateMinutes(steps: number): number {
  return Math.max(1, Math.round((steps * 16) / 60));
}

// ─── Pré-remplissages ────────────────────────────────────────────────────────

export interface CashSuggestion {
  /** Nouveau solde − dernier solde. */
  ecart: number;
  /** « Dont versé » proposé. */
  contribution: number;
}

/** Mois pleins à regarder pour juger un versement régulier, et combien doivent en avoir un. */
const REGULAR_WINDOW = 4;
const REGULAR_MIN = 3;

/**
 * Versement mensuel RÉGULIER d'un compte : s'il y a eu un versement dans au
 * moins 3 des 4 derniers mois pleins (avant le mois de `now`), la médiane de
 * ces mois ; 0 sinon. Une prime annuelle (PEE) ou des versements épars ne
 * sont pas réguliers : les pré-remplir ferait enregistrer un faux versement
 * à qui ne tape que le nouveau solde.
 */
export function regularMonthly(entries: Pick<Entry, "account_id" | "date" | "contribution">[], accountId: string, now: Date): number {
  const months: string[] = [];
  for (let k = REGULAR_WINDOW; k >= 1; k--) months.push(localIsoDate(new Date(now.getFullYear(), now.getMonth() - k, 1)).slice(0, 7));
  const sums = new Map<string, number>();
  for (const e of entries) {
    const m = e.date.slice(0, 7);
    if (e.account_id === accountId && months.includes(m)) sums.set(m, (sums.get(m) ?? 0) + e.contribution);
  }
  const paid = [...sums.values()].filter((v) => v > 0).sort((a, b) => a - b);
  if (paid.length < REGULAR_MIN) return 0;
  const mid = paid.length >> 1;
  return paid.length % 2 ? paid[mid] : (paid[mid - 1] + paid[mid]) / 2;
}

/** Mois écoulés depuis le dernier relevé (au moins un). */
function monthsSince(step: CashStep, today: string): number {
  return step.lastDate ? Math.max(1, Math.round(daysBetween(step.lastDate, today) / 30.44)) : 1;
}

/**
 * « Dont versé » proposé pour un compte sans positions. Livret, compte
 * courant : tout l'écart est un versement (ou un retrait). Écart ambigu (AV,
 * PER, PEE, intérêts du 1er janvier) : le versement régulier sur la période
 * s'il y en a un, sinon 0 — le reste étant de l'effet marché, modifiable.
 */
export function suggestCashContribution(step: CashStep, balance: number, today: string): CashSuggestion {
  const ecart = round2(balance - step.lastCash);
  if (Math.abs(ecart) < 0.005) return { ecart: 0, contribution: 0 };
  if (!step.ambiguous) return { ecart, contribution: ecart };
  return { ecart, contribution: Math.round(step.regularMonthly * monthsSince(step, today)) };
}

/**
 * Compte ambigu sans versement régulier : le versement habituel (projection)
 * sur la période, à accepter d'un geste (« Versement habituel ? 889 € »).
 * 0 quand il n'y a rien à proposer ou que le pré-rempli le contient déjà.
 */
export function habitualSuggestion(step: CashStep, today: string): number {
  if (!step.ambiguous || step.regularMonthly > 0 || step.habitualMonthly <= 0) return 0;
  return Math.round(step.habitualMonthly * monthsSince(step, today));
}

/**
 * Ce qu'un versement ferait dépasser du plafond réglementaire (0 sinon) :
 * livret = dernier solde + versement (les intérêts, eux, peuvent dépasser),
 * PEA = cumul versé + versement. Avertissement seulement : la saisie reste
 * libre (relevé tardif, plafond relevé par la loi…).
 */
export function ceilingOverflow(step: Pick<CashStep, "lastCash" | "ceiling">, contribution: number): number {
  const c = step.ceiling;
  if (!c || !(contribution > 0)) return 0;
  const base = c.basis === "deposits" ? c.amount : step.lastCash;
  return Math.max(0, round2(base + contribution - c.plafond));
}

const priceOf = (p: PointPosition) => p.price ?? p.avgCost;

/** Liquidités + parts × cours du jour (le PRU si la cotation manque). */
export function portfolioValue(cash: number, positions: PointPosition[], shares: number[]): number {
  return positions.reduce((t, p, i) => t + (shares[i] ?? p.shares) * priceOf(p), cash);
}

/**
 * Versé estimé sur un compte à positions : l'argent qui est entré = hausse des
 * liquidités + achats (au cours du jour) − ventes. Un dividende réinvesti
 * passerait pour un versement : d'où « un dividende ? Le préciser ».
 */
export function suggestPortfolioContribution(step: PortfolioStep, cash: number, shares: number[]): number {
  const moved = step.positions.reduce((t, p, i) => t + ((shares[i] ?? p.shares) - p.shares) * priceOf(p), 0);
  return Math.max(0, round2(cash - step.lastCash + moved));
}

/** PRU après la saisie : un renfort est compté au cours du jour ; une vente ne change pas le PRU. */
export function nextAvgCost(p: PointPosition, shares: number): number {
  if (shares <= p.shares || p.price == null || shares <= 0) return p.avgCost;
  return (p.shares * p.avgCost + (shares - p.shares) * p.price) / shares;
}

/** Pas du stepper : 1 part pour un titre entier, sinon la décimale saisie (0,001 BTC). */
export function shareStep(shares: number): number {
  if (Number.isInteger(shares)) return 1;
  const decimals = Math.min(8, (String(shares).split(".")[1] ?? "").length);
  return 10 ** -decimals;
}

/** CRD proposé : le dernier relevé, moins le remboursement mensuel connu depuis. */
export function suggestCrd(step: PropertyStep, today: string): number {
  if (!step.lastDate || step.crdMonthly <= 0) return step.lastCrd;
  const months = daysBetween(step.lastDate, today) / 30.44;
  return Math.max(0, Math.round(step.lastCrd - step.crdMonthly * months));
}

// ─── Récapitulatif ───────────────────────────────────────────────────────────

export interface RecapTile {
  key: "epargne" | "marche" | "ajoutes";
  value: number;
}

/** Libellés d'une liste d'étapes. En foyer, un libellé porté par deux comptes
 *  (le Livret A de chacun) prend le prénom : « Livret A de Camille ». */
export function stepLabels(steps: { label: string; owners: string[] }[], isFoyer: boolean, names: (id: string) => string): string[] {
  return steps.map((s) => {
    const twice = steps.filter((x) => x.label === s.label).length > 1;
    return isFoyer && twice ? `${s.label} de ${s.owners.map(names).join(" et ")}` : s.label;
  });
}

/** Les tuiles de l'équation : épargne + effet marché (+ comptes ajoutés),
 *  mêmes arrondis que la phrase récit (splitParts). */
export function recapTiles(b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta">): RecapTile[] {
  const p = splitParts(b);
  const tiles: RecapTile[] = [
    { key: "epargne", value: p.epargne },
    { key: "marche", value: p.valorisation },
  ];
  if (p.ajoutes !== 0) tiles.push({ key: "ajoutes", value: p.ajoutes });
  return tiles;
}

/** En dessous, la variation se dit « quasi stable » (part du patrimoine de départ). */
export const QUASI_STABLE = 0.001;

/**
 * Récap « quasi stable » : le mouvement brut (|épargne| + |ajouts| + |effet
 * marché|) pèse moins de 0,1 % du patrimoine de départ. La barre empilée,
 * dont les largeurs suivent les seules parts, dessinerait sinon −9 € sur
 * 251 k€ comme une barre rouge pleine.
 */
export function quasiStable(b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta" | "start">): boolean {
  const p = splitParts(b);
  const moved = Math.abs(p.epargne) + Math.abs(p.ajoutes) + Math.abs(p.valorisation);
  return moved <= QUASI_STABLE * Math.abs(b.start);
}

/** Part immobilière, arrondie dans chaque tuile : capital remboursé (épargne)
 *  et réestimation (effet marché, estimée). */
export function propertyShares(b: Pick<PeriodBreakdown, "capitalRembourse" | "reval">): { rembourse: number; reval: number } {
  const [rembourse, reval] = roundParts([b.capitalRembourse, b.reval], b.capitalRembourse + b.reval);
  return { rembourse, reval };
}

/** Lecture en une phrase, quand une cause domine (≥ 80 % de la hausse). */
export function interpretation(b: Pick<PeriodBreakdown, "epargne" | "ajoutes" | "valorisation" | "residu" | "delta">): RichText | null {
  const p = splitParts(b);
  if (p.delta > 0 && p.epargne >= 0.8 * p.delta && p.valorisation >= 0) {
    return ["Ce mois-ci, c'est ton épargne qui fait avancer le patrimoine : le marché n'y est presque pour rien."];
  }
  if (p.delta > 0 && p.valorisation >= 0.8 * p.delta && p.epargne >= 0) {
    return ["Ce mois-ci, ce sont surtout les marchés qui font avancer le patrimoine."];
  }
  if (p.valorisation < 0 && p.epargne > 0) {
    return p.delta >= 0
      ? ["Les marchés ont reculé, mais ton épargne a plus que compensé."]
      : ["Les marchés ont reculé ; ton épargne a amorti une partie de la baisse."];
  }
  return null;
}

export interface RecapRow {
  key: string;
  step: PointStep;
  /** Variation de valeur sur la période. */
  delta: number;
  /** Versements nets (comptes) ou capital remboursé (biens). */
  saved: number;
  /** Effet marché (comptes) ou réestimation (biens, estimée). */
  market: number;
  unchanged: boolean;
}

/**
 * Une ligne par étape du point, chiffrée sur la même période que la phrase
 * récit (decompose) : variation, versé, effet marché. Les biens se lisent sur
 * leurs relevés (quote-part × valeur et CRD interpolés).
 */
export function recapRows(
  steps: PointStep[],
  b: Pick<PeriodBreakdown, "from" | "to" | "perAccount">,
  updates: PropertyUpdate[],
): RecapRow[] {
  return steps.map((step) => {
    let delta = 0;
    let saved = 0;
    let market = 0;
    if (step.kind === "property") {
      for (const ref of step.refs) {
        const ups = updates.filter((u) => u.property_id === ref.id).sort((x, y) => x.date.localeCompare(y.date));
        const a = propertyAt(ups, b.from);
        const z = propertyAt(ups, b.to);
        if (!a || !z) continue;
        saved += ref.share * (a.crd - z.crd);
        market += ref.share * (z.value - a.value);
      }
      delta = saved + market;
    } else {
      const acc = b.perAccount.find((p) => p.accountId === step.accountId);
      if (acc) {
        delta = acc.end - acc.start;
        saved = acc.versements;
        market = acc.marche;
      }
    }
    const unchanged = Math.abs(delta) < 0.5 && Math.abs(saved) < 0.5;
    return { key: step.key, step, delta, saved, market, unchanged };
  });
}

/** « 1 min 48 s », « 42 s ». */
export function formatElapsed(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}
