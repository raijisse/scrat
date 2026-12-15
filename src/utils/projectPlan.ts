import type { LoanTerms } from "../types";
import { paymentFor, principalFor } from "./borrowing";
import { ceil10, monthsBetween, ymAdd } from "./projects";
import { streamTotals, type ProjectionStreams } from "./projections";

/** Horizon du moteur : 100 ans, au-delà un projet n'est « jamais » atteint. */
export const PLAN_MONTHS = 1200;

/** Une part mise de côté : un montant à un mois donné, plus un versement mensuel. */
export interface PartPlan { base_amount: number; base_month: string; monthly: number }

/** L'argent d'un autre projet, retranché mois par mois, plafonné à `cap`.
 *  `until` (AAAA-MM) fige les parts à cette date ; null = elles courent. */
export interface Earmark { cap: number; parts: PartPlan[]; until: string | null }

/** Valeur à garder dans un tableau d'index k (0 = ce mois-ci), la dernière au-delà. */
function at(arr: number[], k: number): number {
  return arr.length === 0 ? 0 : arr[Math.min(k, arr.length - 1)];
}

/** Montant réservé par un autre projet à chaque mois (index 0 = aujourd'hui), plafonné à `cap`. */
export function earmarkCurve(e: Earmark, months: number, today: string): number[] {
  const now = today.slice(0, 7);
  const out: number[] = [];
  for (let k = 0; k <= months; k++) {
    let month = ymAdd(now, k);
    if (e.until && e.until < month) month = e.until;
    const total = e.parts.reduce((t, p) => t + p.base_amount + p.monthly * monthsBetween(p.base_month, month), 0);
    out.push(Math.min(e.cap, total));
  }
  return out;
}

/** [0] = start ; [k] = streamTotals(streams)[k-1] ; moins `minus` et les earmarks ; jamais négatif. */
export function measureCurve(o: {
  start: number;
  streams: Omit<ProjectionStreams, "target">;
  minus: number;
  earmarks: Earmark[];
  months: number;
  today: string;
}): number[] {
  const totals = [o.start, ...streamTotals(o.streams, o.months)];
  const marks = o.earmarks.map((e) => earmarkCurve(e, o.months, o.today));
  return totals.map((t, k) => Math.max(0, t - o.minus - marks.reduce((s, m) => s + m[k], 0)));
}

export interface PlanInput {
  price: number | null;
  month: string | null;
  notaryRate: number;
  loan: LoanTerms | null;
  savings: number[];
  resale: number[];
  today: string;
  /** Épargne sans nouveau versement, mois par mois ; absent : savings[0] gardé à plat. */
  idle?: number[];
  /** Taux annuel des nouveaux versements ; absent : 0. */
  annualRate?: number;
  /** La même épargne, personne par personne (savings et idle en sont la somme) : le rythme de chacun, à son taux. */
  shares?: PlanShare[];
}
export interface PlanShare { id: string; savings: number[]; idle: number[]; annualRate: number }
export interface PlanRange { low: number; high: number }
export interface PlanLevers { payment: number | null; principal: number | null; month: string | null }
export type PlanHead =
  | { kind: "budget"; month: string; value: number; range: PlanRange | null }
  | { kind: "date"; month: string | null; early: string | null; late: string | null }
  | { kind: "gap"; month: string; value: number; range: PlanRange | null; levers: PlanLevers | null };
