import type { DailyPoint, Projection, Property, PropertyUpdate } from "../types";

export interface YearlyCheckpoint {
  year: number;
  projected: number;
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

export function computeYearlyCheckpoints(inputs: ProjectionStreams): YearlyCheckpoint[] {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  const now = new Date();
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
    checkpoints.push({ year, projected: Math.min(financial + realEstate, target) });
    if (financial + realEstate >= target) break;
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

export function computeMonthlyCrdDelta(
  properties: Property[],
  updates: PropertyUpdate[],
): number {
  let totalMonthlyDelta = 0;
  for (const prop of properties) {
    const propUpdates = updates
      .filter((u) => u.property_id === prop.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (propUpdates.length < 2) continue;
    const prev = propUpdates[propUpdates.length - 2];
    const last = propUpdates[propUpdates.length - 1];
    const crdDrop = prev.crd - last.crd;
    if (crdDrop <= 0) continue;
    const d0 = new Date(prev.date);
    const d1 = new Date(last.date);
    const months = (d1.getFullYear() - d0.getFullYear()) * 12 + (d1.getMonth() - d0.getMonth());
    if (months <= 0) continue;
    totalMonthlyDelta += (crdDrop / months) * prop.share;
  }
  return totalMonthlyDelta;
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
