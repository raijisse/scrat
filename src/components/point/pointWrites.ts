import { invoke } from "../../invoke-adapter";
import type { Entry } from "../../types";
import { nextAvgCost, type CashStep, type PointStep, type PortfolioStep, type PropertyStep } from "./pointModel";

/**
 * Écritures du point. Les commandes visent le profil COURANT du serveur
 * (aucune ne prend de profil en argument) : en foyer, pour écrire chez
 * l'autre membre, on bascule le profil courant le temps de l'écriture, puis
 * on revient. Les écritures sont sérialisées (une bascule à la fois) et la
 * bascule est toujours défaite, même en cas d'échec.
 */
let chain: Promise<unknown> = Promise.resolve();

export function writeAs<T>(profileId: string, current: string, fn: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (!profileId || profileId === current) return fn();
    await invoke("set_current_profile", { profileId });
    try {
      return await fn();
    } finally {
      await invoke("set_current_profile", { profileId: current }).catch(() => undefined);
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

/** Arguments qui portent un id de compte, de ligne, de saisie ou de bien. */
const ID_ARGS = ["accountId", "positionId", "entryId", "propertyId"];

/**
 * Un `invoke` qui écrit chez `owner` (le titulaire d'un compte vu en foyer),
 * comme le point : chaque commande passe par writeAs, et les ids préfixés du
 * foyer (« sam:livret-a ») redeviennent locaux (« livret-a »). Un id déjà
 * local passe tel quel.
 */
export function invokeAs(owner: string, current: string) {
  const prefix = `${owner}:`;
  const local = (v: unknown) => (typeof v === "string" && v.startsWith(prefix) ? v.slice(prefix.length) : v);
  return <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const a = args && Object.fromEntries(Object.entries(args).map(([k, v]) => [k, ID_ARGS.includes(k) ? local(v) : v]));
    return writeAs(owner, current, () => invoke<T>(cmd, a));
  };
}

/** Saisie d'une étape, déjà lue (nombres). */
export type StepValues =
  | { kind: "cash"; balance: number; contribution: number }
  | { kind: "portfolio"; cash: number; contribution: number; shares: number[] }
  | { kind: "property"; value: number; crd: number };

/** Ce qu'une étape a écrit : de quoi la refaire sans doublon (retour arrière). */
export interface SavedStep {
  entryId: string | null;
  /** Parts écrites par position (index de step.positions). */
  shares?: number[];
}

interface Ctx {
  /** Profil courant (destinataire par défaut des écritures). */
  current: string;
  today: string;
  /** Écriture précédente de la même étape (on est revenu en arrière). */
  previous?: SavedStep;
}

/** À appeler DANS un writeAs (jamais imbriqué : la file attendrait sa propre fin). */
async function writeEntry(step: CashStep | PortfolioStep, ctx: Ctx, balance: number, contribution: number): Promise<string | null> {
  // Revalider une étape remplace sa saisie : deux entrées le même jour
  // compteraient deux fois le versement.
  if (ctx.previous?.entryId) await invoke("delete_entry", { entryId: ctx.previous.entryId });
  const entry = await invoke<Entry | null>("add_entry", {
    accountId: step.localId,
    date: ctx.today,
    contribution,
    balance,
    // Versement sur un PER : déductible par défaut, comme dans « Opération » et
    // « Mettre à jour » ; sinon l'économie d'impôt PER l'ignorerait.
    deductible: step.envelope === "per" && contribution > 0,
  });
  return entry?.id ?? null;
}

export async function saveStep(step: PointStep, values: StepValues, ctx: Ctx): Promise<SavedStep> {
  if (step.kind === "property" && values.kind === "property") return saveProperty(step, values, ctx);
  if (step.kind === "cash" && values.kind === "cash") {
    return writeAs(step.profileId, ctx.current, async () => ({
      entryId: await writeEntry(step, ctx, values.balance, values.contribution),
    }));
  }
  if (step.kind === "portfolio" && values.kind === "portfolio") {
    const shares = step.positions.map((p, i) => values.shares[i] ?? p.shares);
    const written = ctx.previous?.shares ?? step.positions.map((p) => p.shares);
    return writeAs(step.profileId, ctx.current, async () => {
      const entryId = await writeEntry(step, ctx, values.cash, values.contribution);
      for (let i = 0; i < step.positions.length; i++) {
        if (Math.abs(shares[i] - written[i]) < 1e-9) continue;
        const p = step.positions[i];
        await invoke("update_position", { positionId: p.localId, shares: shares[i], avgCost: nextAvgCost(p, shares[i]) });
      }
      return { entryId, shares };
    });
  }
  throw new Error(`saisie incohérente pour ${step.key}`);
}

/** Un bien commun est écrit chez chacun de ses propriétaires. */
async function saveProperty(step: PropertyStep, values: { value: number; crd: number }, ctx: Ctx): Promise<SavedStep> {
  for (const ref of step.refs) {
    await writeAs(ref.profileId, ctx.current, () =>
      invoke("add_property_update", {
        propertyId: ref.localId,
        date: ctx.today,
        estimatedValue: values.value,
        crd: values.crd,
      }),
    );
  }
  return { entryId: null };
}
