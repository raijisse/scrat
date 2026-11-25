import type { Account, DueOccurrence, PlanOverrides, Position, RecurringPlan } from "../../types";
import { splitScopedId } from "../../ScopeContext";
import { propose } from "../../utils/plans";
import { parseAmount } from "../../utils/parseAmount";

/**
 * Une ligne de « À confirmer » : l'échéance, ses corrections (cours, parts,
 * frais tapés), la proposition qui en résulte et ce que confirmer enverrait.
 * Pur : partagé par la carte de l'accueil et l'étape du point, qui compte
 * l'échéance dans son pré-rempli avant de la confirmer avec le relevé.
 */

export type DueField = "price" | "shares" | "fees";

export interface DueEdit {
  open: boolean;
  /** Ce que l'utilisateur a tapé ; un champ non touché suit la proposition. */
  typed: Partial<Record<DueField, string>>;
}

export interface DueRow {
  due: DueOccurrence;
  account?: Account;
  line?: Position;
  /** Ce que Confirmer envoie : cours, parts et frais affichés. */
  sent: PlanOverrides;
  /** Proposition après corrections ; null : correction invalide. */
  view: DueOccurrence["proposal"] | null;
  error: string | null;
  /** Achat sans cours connu ni saisi : rien à confirmer encore. */
  needsPrice: boolean;
  owner?: string;
}

export interface DueRowCtx {
  accounts: Account[];
  positions: Position[];
  plans: RecurringPlan[];
  isFoyer: boolean;
}

export const dueKey = (d: Pick<DueOccurrence, "plan_id" | "date">) => `${d.plan_id}|${d.date}`;

export function dueRow(due: DueOccurrence, edit: DueEdit | undefined, o: DueRowCtx): DueRow {
  const account = o.accounts.find((a) => a.id === due.account_id);
  const plan = o.plans.find((p) => p.id === due.plan_id);
  const line = due.proposal.position_id ? o.positions.find((p) => p.id === due.proposal.position_id) : undefined;
  const typed: PlanOverrides = {};
  for (const f of ["price", "shares", "fees"] as const) {
    const raw = edit?.typed[f];
    if (raw != null && raw.trim() !== "") typed[f] = parseAmount(raw);
  }
  let view: DueRow["view"] = due.proposal;
  let error: string | null = null;
  if (due.kind === "buy" && plan && account && Object.keys(typed).length > 0) {
    const p = due.proposal;
    const close = p.price != null && p.price_date ? { date: p.price_date, price: p.price } : null;
    try {
      view = propose(plan, account.envelope_type, close, typed);
    } catch (e) {
      view = null;
      error = (e as Error).message;
    }
  }
  const needsPrice = due.kind === "buy" && view != null && view.price == null && !(view.shares === 0);
  // Le serveur recalculerait sur son cache du moment (une clôture arrivée
  // depuis l'affichage) : on envoie ce qui est affiché.
  const sent = due.kind === "buy" && view?.price != null && view.shares != null
    ? { price: view.price, shares: view.shares, fees: view.fees }
    : typed;
  return { due, account, line, sent, view, error, needsPrice, owner: o.isFoyer ? splitScopedId(due.plan_id)?.profileId : undefined };
}

/** Prête à confirmer : correction lisible, cours connu. */
export const dueReady = (r: Pick<DueRow, "view" | "needsPrice">) => r.view != null && !r.needsPrice;

/** Ce que dit « Tout confirmer » : « 2 échéances confirmées », « Intérêts 2026 confirmés
 *  (4 livrets) », « 2 échéances et intérêts 2026 confirmés ». */
export function confirmedAll(plans: number, years: number[]): string {
  const dues = `${plans} ${plans > 1 ? "échéances" : "échéance"}`;
  if (years.length === 0) return `${dues} confirmée${plans > 1 ? "s" : ""}`;
  const which = [...new Set(years)].sort().join(", ");
  if (plans > 0) return `${dues} et intérêts ${which} confirmés`;
  return `Intérêts ${which} confirmés${years.length > 1 ? ` (${years.length} livrets)` : ""}`;
}
