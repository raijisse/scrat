import type { Op, ValuationTarget } from "../../types";
import { applyOps, deleteCreated, releveOp, valuationOp } from "../../utils/operations";
import { nextAvgCost, type PointStep } from "./pointModel";

/**
 * Écritures du point : une étape = une opération (relevé de compte ou de
 * bien), envoyée en une requête au profil qui la détient. En foyer, l'autre
 * membre est visé par son id, sans changer de profil courant ; un bien commun
 * est relevé dans chaque profil propriétaire par la même opération.
 */

/** Saisie d'une étape, déjà lue (nombres). */
export type StepValues =
  | { kind: "cash"; balance: number; contribution: number }
  | { kind: "portfolio"; cash: number; contribution: number; shares: number[]; prices?: (number | undefined)[] }
  /** `crd` null : le bien a un prêt, son échéancier fait foi (rien n'est envoyé). */
  | { kind: "property"; value: number; crd: number | null };

/** Ce qu'une étape a écrit : refaite (retour arrière), elle le remplace ;
 *  annulée (toast), on la défait chez `profileId` ; le récap liste `values`. */
export interface SavedStep {
  operationIds: string[];
  profileId: string;
  values: StepValues;
}

interface Ctx {
  /** Profil courant : destinataire d'un bien commun dont il est propriétaire. */
  current: string;
  today: string;
  /** Opérations déjà écrites par cette étape : défaites dans la même écriture. */
  replaces?: string[];
  /** Vue profil : les copies du bien chez les co-déclarants (coOwners.ts),
   *  relevées par la même opération. En vue foyer, `refs` les a déjà. */
  coOwners?: ValuationTarget[];
}

function plan(step: PointStep, values: StepValues, ctx: Ctx): { profileId: string; op: Op } {
  if (step.kind === "property" && values.kind === "property") {
    const mine = step.refs.find((r) => r.profileId === ctx.current) ?? step.refs[0];
    const targets: ValuationTarget[] = step.refs.map((r) => ({ profile_id: r.profileId, property_id: r.localId }));
    for (const t of ctx.coOwners ?? []) if (!targets.some((x) => x.profile_id === t.profile_id)) targets.push(t);
    return {
      profileId: mine.profileId,
      op: valuationOp({ date: ctx.today, value: values.value, ...(values.crd != null ? { crd: values.crd } : {}), targets }),
    };
  }
  if (step.kind === "cash" && values.kind === "cash") {
    return {
      profileId: step.profileId,
      op: releveOp({
        accountId: step.localId, date: ctx.today, balance: values.balance, contribution: values.contribution,
        // Versement sur un PER : déductible par défaut, comme dans « Opération » et
        // « Mettre à jour » ; sinon l'économie d'impôt PER l'ignorerait.
        deductible: step.envelope === "per" && values.contribution > 0,
      }),
    };
  }
  if (step.kind === "portfolio" && values.kind === "portfolio") {
    // Seules les lignes recomptées autrement ; PRU au cours du jour pour des parts en plus.
    const positions = step.positions.flatMap((p, i) => {
      const shares = values.shares[i] ?? p.shares;
      const price = values.prices?.[i];
      const moved = Math.abs(shares - p.shares) >= 1e-9;
      if (!moved && price == null) return [];
      return [{ positionId: p.localId, shares, ...(moved ? { avgCost: nextAvgCost(p, shares) } : {}), ...(price != null ? { price } : {}) }];
    });
    return {
      profileId: step.profileId,
      op: releveOp({
        accountId: step.localId, date: ctx.today, balance: values.cash, contribution: values.contribution,
        deductible: step.envelope === "per" && values.contribution > 0, positions,
      }),
    };
  }
  throw new Error(`saisie incohérente pour ${step.key}`);
}

export async function saveStep(step: PointStep, values: StepValues, ctx: Ctx): Promise<SavedStep> {
  const { profileId, op } = plan(step, values, ctx);
  const created = await applyOps([op], { profileId, replaces: ctx.replaces });
  return { operationIds: created.map((o) => o.id), profileId, values };
}

/** Défait ce qu'une étape a écrit, en une requête (son opération). */
export function undoStep(saved: SavedStep): Promise<void> {
  return deleteCreated(saved.operationIds.map((id) => ({ id })), { profileId: saved.profileId });
}
