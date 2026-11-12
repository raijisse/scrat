import type { DashboardData, DashboardLoan, DeferralKind, Installment, InsuranceFields, InsuranceMode, LoanFields, LoanKind, LoanTarget } from "../../types";
import { addMonths, validateInsurance, validateLoan } from "../../utils/loans";
import { loanCrdAt } from "../../utils/propertyEquity";
import { parseAmount } from "../../utils/parseAmount";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { inputValue } from "../../utils/operations";

/**
 * Fiche bien › prêts : lecture d'un formulaire de prêt ou d'assurance, et
 * l'échéancier rangé par année. Fonctions pures ; les montants se formatent
 * à l'écran (useMoney).
 */

export type DurationUnit = "ans" | "mois";

export interface LoanDraft {
  label: string;
  kind: LoanKind;
  principal: string;
  /** En %, comme on le lit sur l'offre de prêt. */
  rate: string;
  duration: string;
  unit: DurationUnit;
  start: string;
  first: string;
  /** La première échéance suit le déblocage (+ 1 mois) tant qu'on ne l'a pas changée. */
  firstTouched: boolean;
  deferral: string;
  deferralKind: DeferralKind;
}

export interface InsuranceDraft {
  label: string;
  start: string;
  mode: InsuranceMode;
  /** €/mois (fixe) ou %/an du restant dû. */
  amount: string;
}

/** Décimal sans bruit flottant : 3,45 % → 0,0345 et non 0,034499999999999996. */
const pctToRate = (pct: number) => Number((pct / 100).toFixed(8));

export function emptyLoanDraft(today: string): LoanDraft {
  return {
    label: "Prêt immobilier", kind: "amortissable", principal: "", rate: "", duration: "25", unit: "ans",
    start: today, first: addMonths(today, 1), firstTouched: false, deferral: "0", deferralKind: "partiel",
  };
}

export function loanDraftOf(l: LoanFields): LoanDraft {
  const years = l.duration_months % 12 === 0;
  return {
    label: l.label, kind: l.kind, principal: inputValue(l.principal, 2), rate: inputValue(l.annual_rate * 100, 4),
    duration: String(years ? l.duration_months / 12 : l.duration_months), unit: years ? "ans" : "mois",
    start: l.start_date, first: l.first_payment_date, firstTouched: true,
    deferral: String(l.deferral_months), deferralKind: l.deferral_kind,
  };
}

/** Les champs d'un prêt, ou la raison du refus (les phrases du serveur). */
export function readLoanDraft(d: LoanDraft): { fields: LoanFields | null; error: string | null } {
  const principal = parseAmount(d.principal);
  const rate = parseAmount(d.rate);
  const duration = parseAmount(d.duration);
  const deferral = d.deferral.trim() === "" ? 0 : parseAmount(d.deferral);
  if (![principal, rate, duration, deferral].every(Number.isFinite) || !d.start || !d.first) return { fields: null, error: null };
  if (!d.label.trim()) return { fields: null, error: "Donne un nom au prêt." };
  const fields: LoanFields = {
    label: d.label.trim(), kind: d.kind, principal, annual_rate: pctToRate(rate),
    duration_months: d.unit === "ans" ? duration * 12 : duration,
    start_date: d.start, first_payment_date: d.first, deferral_months: deferral, deferral_kind: d.deferralKind,
  };
  if (!Number.isInteger(fields.deferral_months) || fields.deferral_months < 0) return { fields: null, error: "Le différé se compte en mois entiers." };
  const error = validateLoan(fields);
  return error ? { fields: null, error } : { fields, error: null };
}

export function emptyInsuranceDraft(start: string): InsuranceDraft {
  return { label: "", start, mode: "fixed", amount: "" };
}

export function insuranceDraftOf(p: InsuranceFields): InsuranceDraft {
  return {
    label: p.label, start: p.start_date, mode: p.mode,
    amount: p.mode === "fixed" ? inputValue(p.monthly ?? 0, 2) : inputValue((p.annual_rate ?? 0) * 100, 4),
  };
}

/** La période d'assurance saisie ; `optional` : un assureur et un montant vides = pas d'assurance. */
export function readInsuranceDraft(d: InsuranceDraft, optional = false): { period: InsuranceFields | null; error: string | null } {
  if (optional && !d.label.trim() && !d.amount.trim()) return { period: null, error: null };
  const amount = parseAmount(d.amount);
  if (!Number.isFinite(amount) || !d.start) return { period: null, error: null };
  if (!d.label.trim()) return { period: null, error: "Indique l'assureur." };
  const period: InsuranceFields = d.mode === "fixed"
    ? { start_date: d.start, label: d.label.trim(), mode: "fixed", monthly: amount }
    : { start_date: d.start, label: d.label.trim(), mode: "rate_on_crd", annual_rate: pctToRate(amount) };
  const error = validateInsurance(period);
  return error ? { period: null, error } : { period, error: null };
}

/** « 25 ans », « 18 mois », « 10 ans et 6 mois ». */
export function durationLabel(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  const years = y ? `${y} an${y > 1 ? "s" : ""}` : "";
  const rest = m ? `${m} mois` : "";
  return years && rest ? `${years} et ${rest}` : years || rest;
}

export interface ScheduleRow extends Installment {
  /** Restant dû effectif après l'échéance (recalé par les corrections). */
  crd: number;
}

export interface ScheduleYear {
  year: number;
  rows: ScheduleRow[];
  /** Échéances de l'année, assurance comprise. */
  paid: number;
  principal: number;
  interest: number;
  insurance: number;
  /** Restant dû après la dernière échéance de l'année. */
  crdEnd: number;
}

/** L'échéancier rangé par année, restant dû effectif à chaque échéance. */
export function scheduleByYear(l: DashboardLoan): ScheduleYear[] {
  const years: ScheduleYear[] = [];
  for (const row of l.view.schedule) {
    const year = Number(row.date.slice(0, 4));
    let y = years[years.length - 1];
    if (!y || y.year !== year) {
      y = { year, rows: [], paid: 0, principal: 0, interest: 0, insurance: 0, crdEnd: 0 };
      years.push(y);
    }
    const crd = loanCrdAt(l, row.date);
    y.rows.push({ ...row, crd });
    y.paid += row.payment + row.insurance;
    y.principal += row.principal;
    y.interest += row.interest;
    y.insurance += row.insurance;
    y.crdEnd = crd;
  }
  return years;
}

/** Les copies d'un bien commun chez les co-déclarants : le même prêt y est créé. */
export function coOwnerTargets(label: string, members: Record<string, Pick<DashboardData, "properties">>): LoanTarget[] {
  const key = normalizeLabel(label);
  return Object.entries(members).flatMap(([profileId, d]) => {
    const p = (d.properties ?? []).find((x) => normalizeLabel(x.label) === key);
    return p ? [{ profile_id: profileId, property_id: p.id }] : [];
  });
}
