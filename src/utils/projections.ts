import type { DailyPoint, DashboardData, Projection, Property, PropertyUpdate } from "../types";
import { decompose } from "./growth";

export interface YearlyCheckpoint {
  year: number;
  /** Patrimoine projeté en fin d'année — ou au mois où la cible est franchie. */
  projected: number;
  /** La cible est franchie cette année-là : on affiche « objectif atteint », pas
   *  un montant (l'ancien Math.min affichait la cible comme une projection). */
  reached?: boolean;
}

export interface ProjectionStreams {
  /** Capital financier (livrets, PEA, CTO, PER, PEE, AV…) — capitalise au taux. */
  financialStart: number;
  /** Versements + gains mensuels moyens sur le capital financier. */
  savingsMonthly: number;
  /** Équity immobilière de départ — ne capitalise PAS au taux. */
  realEstateStart: number;
  /** Croissance mensuelle de l'équity immo (réduction du CRD). */
  realEstateMonthly: number;
  /** Objectif patrimonial total. */
  target: number;
  /** Rendement annuel appliqué au SEUL capital financier (0 = linéaire). */
  annualRate?: number;
}

export function computeYearlyCheckpoints(inputs: ProjectionStreams, now = new Date()): YearlyCheckpoint[] {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  // Le financier ne peut croître que via des versements, ou via le taux appliqué à un
  // principal non nul (0 * (1+rm) reste 0) : sans l'un ou l'autre, un taux positif est inerte.
  const financialCanGrow = savingsMonthly > 0 || (financialStart > 0 && rm > 0);
  if (!financialCanGrow && realEstateMonthly <= 0) return checkpoints;
  let financial = financialStart;
  let realEstate = realEstateStart;
  let startMonth = now.getMonth();
  for (let year = currentYear; financial + realEstate < target && year <= currentYear + 20; year++) {
    for (let m = startMonth; m <= 11; m++) {
      financial = financial * (1 + rm) + savingsMonthly;
      realEstate += realEstateMonthly;
      if (financial + realEstate >= target) break;
    }
    const reached = financial + realEstate >= target;
    checkpoints.push(reached ? { year, projected: financial + realEstate, reached } : { year, projected: financial + realEstate });
    if (reached) break;
    startMonth = 0;
  }
  return checkpoints;
}

/**
 * Nombre de mois pour atteindre `target`. Le capital financier capitalise au
 * taux mensuel `(1+annualRate)^(1/12)-1` et reçoit `savingsMonthly` ; l'immo
 * croît linéairement via `realEstateMonthly` (aucun taux). 0 si déjà atteint,
 * null si hors d'atteinte (> 100 ans) ou progression nulle.
 */
export function monthsToTargetWithInterest(inputs: ProjectionStreams): number | null {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  if (financialStart + realEstateStart >= target) return 0;
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  const financialCanGrow = savingsMonthly > 0 || (financialStart > 0 && rm > 0);
  if (!financialCanGrow && realEstateMonthly <= 0) return null;
  let financial = financialStart;
  let realEstate = realEstateStart;
  for (let m = 1; m <= 1200; m++) {
    financial = financial * (1 + rm) + savingsMonthly;
    realEstate += realEstateMonthly;
    if (financial + realEstate >= target) return m;
  }
  return null;
}

/**
 * Baisse mensuelle du capital restant dû d'UN bien (sans quote-part) : pente
 * en jours sur les mises à jour des 12 mois qui précèdent la dernière. Deux
 * relevés le même mois, ou une réestimation à CRD constant, ne l'annulent
 * plus (l'ancienne version ne lisait que les deux dernières, en mois civils).
 * 0 sans prêt connu (moins de deux dates) ou si le CRD a monté (renégociation).
 */
