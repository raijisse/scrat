import type { CrdSource, DashboardLoan, Property, PropertyUpdate } from "../types";
import { addMonths, effectiveCrd, roundCents } from "./loans";
import { todayLocalIso } from "./dates";

/**
 * Valeur et capital restant dû (CRD) d'un bien : le SEUL accès du front à ces
 * montants (plan 2026-11-12 §5), miroir de src-tauri/src/property_equity.rs.
 * Un bien qui a des prêts prend le CRD de leurs échéanciers, rendus par le
 * serveur (DashboardLoan.view) et recalés par les corrections du restant dû ;
 * sans prêt, celui des relevés. Montants du bien entier : la quote-part
 * s'applique après. src/__tests__/crd-access.test.ts refuse toute autre
 * lecture de `PropertyUpdate.crd` ou `PropertySummary.crd`.
 */

export interface EquityData {
  properties: Property[];
  property_updates: PropertyUpdate[];
  /** Absent des serveurs et caches d'avant les prêts. */
  loans?: DashboardLoan[];
}

/** Un bien à une date : valeur estimée et CRD du bien entier. */
export interface PropertyPoint {
  value: number;
  crd: number;
}

/** Ce qui est payé du bien : valeur − CRD. */
export const netOf = (p: PropertyPoint): number => p.value - p.crd;

/** Capital remboursé entre deux points (négatif si le CRD a monté). */
export const repaidBetween = (from: PropertyPoint, to: PropertyPoint): number => from.crd - to.crd;

// ─── Prêts ───────────────────────────────────────────────────────────────────

export function loansOf(data: Pick<EquityData, "loans">, propertyId: string): DashboardLoan[] {
  return (data.loans ?? []).filter((l) => l.loan.property_id === propertyId);
}

export function hasLoans(data: Pick<EquityData, "loans">, propertyId: string): boolean {
  return (data.loans ?? []).some((l) => l.loan.property_id === propertyId);
}

/** CRD effectif d'un prêt à `date` : l'échéancier du serveur, recalé par la dernière correction. */
export function loanCrdAt(l: DashboardLoan, date: string): number {
  return effectiveCrd(l.loan, l.view.schedule, l.adjustments, date);
}

function loansCrdAt(loans: DashboardLoan[], date: string): number {
  return roundCents(loans.reduce((t, l) => t + loanCrdAt(l, date), 0));
}

/** Capital emprunté et débloqué au plus tard `date`, tous prêts du bien. */
export function principalAt(data: EquityData, propertyId: string, date: string): number {
  return loansOf(data, propertyId).reduce((t, l) => t + (l.loan.start_date <= date ? l.loan.principal : 0), 0);
}

// ─── Relevés ─────────────────────────────────────────────────────────────────

/** Relevés du bien par date ; même jour : l'ordre de saisie (le dernier fait foi). */
function statementsOf(data: EquityData, propertyId: string): PropertyUpdate[] {
  return data.property_updates
    .map((u, i) => ({ u, i }))
    .filter(({ u }) => u.property_id === propertyId)
    .sort((a, b) => a.u.date.localeCompare(b.u.date) || a.i - b.i)
    .map(({ u }) => u);
}

/** CRD d'un relevé tel que le serveur l'envoie (l'échéancier à sa date si le bien a un prêt). */
export function statementCrd(u: PropertyUpdate): number {
  return u.crd;
}

export function statementSource(u: PropertyUpdate): CrdSource {
  return u.crd_source ?? "releve";
}

export function lastStatement(data: EquityData, propertyId: string): PropertyUpdate | null {
  const ups = statementsOf(data, propertyId);
  return ups[ups.length - 1] ?? null;
}

interface Dated {
  date: string;
  value: number;
  crd: number;
}

function dayNumber(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
}

