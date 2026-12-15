import type { PlanRange, ProjectPlan } from "./projectPlan";

/**
 * L'équation d'un projet Immobilier au mois de référence du plan :
 * prix + frais = crédit + revente + épargne + ce qui manque.
 */
export interface Funding {
  price: number | null;
  notary: number;
  /** Prix + frais ; null sans prix. */
  total: number | null;
  loan: number;
  resale: number;
  savings: number;
  /** total − (crédit + revente + épargne) : > 0 il manque, < 0 ça passe ; null sans prix. */
  gap: number | null;
  /** Ce que l'épargne doit réunir à la date : total − crédit − revente (plancher 0) ; null sans prix. */
  toSave: number | null;
  /** Épargne retenue aujourd'hui. */
  saved: number;
  /** Fourchette du surplus en argent (taux ±1, positif : ça passe) ; null sans fourchette. */
  range: PlanRange | null;
}

export function fundingOf(plan: ProjectPlan, price: number | null): Funding {
  const total = price === null ? null : price + plan.notary;
  const gap = total === null ? null : total - (plan.principal + plan.resale + plan.savings);
  // Le verdict du plan est en prix ; en argent, c'est le même écart frais compris.
  const head = plan.head;
  const fees = price !== null && price > 0 ? 1 + plan.notary / price : 1;
  const range = head?.kind === "gap" && head.range ? { low: head.range.low * fees, high: head.range.high * fees } : null;
  const toSave = total === null ? null : Math.max(0, total - plan.principal - plan.resale);
  return { price, notary: plan.notary, total, loan: plan.principal, resale: plan.resale, savings: plan.savings, gap, toSave, saved: plan.savingsNow, range };
}