export function crdMonthlyDrop(updates: PropertyUpdate[]): number {
  const ups = [...updates].sort((a, b) => a.date.localeCompare(b.date));
  if (ups.length < 2) return 0;
  const last = ups[ups.length - 1];
  const from = addMonthsIso(last.date, -12);
  const win = ups.filter((u) => u.date >= from);
  // Rien d'autre dans l'année : on garde le relevé précédent, même ancien.
  const first = win.length >= 2 ? win[0] : ups[ups.length - 2];
  const days = isoDayNumber(last.date) - isoDayNumber(first.date);
  const drop = first.crd - last.crd;
  if (days <= 0 || drop <= 0) return 0;
  return (drop / days) * DAYS_PER_MONTH;
}

/** Remboursement mensuel du capital, quote-part comprise, sur tous les biens. */
export function computeMonthlyCrdDelta(properties: Property[], updates: PropertyUpdate[]): number {
  return properties.reduce(
    (sum, prop) => sum + crdMonthlyDrop(updates.filter((u) => u.property_id === prop.id)) * prop.share,
    0,
  );
}

/** Rythme mensuel du SEUL capital financier (versements + gains), hors immo. */
export function computeSavingsMonthlyGrowth(projection: Projection | null): number {
  return projection
    ? projection.per_account.reduce(
        (sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain,
        0,
      )
    : 0;
}

/** Versements mensuels moyens seuls, sans les gains : avec un taux appliqué,
 *  ajouter aussi les gains passés compterait la performance deux fois. */
export function computeMonthlyContributions(projection: Projection | null): number {
  return projection ? projection.per_account.reduce((sum, a) => sum + a.monthly_avg_contribution, 0) : 0;
}

const LINEAR_WINDOW_MONTHS = 12;
const LINEAR_MIN_SPAN_DAYS = 90;
const DAYS_PER_MONTH = 30.4375;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Date "YYYY-MM-DD" -> nombre de jours depuis l'époque (UTC, insensible au DST). */
function isoDayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** Date ISO décalée de `months` mois (calendrier local), même jour borné à la fin de mois. */
function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const nd = Math.min(d, new Date(ny, nm + 1, 0).getDate());
  return `${ny}-${pad2(nm + 1)}-${pad2(nd)}`;
}

/**
 * Projection linéaire : prolonge le patrimoine au rythme (pente des moindres carrés)
 * des 12 derniers mois. `null` si horizon <= 0 ou si les données de la fenêtre
 * couvrent moins de 3 mois. Le premier point est le dernier de `history` (jonction).
 */
export function projectLinear(
  history: DailyPoint[],
  horizonMonths: number,
  today = new Date(),
): { points: DailyPoint[]; monthlyRate: number } | null {
  if (horizonMonths <= 0) return null;
  const trend = linearTrend(history, today);
  if (!trend) return null;
  const { monthlyRate } = trend;
  const last = history[history.length - 1];
  const points: DailyPoint[] = [{ date: last.date, total: last.total }];
  for (let k = 1; k <= horizonMonths; k++) {
    points.push({ date: addMonthsIso(last.date, k), total: Math.max(0, last.total + monthlyRate * k) });
  }
  return { points, monthlyRate };
}

/** Pente (€/mois, moindres carrés) et moyenne de `history` sur les 12 derniers
 *  mois ; null si la fenêtre couvre moins de 3 mois. */
function linearTrend(history: DailyPoint[], today: Date): { monthlyRate: number; meanTotal: number } | null {
  if (history.length === 0) return null;
  const todayIso = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  const cutoff = addMonthsIso(todayIso, -LINEAR_WINDOW_MONTHS);
  const win = history.filter((p) => p.date >= cutoff && p.date <= todayIso);
  if (win.length < 2) return null;
  const xs = win.map((p) => isoDayNumber(p.date));
  if (xs[xs.length - 1] - xs[0] < LINEAR_MIN_SPAN_DAYS) return null;

  const n = win.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = win.reduce((a, p) => a + p.total, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (win[i].total - my);
    sxx += (xs[i] - mx) ** 2;
  }
  return { monthlyRate: (sxy / sxx) * DAYS_PER_MONTH, meanTotal: my };
}

