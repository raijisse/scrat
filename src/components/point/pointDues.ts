import type { DueOccurrence } from "../../types";
import { monthStartIso, type PointStep } from "./pointModel";
import { initialDraft, type StepDraft } from "./PointStepForms";

/**
 * Échéances programmées dans le point (S7). À l'étape d'un compte, celles à
 * confirmer s'affichent avant les champs, avec la même écriture que l'accueil
 * (DueCard : confirm_plan_occurrence). Une fois confirmée, l'étape repart des
 * données relues : le solde et les parts contiennent l'échéance, et rien ne
 * la compte une seconde fois dans « dont versé ».
 */

/** Les échéances à confirmer d'une étape de compte ; une échéance déjà dans un relevé se passe ailleurs. */
export function duesOfStep(step: PointStep, due: DueOccurrence[]): DueOccurrence[] {
  if (step.kind === "property") return [];
  return due.filter((d) => d.account_id === step.accountId && !d.covered_by);
}

/**
 * L'étape relue après une confirmation (ou son annulation). Un compte au
 * versé ambigu (AV, PER…) proposait le versement régulier du mois : une
 * écriture de ce mois-ci, c'est l'échéance confirmée qui l'a faite, elle ne
 * se propose pas en plus (« dont versé » reste modifiable).
 */
export function refreshedStep(fresh: PointStep, now: Date): PointStep {
  if (fresh.kind !== "cash" || !fresh.lastDate || fresh.lastDate < monthStartIso(now)) return fresh;
  return { ...fresh, regularMonthly: 0, habitualMonthly: 0 };
}

/**
 * La saisie de l'étape après relecture : ce que l'utilisateur a tapé (un
 * solde, des parts relevés sur le relevé) reste ; le reste suit les données
 * relues ; « dont versé » est recalculé (le garder compterait l'échéance deux
 * fois). Sans saisie : rien, l'étape part du pré-rempli relu.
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
