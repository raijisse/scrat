import type {
  Installment, InsuranceFields, Loan, LoanAdjustment, LoanFields, LoanInsurancePeriod, LoanKind, LoanView,
} from "../types";

/**
 * Prêt amorti, miroir exact de src-tauri/src/loans.rs (mêmes arrondis, même
 * ordre des opérations) : aperçu de la mensualité dans le formulaire et calcul
 * de la démo. Ailleurs, le front lit l'échéancier rendu par le serveur
 * (DashboardLoan.view) via utils/propertyEquity.ts. La parité est vérifiée des
 * deux côtés sur src/utils/__tests__/fixtures/loans.golden.json.
 */

// Bornes du serveur : un pourcentage saisi à la place d'un décimal (3,5 au lieu de 0,035) est refusé.
export const MAX_LOAN_RATE = 0.2;
export const MAX_INSURANCE_RATE = 0.05;
export const MAX_DURATION_MONTHS = 480;

/** Arrondi au centime, la moitié s'éloignant de zéro comme f64::round ; `+ 0` efface un -0. */
export function roundCents(x: number): number {
  return (Math.sign(x) * Math.round(Math.abs(x) * 100)) / 100 + 0;
}

/** x^n par carrés successifs, comme `f64::powi` (__powidf2) : Math.pow peut différer d'un ulp. */
function powi(a: number, n: number): number {
  const recip = n < 0;
  let b = Math.abs(n);
  let r = 1;
  for (;;) {
    if (b & 1) r *= a;
    b = Math.floor(b / 2);
    if (b === 0) break;
    a *= a;
  }
  return recip ? 1 / r : r;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** « AAAA-MM-JJ » + `months` mois, ramené à la fin d'un mois plus court (31 janv. → 29 févr.). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad2(nm + 1)}-${pad2(Math.min(d, last))}`;
}

/** Date de l'échéance `k` (1 = première) : décalée depuis la première, pour garder le 31. */
export function installmentDate(loan: Pick<Loan, "first_payment_date">, k: number): string {
  return addMonths(loan.first_payment_date, Math.max(0, k - 1));
}

function regularPayment(kind: LoanKind, crd: number, r: number, n: number): number {
  if (n === 0) return 0;
  if (kind === "in_fine") return roundCents(crd * r);
  if (r === 0) return roundCents(crd / n);
  return roundCents((crd * r) / (1 - powi(1 + r, -n)));
}

function insuranceFor(loanId: string, periods: LoanInsurancePeriod[], date: string, crdBefore: number): number {
  // À date d'effet égale, la dernière saisie l'emporte (max_by_key côté serveur).
  let inForce: LoanInsurancePeriod | null = null;
  for (const p of periods) {
    if (p.loan_id !== loanId || p.start_date > date) continue;
    if (!inForce || p.start_date >= inForce.start_date) inForce = p;
  }
  if (!inForce) return 0;
  return inForce.mode === "fixed"
    ? roundCents(inForce.monthly ?? 0)
    : roundCents(((inForce.annual_rate ?? 0) / 12) * crdBefore);
}

type LoanCore = Pick<Loan, "id" | "kind" | "principal" | "annual_rate" | "duration_months" | "start_date" | "first_payment_date" | "deferral_months" | "deferral_kind">;

function amortize(loan: LoanCore, insurance: LoanInsurancePeriod[]): { rows: Installment[]; regular: number } {
  const r = loan.annual_rate / 12;
  const total = loan.duration_months;
  const deferral = Math.min(loan.deferral_months, total);
  let crd = roundCents(loan.principal);
  let regular = 0;
  const rows: Installment[] = [];
  for (let k = 1; k <= total; k++) {
    const date = installmentDate(loan, k);
    const interest = roundCents(crd * r);
    let principal: number;
    if (k <= deferral) {
      principal = loan.deferral_kind === "total" ? -interest : 0;
    } else {
      if (k === deferral + 1) regular = regularPayment(loan.kind, crd, r, total - deferral);
      if (k === total) principal = crd;
      else if (loan.kind === "in_fine") principal = 0;
      else principal = Math.min(regular - interest, crd);
    }
    principal = roundCents(principal);
    const crdAfter = roundCents(crd - principal);
    rows.push({
      number: k,
      date,
      payment: roundCents(principal + interest),
      principal,
      interest,
      insurance: insuranceFor(loan.id, insurance, date, crd),
      crd_after: crdAfter,
    });
    crd = crdAfter;
  }
  return { rows, regular };
}

/** Échéancier théorique, assurance comprise (celle des autres prêts ignorée). */
export function schedule(loan: LoanCore, insurance: LoanInsurancePeriod[] = []): Installment[] {
  return amortize(loan, insurance).rows;
}

/** Nombre d'échéances datées au plus `date` (une échéance est payée le jour même). */
export function paidCount(rows: Pick<Installment, "date">[], date: string): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].date <= date) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 0 avant le déblocage, le capital jusqu'à la 1re échéance, puis le CRD après la dernière échéance ≤ date. */
export function scheduledCrd(loan: Pick<Loan, "principal" | "start_date">, rows: Pick<Installment, "date" | "crd_after">[], date: string): number {
  if (date < loan.start_date) return 0;
  const paid = paidCount(rows, date);
  return paid === 0 ? roundCents(loan.principal) : rows[paid - 1].crd_after;
}