/**
 * @deprecated Intègre les marches fantômes des comptes ajoutés (calc01) :
 * utiliser impliedReturn(). Gardée tant que l'accueil l'importe.
 *
 * Rendement implicite des 12 derniers mois, annualisé (composé), calculé sur le
 * SEUL patrimoine financier (cf. financialHistory) : ce que sa tendance a pris en
 * plus des versements, rapporté à son niveau moyen sur la fenêtre. Repère à côté
 * du taux d'hypothèse. null sans tendance ou sans capital financier.
 */
export function impliedAnnualReturn(
  financial: DailyPoint[],
  monthlyContribution: number,
  today = new Date(),
): number | null {
  const trend = linearTrend(financial, today);
  if (!trend || trend.meanTotal <= 0) return null;
  const monthly = (trend.monthlyRate - monthlyContribution) / trend.meanTotal;
  return Math.pow(1 + monthly, 12) - 1;
}

/** Équity immobilière à une date — même règle que le serveur (history.rs,
 *  equity_series) : share × (valeur − CRD) interpolé entre mises à jour, borné
 *  aux extrémités ; sans mise à jour, share × prix d'achat. */
export function equityAt(properties: Property[], updates: PropertyUpdate[], iso: string): number {
  const day = isoDayNumber(iso);
  let total = 0;
  for (const prop of properties) {
    const pts = updates
      .filter((u) => u.property_id === prop.id)
      .map((u) => ({ x: isoDayNumber(u.date), v: (u.estimated_value - u.crd) * prop.share }))
      .sort((a, b) => a.x - b.x);
    if (pts.length === 0) { total += prop.purchase_price * prop.share; continue; }
    if (day <= pts[0].x) { total += pts[0].v; continue; }
    const last = pts[pts.length - 1];
    if (day >= last.x) { total += last.v; continue; }
    const i = pts.findIndex((p) => p.x > day);
    const a = pts[i - 1], b = pts[i];
    total += a.v + ((b.v - a.v) * (day - a.x)) / (b.x - a.x);
  }
  return total;
}

/** Historique du patrimoine sans l'immobilier : une réévaluation de bien ou le
 *  CRD remboursé ne doivent pas passer pour du rendement financier. */
export function financialHistory(history: DailyPoint[], properties: Property[], updates: PropertyUpdate[]): DailyPoint[] {
  if (properties.length === 0) return history;
  return history.map((p) => ({ date: p.date, total: p.total - equityAt(properties, updates, p.date) }));
}

export interface CompoundStreams {
  /** Équity immobilière actuelle : ne capitalise pas. */
  realEstateStart: number;
  /** Croissance mensuelle de l'équity immo (réduction du CRD). */
  realEstateMonthly: number;
  /** Versements mensuels moyens (hors gains), cf. computeMonthlyContributions. */
  monthlyContribution: number;
  /** Rendement annuel attendu, appliqué au seul capital financier. */
  annualRate: number;
}

/**
 * Projection à intérêts composés, même modèle que l'objectif long terme
 * (ProjectionStreams) : le financier = dernier point de `history` − immo,
 * capitalise au taux mensuel équivalent et reçoit les versements ; l'immo croît
 * du seul CRD remboursé. `null` si horizon <= 0 ou historique vide. Le premier
 * point est le dernier de `history` (jonction).
 */
export function projectCompound(
  history: DailyPoint[],
  horizonMonths: number,
  s: CompoundStreams,
): { points: CompoundPoint[]; monthlyContribution: number } | null {
  if (horizonMonths <= 0 || history.length === 0) return null;
  const last = history[history.length - 1];
  const rm = s.annualRate > 0 ? Math.pow(1 + s.annualRate, 1 / 12) - 1 : 0;
  let financial = last.total - s.realEstateStart;
  let realEstate = s.realEstateStart;
  let contributed = last.total;
  const points: CompoundPoint[] = [{ date: last.date, total: last.total, contributed }];
  for (let k = 1; k <= horizonMonths; k++) {
    financial = (financial > 0 ? financial * (1 + rm) : financial) + s.monthlyContribution;
    realEstate += s.realEstateMonthly;
    contributed += s.monthlyContribution + s.realEstateMonthly;
    const total = Math.max(0, financial + realEstate);
    points.push({ date: addMonthsIso(last.date, k), total, contributed: Math.min(total, Math.max(0, contributed)) });
  }
  return { points, monthlyContribution: s.monthlyContribution };
}