/** Points datés, un par jour (le dernier saisi l'emporte), triés. */
function dedup(points: Dated[]): Dated[] {
  const out: Dated[] = [];
  for (const p of points) {
    if (out.length && out[out.length - 1].date === p.date) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** Valeur interpolée en jours ; CRD tenu jusqu'au point suivant : il ne baisse
 *  qu'aux échéances, qu'un relevé ne date pas (incident du 12/11/2026 : réparti
 *  au prorata, il inventait un remboursement). Tenus aux extrémités, comme
 *  history.rs::equity_series (property_equity::hold_crd). */
function interpolate(points: Dated[], date: string): PropertyPoint {
  const first = points[0];
  if (date <= first.date) return { value: first.value, crd: first.crd };
  const last = points[points.length - 1];
  if (date >= last.date) return { value: last.value, crd: last.crd };
  // Premier point après `date` (il en existe un : date < last.date).
  let lo = 1;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].date <= date) lo = mid + 1;
    else hi = mid;
  }
  const a = points[lo - 1];
  const b = points[lo];
  const t = (dayNumber(date) - dayNumber(a.date)) / (dayNumber(b.date) - dayNumber(a.date));
  return { value: a.value + t * (b.value - a.value), crd: a.crd };
}

function statementPoints(data: EquityData, propertyId: string): Dated[] {
  return dedup(statementsOf(data, propertyId).map((u) => ({ date: u.date, value: u.estimated_value, crd: u.crd })));
}

function propertyOf(data: EquityData, propertyId: string): Property | undefined {
  return data.properties.find((p) => p.id === propertyId);
}

function valueOn(statements: Dated[], property: Property | undefined, date: string): number {
  return statements.length ? interpolate(statements, date).value : property?.purchase_price ?? 0;
}

/** Valeur estimée à `date` : interpolée entre relevés, tenue hors de leur plage, prix d'achat sans relevé. */
export function valueAt(data: EquityData, propertyId: string, date: string): number {
  return valueOn(statementPoints(data, propertyId), propertyOf(data, propertyId), date);
}

/** CRD réel à `date` : celui des prêts (échéance par échéance), sinon celui du
 *  dernier relevé à cette date (le premier avant tout relevé), 0 sans rien. */
export function crdAt(data: EquityData, propertyId: string, date: string): number {
  const loans = loansOf(data, propertyId);
  if (loans.length) return loansCrdAt(loans, date);
  const pts = statementPoints(data, propertyId);
  return pts.length ? interpolate(pts, date).crd : 0;
}

/** Valeur et CRD du jour, comme le patrimoine net du serveur : dernier relevé
 *  (prix d'achat sans relevé), CRD des prêts au jour, sinon celui du dernier relevé. */
export function currentOf(data: EquityData, propertyId: string, today = todayLocalIso()): PropertyPoint & { source: CrdSource } {
  const last = lastStatement(data, propertyId);
  const value = last ? last.estimated_value : propertyOf(data, propertyId)?.purchase_price ?? 0;
  const loans = loansOf(data, propertyId);
  if (loans.length) return { value, crd: loansCrdAt(loans, today), source: "pret" };
  return { value, crd: last ? last.crd : 0, source: "releve" };
}

// ─── Courbe (history.rs::equity_series) ──────────────────────────────────────

/** Les points de la courbe du serveur pour ce bien : ses relevés ; avec un
 *  prêt, aussi les déblocages, échéances et corrections passés, et `today`
 *  (valeur interpolée, CRD des échéanciers). Entre deux points, la valeur est
 *  linéaire et le CRD tenu (interpolate). */
function curvePoints(data: EquityData, propertyId: string, today: string): Dated[] {
  const statements = statementPoints(data, propertyId);
  const loans = loansOf(data, propertyId);
  if (!loans.length) return statements;
  const property = propertyOf(data, propertyId);
  const dates = new Set(statements.map((u) => u.date));
  for (const l of loans) {
    if (l.loan.start_date <= today) dates.add(l.loan.start_date);
    for (const row of l.view.schedule) {
      if (row.date > today) break;
      dates.add(row.date);
    }
    for (const a of l.adjustments) if (a.date <= today) dates.add(a.date);
  }
  dates.add(today);
  return [...dates].sort().map((date) => ({ date, value: valueOn(statements, property, date), crd: loansCrdAt(loans, date) }));
}