/** CRD effectif : l'échéancier recalé par la dernière correction datée au plus `date`
 *  (CRD × constaté / échéancier à la date de la correction). */
export function effectiveCrd(
  loan: Pick<Loan, "id" | "principal" | "start_date">,
  rows: Pick<Installment, "date" | "crd_after">[],
  adjustments: LoanAdjustment[],
  date: string,
): number {
  const scheduled = scheduledCrd(loan, rows, date);
  let latest: { date: string; ratio: number } | null = null;
  for (const a of adjustments) {
    if (a.loan_id !== loan.id || a.date > date) continue;
    const at = scheduledCrd(loan, rows, a.date);
    // Une correction là où l'échéancier vaut 0 (avant déblocage) ne donne pas de ratio.
    if (!(at > 0)) continue;
    if (!latest || a.date >= latest.date) latest = { date: a.date, ratio: a.outstanding / at };
  }
  return latest ? roundCents(scheduled * latest.ratio) : scheduled;
}

function sumCents(rows: Installment[], field: (row: Installment) => number): number {
  return roundCents(rows.reduce((t, row) => t + field(row), 0));
}

/** Le calcul d'un prêt au jour `today`, comme `loans::loan_view`. */
export function loanView(loan: LoanCore, adjustments: LoanAdjustment[], insurance: LoanInsurancePeriod[], today: string): LoanView {
  const { rows, regular } = amortize(loan, insurance);
  const crdToday = effectiveCrd(loan, rows, adjustments, today);
  const paid = paidCount(rows, today);
  const past = rows.slice(0, paid);
  const totalInterest = sumCents(rows, (row) => row.interest);
  const totalInsurance = sumCents(rows, (row) => row.insurance);
  return {
    loan_id: loan.id,
    monthly_payment: regular,
    current_insurance: rows[paid]?.insurance ?? 0,
    end_date: rows.length ? rows[rows.length - 1].date : loan.first_payment_date,
    crd_today: crdToday,
    // Un différé total fait monter le CRD au-dessus du capital : rien de remboursé, pas un montant négatif.
    capital_repaid: today < loan.start_date ? 0 : roundCents(Math.max(0, loan.principal - crdToday)),
    interest_paid: sumCents(past, (row) => row.interest),
    insurance_paid: sumCents(past, (row) => row.insurance),
    total_interest: totalInterest,
    total_insurance: totalInsurance,
    total_cost: roundCents(totalInterest + totalInsurance),
    schedule: rows,
  };
}

/** Échéance régulière (capital + intérêts) d'un prêt saisi : l'aperçu du formulaire. */
export function previewPayment(fields: LoanFields): number {
  return amortize({ ...fields, id: "" }, []).regular;
}

/** Assurance de la première échéance d'une période saisie (aperçu du formulaire). */
export function previewInsurance(fields: LoanFields, period: InsuranceFields): number {
  // L'id en dernier : un prêt enregistré garderait sinon le sien, que la période (loan_id "") ne vise pas.
  const rows = amortize({ ...fields, id: "" }, [{ id: "", loan_id: "", ...period }]).rows;
  return rows.find((row) => row.date >= period.start_date)?.insurance ?? rows[0]?.insurance ?? 0;
}

// ─── Validations (mêmes refus, mêmes phrases que le serveur) ─────────────────

export function validateLoan(loan: LoanFields): string | null {
  if (!(Number.isFinite(loan.principal) && loan.principal > 0)) return "Le montant emprunté doit être supérieur à 0\u00a0€.";
  if (!(loan.annual_rate >= 0 && loan.annual_rate < MAX_LOAN_RATE)) return "Le taux doit être compris entre 0\u00a0% et 20\u00a0%.";
  if (!(Number.isInteger(loan.duration_months) && loan.duration_months >= 1 && loan.duration_months <= MAX_DURATION_MONTHS)) {
    return `La durée doit être comprise entre 1 et ${MAX_DURATION_MONTHS} mois.`;
  }
  if (loan.deferral_months >= loan.duration_months) return "Le différé doit être plus court que la durée du prêt.";
  if (loan.first_payment_date < loan.start_date) return "La première échéance ne peut pas précéder le déblocage des fonds.";
  return null;
}

export function validateInsurance(period: InsuranceFields): string | null {
  if (period.mode === "fixed") {
    if (period.monthly == null) return "Indique le montant mensuel de l'assurance.";
    if (!(Number.isFinite(period.monthly) && period.monthly >= 0)) return "Le montant de l'assurance doit être positif ou nul.";
    if (period.annual_rate != null) return "Une assurance à montant fixe n'a pas de taux.";
  } else {
    if (period.annual_rate == null) return "Indique le taux de l'assurance.";
    if (!(period.annual_rate >= 0 && period.annual_rate < MAX_INSURANCE_RATE)) return "Le taux de l'assurance doit être compris entre 0\u00a0% et 5\u00a0%.";
    if (period.monthly != null) return "Une assurance au taux sur le restant dû n'a pas de montant fixe.";
  }
  return null;
}

export function validateAdjustment(loan: Pick<Loan, "start_date">, a: Pick<LoanAdjustment, "date" | "outstanding">): string | null {
  if (!(Number.isFinite(a.outstanding) && a.outstanding >= 0)) return "Le restant dû ne peut pas être négatif.";
  if (a.date < loan.start_date) return "La correction ne peut pas précéder le déblocage du prêt.";
  return null;
}