/** Point projeté à intérêts composés : `total` = avec intérêts, `contributed` =
 *  patrimoine d'aujourd'hui + versements (+ CRD remboursé), sans aucun intérêt.
 *  L'écart entre les deux = intérêts composés cumulés. */
export interface CompoundPoint extends DailyPoint {
  contributed: number;
}

type TrendData = Pick<DashboardData, "history" | "accounts" | "entries" | "account_history" | "properties" | "property_updates">;

/**
 * L'historique sans « marches fantômes » (calc01) : le serveur vaut 0 un
 * compte avant sa première saisie, si bien qu'un compte ajouté au suivi dessine
 * une marche que la pente prenait pour de l'épargne (+3 527 €/mois au lieu de
 * 916). On reporte chaque compte (et bien) ajouté sur les dates antérieures à
 * son entrée : la courbe garde sa valeur du jour, sa pente ne garde que les flux.
 */
export function trendHistory(data: TrendData): DailyPoint[] {
  const h = data.history;
  if (h.length === 0) return h;
  const start = h[0].date;
  const steps: { date: string; amount: number }[] = [];
  for (const acc of data.accounts) {
    const s = data.account_history[acc.id];
    if (!s?.length || s[0].date <= start) continue;
    const sameDay = data.entries
      .filter((e) => e.account_id === acc.id && e.date === s[0].date)
      .reduce((t, e) => t + e.contribution, 0);
    steps.push({ date: s[0].date, amount: s[0].total - sameDay });
  }
  for (const p of data.properties) {
    const ups = data.property_updates.filter((u) => u.property_id === p.id).sort((a, b) => a.date.localeCompare(b.date));
    if (!ups.length || ups[0].date <= start) continue;
    steps.push({ date: ups[0].date, amount: p.share * (ups[0].estimated_value - ups[0].crd) });
  }
  if (steps.length === 0) return h;
  return h.map((pt) => ({
    date: pt.date,
    total: pt.total + steps.reduce((t, st) => (pt.date < st.date ? t + st.amount : t), 0),
  }));
}

/**
 * Rendement implicite des 12 derniers mois (calc01) : effet marché des
 * comptes financiers (cours, intérêts, crypto — hors versements, comptes
 * ajoutés et immobilier, via decompose) rapporté à leur capital moyen sur la
 * fenêtre, pondéré par le temps. null sous 12 mois d'historique : sur quelques
 * semaines le chiffre est du bruit (« +67 %/an » pour un compte saisi en mai).
 */
export function impliedReturn(data: TrendData, today = new Date()): number | null {
  const h = data.history;
  if (h.length === 0) return null;
  const to = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  const from = addMonthsIso(to, -LINEAR_WINDOW_MONTHS);
  if (h[0].date > from) return null;
  const b = decompose(data, from, to);
  const market = b.marches + b.interetsLivrets + b.crypto + b.autres + b.residu;
  const fin = financialHistory(h.filter((p) => p.date >= from && p.date <= to), data.properties, data.property_updates);
  let weighted = 0;
  let days = 0;
  for (let i = 0; i < fin.length; i++) {
    const next = i + 1 < fin.length ? fin[i + 1].date : to;
    const d = isoDayNumber(next) - isoDayNumber(fin[i].date);
    weighted += fin[i].total * d;
    days += d;
  }
  const mean = days > 0 ? weighted / days : 0;
  return mean > 0 ? market / mean : null;
}