/** Un bien tel que la courbe du patrimoine le compte, calculé une fois pour plusieurs dates. */
export interface PropertyCurve {
  /** Premier jour du bien dans le suivi : son premier relevé, ou le déblocage d'un prêt ; avec
   *  `heldFrom`, le premier jour de la courbe. */
  since: string | null;
  /** Valeur et CRD à `date` ; null avant `since`. */
  at(date: string): PropertyPoint | null;
}

/** `heldFrom` : premier jour de la courbe du patrimoine (`history[0].date`). Le serveur compte
 *  chaque bien dès ce jour, son premier point tenu avant lui (history.rs value_at), et rien avant :
 *  sans `heldFrom`, un bien relevé plus tard passe pour ajouté pendant la période, et un bien
 *  relevé plus tôt est compté là où la courbe ne l'a pas. */
export function propertyCurve(data: EquityData, propertyId: string, today = todayLocalIso(), heldFrom?: string): PropertyCurve {
  let pts = curvePoints(data, propertyId, today);
  const property = propertyOf(data, propertyId);
  // Sans relevé ni prêt, le serveur compte le prix d'achat à plat (history.rs::equity_series).
  if (!pts.length && heldFrom != null && property) pts = [{ date: heldFrom, value: property.purchase_price, crd: 0 }];
  const first = pts[0]?.date ?? null;
  const since = first != null && heldFrom != null ? heldFrom : first;
  return { since, at: (date) => (since == null || date < since ? null : interpolate(pts, date)) };
}

/** Le bien à `date` tel que la courbe du patrimoine le compte ; null avant son entrée dans le suivi. */
export function propertyAt(data: EquityData, propertyId: string, date: string, today = todayLocalIso(), heldFrom?: string): PropertyPoint | null {
  return propertyCurve(data, propertyId, today, heldFrom).at(date);
}

/** Premier jour du bien dans le suivi (cf. PropertyCurve.since). */
export function trackedSince(data: EquityData, propertyId: string, today = todayLocalIso(), heldFrom?: string): string | null {
  return propertyCurve(data, propertyId, today, heldFrom).since;
}

/** Part nette de tous les biens, quote-parts comprises, comme la courbe du
 *  serveur : tenue avant le premier point, prix d'achat sans relevé ni prêt.
 *  Rend une fonction de la date : les courbes sont calculées une fois. */
export function equityCurve(data: EquityData, today = todayLocalIso()): (date: string) => number {
  const curves = data.properties.map((p) => ({ p, pts: curvePoints(data, p.id, today) }));
  return (date) => curves.reduce((t, { p, pts }) => t + p.share * (pts.length ? netOf(interpolate(pts, date)) : p.purchase_price), 0);
}

export function equityAt(data: EquityData, date: string, today = todayLocalIso()): number {
  return equityCurve(data, today)(date);
}

// ─── Projection ──────────────────────────────────────────────────────────────

const DAYS_PER_MONTH = 30.4375;
/** Horizon le plus long d'une projection (monthsToTargetWithInterest). */
export const MAX_PROJECTION_MONTHS = 1200;

/**
 * Baisse mensuelle du CRD d'un bien SANS prêt (bien entier) : pente en jours
 * sur les relevés des 12 mois qui précèdent le dernier. Deux relevés le même
 * mois, ou une réestimation à CRD constant, ne l'annulent pas. 0 sans pente
 * connue (moins de deux dates) ou si le CRD a monté (renégociation).
 * Projection seulement (mois À VENIR) : jamais le CRD d'un relevé passé ou du
 * jour, qui ne baisse qu'aux échéances (incident du 12/11/2026).
 */
