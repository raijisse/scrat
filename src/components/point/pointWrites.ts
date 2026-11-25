import type { ConfirmItem, Op, ValuationTarget } from "../../types";
import { applyOps, deleteOp, releveOp, valuationOp } from "../../utils/operations";
import { nextAvgCost, sameShares, type PointStep } from "./pointModel";

/**
 * Écritures du point : une étape = une requête au profil qui détient le
 * compte ou le bien (le relevé, et ce qu'il contient : échéances confirmées,
 * intérêts, dividendes, dans la même écriture). En foyer, l'autre membre est
 * visé par son id, sans changer de profil courant ; un bien commun est relevé
 * dans chaque profil propriétaire par la même opération.
 */

/** Ce qu'une étape écrit avec son relevé, avant lui. */
export interface StepExtras {
  /** Échéances programmées confirmées (D1) : ce qui est affiché, corrections comprises. */
  confirms?: ConfirmItem[];
  /** Intérêts, dividendes : des opérations du compte, datées avant le relevé. */
  ops?: Op[];
}

/** Saisie d'une étape, déjà lue (nombres). */
export type StepValues =
  | ({ kind: "cash"; balance: number; contribution: number } & StepExtras)
  | ({ kind: "portfolio"; cash: number; contribution: number; shares: number[]; prices?: (number | undefined)[] } & StepExtras)
  /** `crd` null : le bien a un prêt, son échéancier fait foi (rien n'est envoyé). */
  | { kind: "property"; value: number; crd: number | null }
  /** « Sans mouvement » : le solde relevé de chaque compte (le dernier, si rien n'a bougé). */
  | { kind: "quiet"; lines: { key: string; balance: number; contribution: number }[] };

/** Ce qu'une requête de l'étape a créé, chez quel profil. */
export interface SavedPart {
  profileId: string;
  operationIds: string[];
}

/** Ce qu'une étape a écrit : refaite (retour arrière), elle le remplace ;
 *  annulée (toast), on le défait ; le récap liste `values`. */
export interface SavedStep {
  parts: SavedPart[];
  values: StepValues;
}

interface Ctx {
  /** Profil courant : destinataire d'un bien commun dont il est propriétaire. */
  current: string;
  today: string;
  /** Ce que l'étape a déjà écrit : défait dans la même écriture. */
  replaces?: SavedPart[];
  /** Vue profil : les copies du bien chez les co-déclarants (coOwners.ts),
   *  relevées par la même opération. En vue foyer, `refs` les a déjà. */
  coOwners?: ValuationTarget[];
}

/** Une requête : les opérations d'un profil, et les échéances qu'elles contiennent. */
interface Write {
  profileId: string;
  ops: Op[];
  confirms?: ConfirmItem[];
}

const extras = (v: StepExtras) => ({ before: v.ops ?? [], confirms: v.confirms ?? [] });

function plan(step: PointStep, values: StepValues, ctx: Ctx): Write[] {
  if (step.kind === "property" && values.kind === "property") {
    const mine = step.refs.find((r) => r.profileId === ctx.current) ?? step.refs[0];
    const targets: ValuationTarget[] = step.refs.map((r) => ({ profile_id: r.profileId, property_id: r.localId }));
    for (const t of ctx.coOwners ?? []) if (!targets.some((x) => x.profile_id === t.profile_id)) targets.push(t);
    return [{
      profileId: mine.profileId,
      ops: [valuationOp({ date: ctx.today, value: values.value, ...(values.crd != null ? { crd: values.crd } : {}), targets })],
    }];
  }
  if (step.kind === "cash" && values.kind === "cash") {
    const { before, confirms } = extras(values);
    return [{
      profileId: step.profileId,
      confirms,
      ops: [...before, releveOp({
        accountId: step.localId, date: ctx.today, balance: values.balance, contribution: values.contribution,
        // Versement sur un PER : déductible par défaut, comme dans « Opération » et
        // « Mettre à jour » ; sinon l'économie d'impôt PER l'ignorerait.
        deductible: step.envelope === "per" && values.contribution > 0,
      })],
    }];
  }
  if (step.kind === "portfolio" && values.kind === "portfolio") {
    // Seules les lignes recomptées autrement ; PRU au cours du jour pour des parts en plus.
    const positions = step.positions.flatMap((p, i) => {
      const shares = values.shares[i] ?? p.shares;
      const price = values.prices?.[i];
      const moved = !sameShares(shares, p.shares);
      if (!moved && price == null) return [];
      return [{ positionId: p.localId, shares, ...(moved ? { avgCost: nextAvgCost(p, shares) } : {}), ...(price != null ? { price } : {}) }];
    });
    const { before, confirms } = extras(values);
    return [{
      profileId: step.profileId,
      confirms,
      ops: [...before, releveOp({
        accountId: step.localId, date: ctx.today, balance: values.cash, contribution: values.contribution,
        deductible: step.envelope === "per" && values.contribution > 0, positions,
      })],
    }];
  }
  if (step.kind === "quiet" && values.kind === "quiet") {
    // Un relevé par compte, une requête par profil (foyer : les comptes de chacun).
    const writes = new Map<string, Op[]>();
    for (const l of step.lines) {
      const v = values.lines.find((x) => x.key === l.key);
      if (!v) continue;
      const op = releveOp({
        accountId: l.localId, date: ctx.today, balance: v.balance, contribution: v.contribution,
        deductible: l.envelope === "per" && v.contribution > 0,
      });
      writes.set(l.profileId, [...(writes.get(l.profileId) ?? []), op]);
    }
    return [...writes].map(([profileId, ops]) => ({ profileId, ops }));
  }
  throw new Error(`saisie incohérente pour ${step.key}`);
}

/** Écrit l'étape : une requête par profil (une seule, sauf l'étape « Sans mouvement » d'un foyer). */
export async function saveStep(step: PointStep, values: StepValues, ctx: Ctx): Promise<SavedStep> {
  const parts: SavedPart[] = [];
  for (const w of plan(step, values, ctx)) {
    const replaces = ctx.replaces?.find((p) => p.profileId === w.profileId)?.operationIds;
    const created = await applyOps(w.ops, { profileId: w.profileId, replaces, confirms: w.confirms });
    parts.push({ profileId: w.profileId, operationIds: created.map((o) => o.id) });
  }
  return { parts, values };
}

/** Défait ce qu'une étape a écrit : une requête par profil, tout ou rien
 *  (une échéance confirmée avec le relevé redevient due). */
export async function undoStep(saved: SavedStep): Promise<void> {
  for (const p of saved.parts) {
    const [only, ...more] = p.operationIds;
    if (!only) continue;
    if (more.length) await applyOps([], { profileId: p.profileId, replaces: p.operationIds });
    else await deleteOp(only, { profileId: p.profileId });
  }
}