export interface ProjectPlan {
  /** null : ni prix ni date. */
  head: PlanHead | null;
  /** La date, sinon la date possible, sinon le mois en cours. */
  refMonth: string;
  /** 0 sans crédit. */
  principal: number;
  payment: number;
  /** Crédit fixé en montant : mensualité à taux ±1. */
  paymentRange: PlanRange | null;
  /** Taux de la fourchette (plancher 0). */
  rates: { down: number; up: number } | null;
  /** Au mois de référence. */
  resale: number;
  savings: number;
  notary: number;
  /** Aujourd'hui (mois 0) : épargne + revente. */
  now: number;
  /** Ce qu'il faut réunir : prix et frais, moins l'emprunt (plancher 0) ; null sans prix. */
  need: number | null;
  /** Premier mois où le budget atteint le prix ; null sans prix ou jamais. */
  possible: string | null;
  /** Rythme : ce qui est versé chaque mois (l'écart entre l'épargne et l'épargne au repos sur 12 mois, hors intérêts) ;
   *  avec des parts par personne, la somme des leurs. */
  monthly: number;
  /** Épargne retenue aujourd'hui (mois 0), sans la revente. */
  savingsNow: number;
  /** Par personne (`shares`) : son épargne retenue aujourd'hui et son rythme ; [] sans parts. */
  by: { id: string; now: number; monthly: number }[];
  /** Versement mensuel qui comble ce qui manque à la date du projet ; null sans prix, sans date ou rien à combler. */
  monthlyNeeded: number | null;
  /** (savings[k] + resale[k] + principal) / (1 + notaryRate). */
  budget: (k: number) => number;
  /** Crédit en mensualité : budget à taux +1 (low) et −1 (high). */
  band: (k: number) => PlanRange | null;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Valeur acquise d'un euro versé chaque mois pendant n mois, au taux annuel donné. */
function annuityAt(annualRate: number): (n: number) => number {
  const r = Math.pow(1 + annualRate, 1 / 12) - 1;
  return (n) => (r === 0 ? n : (Math.pow(1 + r, n) - 1) / r);
}

/** Moteur d'un projet : budget à chaque mois, date possible, écart, fourchette de taux et leviers. */
export function projectPlan(input: PlanInput): ProjectPlan {
  const { price, month, notaryRate, loan, savings, resale } = input;
  const now = input.today.slice(0, 7);
  const kOf = (m: string) => monthsBetween(now, m);
  const byPayment = loan !== null && loan.payment !== null;

  // Capital emprunté pour un taux donné (0 sans crédit ; fixe en mode montant).
  const principalAt = (rate: number): number => {
    if (!loan) return 0;
    return byPayment ? principalFor(loan.payment as number, rate, loan.months) : (loan.principal ?? 0);
  };
  const budgetWith = (principal: number) => (k: number) => (at(savings, k) + at(resale, k) + principal) / (1 + notaryRate);
  /** Premier mois (≤ PLAN_MONTHS) où le budget atteint `price`, null sinon. */
  const firstMonth = (budget: (k: number) => number, target: number): string | null => {
    for (let k = 0; k <= PLAN_MONTHS; k++) if (budget(k) >= target) return ymAdd(now, k);
    return null;
  };

  const principal = principalAt(loan?.rate ?? 0);
  const payment = !loan ? 0 : byPayment ? (loan.payment as number) : paymentFor(principal, loan.rate, loan.months);
  const budget = budgetWith(principal);

  const rates = loan ? { down: round4(Math.max(0, loan.rate - 0.01)), up: round4(loan.rate + 0.01) } : null;
  const budgetDown = rates && byPayment ? budgetWith(principalAt(rates.down)) : null;
  const budgetUp = rates && byPayment ? budgetWith(principalAt(rates.up)) : null;
  const band = (k: number): PlanRange | null => (budgetDown && budgetUp ? { low: budgetUp(k), high: budgetDown(k) } : null);
  const paymentRange: PlanRange | null =
    loan && !byPayment && rates
      ? { low: Math.max(0, paymentFor(principal, rates.down, loan.months)), high: paymentFor(principal, rates.up, loan.months) }
      : null;

  const possible = price === null ? null : firstMonth(budget, price);
  const refMonth = month !== null ? ymAdd(now, kOf(month)) : (possible ?? now);
  const kRef = kOf(refMonth);

  let head: PlanHead | null = null;
  if (price === null && month !== null) {
    head = { kind: "budget", month: refMonth, value: budget(kRef), range: band(kRef) };
  } else if (price !== null && month === null) {
    head = {
      kind: "date",
      month: possible,
      early: budgetDown ? firstMonth(budgetDown, price) : null,
      late: budgetUp ? firstMonth(budgetUp, price) : null,
    };
  } else if (price !== null && month !== null) {
    const value = budget(kRef) - price;
    const b = band(kRef);
    let levers: PlanLevers | null = null;
    if (value < 0) {
      const needed = -value * (1 + notaryRate);
      levers = {
        payment: loan && byPayment ? ceil10(paymentFor(principal + needed, loan.rate, loan.months)) : null,
        principal: loan && !byPayment ? ceil10(principal + needed) : null,
        month: possible,
      };
    }
    head = { kind: "gap", month: refMonth, value, range: b && { low: b.low - price, high: b.high - price }, levers };
  }

  // Ce qu'il faut réunir : prix et frais, moins l'emprunt (plancher 0) ; null sans prix.
  const need = price === null ? null : Math.max(0, price * (1 + notaryRate) - principal);

  const annuity = annuityAt(input.annualRate ?? 0);
  const idleAt = (k: number) => (input.idle ? at(input.idle, k) : at(savings, 0));
  /** Versé chaque mois : l'écart à 12 mois avec l'épargne au repos, sans les intérêts du versement. */
  const paceOf = (s: number[], idle: (k: number) => number, a: (n: number) => number) => Math.max(0, (at(s, 12) - idle(12)) / a(12));
  const by = (input.shares ?? []).map((x) => ({
    id: x.id,
    now: at(x.savings, 0),
    monthly: paceOf(x.savings, (k) => at(x.idle, k), annuityAt(x.annualRate)),
  }));

  // Versement mensuel : ce qu'il faut réunir à la date, moins l'épargne au repos et la revente.
  let monthlyNeeded: number | null = null;
  if (need !== null && month !== null) {
    const k = kOf(month);
    const missing = need - idleAt(Math.max(0, k)) - at(resale, Math.max(0, k));
    if (missing > 0) monthlyNeeded = ceil10(missing / annuity(Math.max(1, k)));
  }

  return {
    head,
    refMonth,
    principal,
    payment,
    paymentRange,
    rates,
    resale: at(resale, kRef),
    savings: at(savings, kRef),
    notary: (price ?? budget(kRef)) * notaryRate,
    now: at(savings, 0) + at(resale, 0),
    possible,
    monthly: input.shares ? by.reduce((t, b) => t + b.monthly, 0) : paceOf(savings, idleAt, annuity),
    savingsNow: at(savings, 0),
    by,
    monthlyNeeded,
    need,
    budget,
    band,
  };
}

/** Flux sans nouvel apport : le flux net tombe à 0 s'il est positif ; un retrait net reste, sur l'épargne. */
export function idleStreams(s: Omit<ProjectionStreams, "target">): Omit<ProjectionStreams, "target"> {
  // Le flux net : un virement entre livret et autre épargne n'est pas un retrait.
  const net = s.savingsMonthly + (s.livrets ?? []).reduce((a, l) => a + l.monthly, 0);
  const out = { ...s, savingsMonthly: Math.min(0, net) };
  if (s.livrets) out.livrets = s.livrets.map((l) => ({ ...l, monthly: 0 }));
  return out;
}

/** Barre d'un projet, en % : ce qui est réuni aujourd'hui sur ce qu'il faut réunir ;
 *  pleine quand l'emprunt couvre tout, null sans prix. Pleine ⇔ achat possible aujourd'hui. */
export function planProgress(plan: ProjectPlan): number | null {
  if (plan.need === null) return null;
  return plan.need === 0 ? 100 : (plan.now / plan.need) * 100;
}
