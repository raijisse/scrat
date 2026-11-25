import type { PointStep } from "./pointModel";
import { initialDraft, type StepDraft } from "./PointStepForms";

/**
 * Échéances programmées dans le point (D1). L'étape d'un compte les compte
 * dans sa saisie pré-remplie (pointModel `withDues`) et les confirme avec le
 * relevé. « Pas cette fois » (ou une correction de cours, parts, frais)
 * change ce pré-rempli : la saisie suit, sauf ce qui a été tapé.
 */

/**
 * La saisie de l'étape quand son pré-rempli change (`old` → `fresh`) : ce que
 * l'utilisateur a tapé (un solde, des parts relevés sur le relevé) reste ; le
 * reste suit ; « dont versé » est recalculé (le garder compterait l'échéance
 * deux fois). Sans saisie : rien, l'étape part du nouveau pré-rempli.
 */
export function rebaseDraft(old: PointStep, fresh: PointStep, draft: StepDraft | undefined): StepDraft | undefined {
  if (!draft) return undefined;
  const was = initialDraft(old);
  const now = initialDraft(fresh);
  if (draft.kind === "cash" && was.kind === "cash" && now.kind === "cash") {
    return { ...now, balance: draft.balance !== was.balance ? draft.balance : now.balance };
  }
  if (draft.kind === "portfolio" && was.kind === "portfolio" && now.kind === "portfolio" && old.kind === "portfolio" && fresh.kind === "portfolio") {
    const typed = new Map(old.positions.map((p, i) => [p.id, draft.shares[i] !== was.shares[i] ? draft.shares[i] : null]));
    return {
      ...now,
      open: draft.open,
      cash: draft.cash !== was.cash ? draft.cash : now.cash,
      shares: fresh.positions.map((p, i) => typed.get(p.id) ?? now.shares[i]),
    };
  }
  return draft;
}