export function crdMonthlyDrop(updates: PropertyUpdate[]): number {
  const ups = [...updates].sort((a, b) => a.date.localeCompare(b.date));
  if (ups.length < 2) return 0;
  const last = ups[ups.length - 1];
  const from = addMonths(last.date, -12);
  const win = ups.filter((u) => u.date >= from);
  // Rien d'autre dans l'année : on garde le relevé précédent, même ancien.
  const first = win.length >= 2 ? win[0] : ups[ups.length - 2];
  const days = dayNumber(last.date) - dayNumber(first.date);
  const drop = first.crd - last.crd;
  if (days <= 0 || drop <= 0) return 0;
  return (drop / days) * DAYS_PER_MONTH;
}

/**
 * Capital remboursé chaque mois à venir, quote-parts comprises : `[k − 1]` =
 * entre `today` + (k − 1) mois et `today` + k mois. Un prêt suit son échéancier
 * (montant variable, nul après la dernière échéance ; négatif pendant un différé
 * total) ; un bien sans prêt garde la pente de ses relevés jusqu'à un CRD nul.
 * Vide si rien n'est remboursé.
 */
export function monthlyRepayments(
  data: EquityData,
  today = todayLocalIso(),
  horizon = MAX_PROJECTION_MONTHS,
  /** Mois du calendrier : le 1er = de aujourd'hui à la fin du mois en cours, puis un mois civil
   *  chacun. Les objectifs avancent ainsi (fin d'année) : sinon l'échéance de janvier tombe dans
   *  l'année en cours. Sans : des mois glissants depuis aujourd'hui (courbe projetée). */
  calendar = false,
): number[] {
  const out: number[] = [];
  const [ty, tm] = today.split("-").map(Number);
  const monthEnd = (k: number) => new Date(Date.UTC(ty, tm - 1 + k, 0)).toISOString().slice(0, 10);
  const bound = (k: number) => (k === 0 ? today : calendar ? monthEnd(k) : addMonths(today, k));
  const add = (k: number, amount: number) => {
    while (out.length < k) out.push(0);
    out[k - 1] += amount;
  };
  for (const p of data.properties) {
    const loans = loansOf(data, p.id);
    if (loans.length) {
      const end = loans.reduce((m, l) => (l.view.end_date > m ? l.view.end_date : m), today);
      let before = loansCrdAt(loans, today);
      for (let k = 1; k <= horizon && bound(k - 1) <= end; k++) {
        const after = loansCrdAt(loans, bound(k));
        add(k, p.share * (before - after));
        before = after;
      }
      continue;
    }
    const drop = crdMonthlyDrop(statementsOf(data, p.id));
    let remaining = currentOf(data, p.id, today).crd;
    for (let k = 1; k <= horizon && drop > 0 && remaining > 0; k++) {
      const step = Math.min(drop, remaining);
      add(k, p.share * step);
      remaining -= step;
    }
  }
  while (out.length && Math.abs(out[out.length - 1]) < 1e-9) out.pop();
  return out;
}

/**
 * Ce que rapporte la revente d'un bien, mois du calendrier par mois : `[0]` =
 * aujourd'hui, `[k]` = fin du k-ième mois ; longueur `months + 1`. Quote-part
 * comprise, jamais négatif. Même chemin immobilier que la courbe du patrimoine
 * (valeur du dernier relevé tenue, CRD de l'échéancier ou pente des relevés).
 * Bien inconnu : des zéros.
 */
export function resaleCurve(data: EquityData, propertyId: string, months: number, today = todayLocalIso()): number[] {
  const p = propertyOf(data, propertyId);
  const out: number[] = new Array(months + 1).fill(0);
  if (!p) return out;
  let acc = p.share * netOf(currentOf(data, propertyId, today));
  out[0] = Math.max(0, acc);
  const repaid = monthlyRepayments({ ...data, properties: [p] }, today, months, true);
  for (let k = 1; k <= months; k++) {
    acc += repaid[k - 1] ?? 0;
    out[k] = Math.max(0, acc);
  }
  return out;
}
