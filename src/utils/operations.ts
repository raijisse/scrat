import { invoke } from "../invoke-adapter";
import { ApiError } from "../api-error";
import type { AssetClass, ConfirmItem, Entry, Op, OperationRecord, Position, ValuationTarget } from "../types";
import type { ToastOptions } from "../components/ui/Toast";

/**
 * Les gestes sur un compte ou un bien, tels que le serveur les applique (plan
 * 2026-11-12 §4) : un formulaire construit ses opérations (`Op`) et les envoie
 * en UNE requête ; le serveur calcule les soldes et écrit tout ou rien. Un
 * échec ne laisse donc jamais d'écriture à moitié faite.
 */

export const round2 = (x: number) => Math.round(x * 100) / 100;
/** Parts : 6 décimales (fractions de crypto, d'ETF), sans bruit flottant. */
export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Pré-remplissage d'un champ : « 25,105 » plutôt que « 25.104999542236328 » (ux-m07). */
export function inputValue(x: number | null | undefined, decimals = 4): string {
  if (x == null || !Number.isFinite(x)) return "";
  return String(Math.round(x * 10 ** decimals) / 10 ** decimals).replace(".", ",");
}

// ─── Construction des opérations ─────────────────────────────────────────────

export type CashKind = "versement" | "retrait" | "interets" | "dividende" | "correction";

/** Versement, retrait, intérêts / dividende en espèces, ou correction (le
 *  montant EST alors le nouveau solde). */
export function cashOp(kind: CashKind, o: { accountId: string; date: string; amount: number; deductible?: boolean }): Op {
  const base = { account_id: o.accountId, date: o.date };
  const amount = round2(o.amount);
  switch (kind) {
    case "versement": return { kind: "deposit", ...base, amount, deductible: !!o.deductible };
    case "retrait": return { kind: "withdrawal", ...base, amount };
    case "interets": return { kind: "interest", ...base, amount };
    case "dividende": return { kind: "dividend", ...base, amount };
    case "correction": return { kind: "correction", ...base, balance: amount };
  }
}

/** Dividende réinvesti : parts en plus au cours, PRU recalculé par le serveur. */
export function reinvestOp(o: { accountId: string; date: string; positionId: string; amount: number; price: number }): Op {
  return { kind: "dividend", account_id: o.accountId, date: o.date, amount: round2(o.amount), reinvest: { position_id: o.positionId, price: o.price } };
}

/**
 * Achat d'une ligne détenue (`positionId`) ou nouvelle (`newLine`). `paid` :
 * payée avec les espèces du compte (`deposit` : versement préalable) ; sinon
 * ligne déjà détenue (reprise d'un portefeuille, rend10), espèces inchangées.
 */
export function buyOp(o: {
  accountId: string; date: string; positionId?: string;
  newLine?: { ticker: string; label: string; assetClass?: AssetClass };
  shares: number; price: number; deposit: number; paid: boolean;
}): Op {
  const line = o.positionId
    ? { position_id: o.positionId }
    : { new_line: { ticker: o.newLine!.ticker, label: o.newLine!.label, ...(o.newLine!.assetClass ? { asset_class: o.newLine!.assetClass } : {}) } };
  return {
    kind: "buy", account_id: o.accountId, date: o.date, ...line,
    shares: round6(o.shares), price: o.price, deposit: o.paid ? round2(o.deposit) : 0, paid: o.paid,
  };
}

/** Vente : tout vendre garde la ligne à 0 part (son historique fait la courbe passée). */
export function sellOp(o: { accountId: string; date: string; positionId: string; shares: number; price: number }): Op {
  return { kind: "sell", account_id: o.accountId, date: o.date, position_id: o.positionId, shares: round6(o.shares), price: o.price };
}

/** Une modification rejoue la demande d'origine : la ligne (nouvelle ou
 *  détenue), le règlement et les frais restent ceux de l'opération. */
export function replayEdited(req: Op, next: Op): Op {
  if (req.kind === "buy" && next.kind === "buy") {
    return { ...req, date: next.date, shares: next.shares, price: next.price, deposit: req.paid === false ? 0 : next.deposit };
  }
  if (req.kind === "dividend" && next.kind === "dividend" && req.reinvest) {
    return { ...req, date: next.date, amount: next.amount, reinvest: { ...req.reinvest, price: next.reinvest?.price ?? req.reinvest.price } };
  }
  if (req.kind === "sell" && next.kind === "sell" && req.fees) {
    return { ...next, fees: req.fees };
  }
  return next;
}

/** Relevé (« Mettre à jour », Faire le point) : solde constaté, part versée,
 *  lignes recomptées. */
export function releveOp(o: {
  accountId: string; date: string; balance: number; contribution: number; deductible: boolean;
  positions?: { positionId: string; shares: number; avgCost?: number; price?: number }[];
}): Op {
  const positions = (o.positions ?? []).map((l) => ({
    position_id: l.positionId, shares: round6(l.shares), ...(l.avgCost != null ? { avg_cost: l.avgCost } : {}),
    ...(l.price != null ? { price: round6(l.price) } : {}),
  }));
  return {
    kind: "releve", account_id: o.accountId, date: o.date, balance: round2(o.balance),
    contribution: round2(o.contribution), deductible: o.deductible, ...(positions.length ? { positions } : {}),
  };
}

/**
 * Correction d'une ligne (parts, PRU, classe d'actif) sans mouvement d'espèces.
 * « Automatique » vaut Actions côté serveur : revenir à Automatique depuis une
 * autre classe s'écrit donc Actions, dans la même requête.
 */
export function positionFixOp(p: Pick<Position, "id" | "asset_class">, o: { shares: number; avgCost: number; assetClass: AssetClass | "" }): Op {
  const wanted: AssetClass | null = o.assetClass || (p.asset_class ? "stocks" : null);
  const cls = wanted && wanted !== p.asset_class ? { asset_class: wanted } : {};
  return { kind: "position_fix", position_id: p.id, shares: round6(o.shares), avg_cost: o.avgCost, ...cls };
}

/** Relevé d'un bien, écrit dans chaque profil cité (bien commun : une copie par profil). */
export function valuationOp(o: { date: string; value: number; crd?: number; targets: ValuationTarget[] }): Op {
  return {
    kind: "property_valuation", date: o.date, estimated_value: o.value,
    ...(o.crd != null ? { crd: o.crd } : {}), targets: o.targets,
  };
}

export interface Funding {
  cost: number;
  /** Espèces manquantes pour payer l'achat. */
  shortfall: number;
}

export function fundingOf(shares: number, price: number, cash: number): Funding {
  const cost = Number.isFinite(shares) && Number.isFinite(price) ? round2(shares * price) : 0;
  return { cost, shortfall: Math.max(0, round2(cost - cash)) };
}

// ─── Envoi ───────────────────────────────────────────────────────────────────

/** Id du foyer (« sam:livret-a ») ramené à celui du profil titulaire. Un id
 *  déjà local passe tel quel. */
export function localId(id: string, owner?: string): string {
  return owner && id.startsWith(`${owner}:`) ? id.slice(owner.length + 1) : id;
}

/** L'opération avec les ids du titulaire : le serveur ne connaît pas les ids
 *  préfixés de la vue foyer. Le bien d'un relevé appartient à sa cible. */
export function localizeOp(op: Op, owner?: string): Op {
  const l = (id: string) => localId(id, owner);
  switch (op.kind) {
    case "property_valuation":
      return { ...op, targets: op.targets.map((t) => ({ ...t, property_id: localId(t.property_id, t.profile_id) })) };
    case "position_fix":
      return { ...op, position_id: l(op.position_id) };
    case "buy":
      return { ...op, account_id: l(op.account_id), ...(op.position_id ? { position_id: l(op.position_id) } : {}) };
    case "sell":
      return { ...op, account_id: l(op.account_id), position_id: l(op.position_id) };
    case "dividend":
      return { ...op, account_id: l(op.account_id), ...(op.reinvest ? { reinvest: { ...op.reinvest, position_id: l(op.reinvest.position_id) } } : {}) };
    case "releve":
      return { ...op, account_id: l(op.account_id), ...(op.positions ? { positions: op.positions.map((x) => ({ ...x, position_id: l(x.position_id) })) } : {}) };
    default:
      return { ...op, account_id: l(op.account_id) };
  }
}

/** À qui écrire : le titulaire en vue foyer, le profil courant sinon (absent). */
export interface WriteTarget {
  profileId?: string;
}

/** Un geste = une requête : `replaces` (étape refaite) est défait dans la même écriture ;
 *  `confirms` (échéances du titulaire) sont confirmées avant `ops` (Faire le point). */
export function applyOps(
  ops: Op[],
  o: WriteTarget & { replaces?: string[]; expectedCash?: number | null; confirms?: ConfirmItem[] } = {},
): Promise<OperationRecord[]> {
  return invoke<OperationRecord[]>("apply_operation", {
    ...(o.profileId ? { profileId: o.profileId } : {}),
    ops: ops.map((op) => localizeOp(op, o.profileId)),
    ...(o.replaces?.length ? { replaces: o.replaces.map((id) => localId(id, o.profileId)) } : {}),
    ...(o.expectedCash != null ? { expectedCash: o.expectedCash } : {}),
    ...(o.confirms?.length
      ? { confirms: o.confirms.map(({ profile_id: _p, ...c }) => ({ ...c, plan_id: localId(c.plan_id, o.profileId) })) }
      : {}),
  });
}

/** Modifie une opération (défaite puis rejouée sous le même id, en une écriture). */
export function updateOp(id: string, op: Op, o: WriteTarget & { expectedCash?: number | null } = {}): Promise<OperationRecord> {
  return invoke<OperationRecord>("update_operation", {
    ...(o.profileId ? { profileId: o.profileId } : {}),
    operationId: localId(id, o.profileId),
    op: localizeOp(op, o.profileId),
    ...(o.expectedCash != null ? { expectedCash: o.expectedCash } : {}),
  });
}

export function deleteOp(id: string, o: WriteTarget = {}): Promise<boolean> {
  return invoke<boolean>("delete_operation", {
    ...(o.profileId ? { profileId: o.profileId } : {}),
    operationId: localId(id, o.profileId),
  });
}

/**
 * Ce qu'on dit d'un refus. 409 : les données ont bougé (espèces vues
 * périmées) ou le résultat serait négatif ; 400/404 : saisie refusée. Le
 * serveur répond alors une phrase française courte, datée ; le reste (réseau,
 * 500) reçoit un message générique.
 */
export function operationError(e: unknown, fallback = "L'opération n'a pas été enregistrée. Réessaie."): string {
  if (e instanceof Error && e.name === "OfflineError") return "Hors ligne : rien n'a été enregistré.";
  if (e instanceof ApiError && [400, 404, 409].includes(e.status)) {
    if (e.status === 409 && /entre-temps/.test(e.message)) return "Le solde a changé entre-temps, recharge la page.";
    return e.message;
  }
  return fallback;
}

/**
 * La confirmation d'une écriture (toast) : `message`, et « Annuler » qui la
 * défait (`undo`, une requête) puis relit les données. Ce qu'un bouton
 * enregistre se voit ainsi après le clic, et se rattrape d'un geste. Une fois
 * annulé, le toast dit ce qui a été défait : `undone`, ou la phrase que rend `undo`.
 */
export function writtenToast(message: string, undo: () => Promise<unknown>, reload?: () => unknown, undone?: string): ToastOptions {
  return {
    message,
    undo: async () => {
      const said = await undo();
      await settle(async () => {
        await reload?.();
      });
      return typeof said === "string" ? said : undone;
    },
    undoFailed: (e) => operationError(e, "Annulation impossible. Réessaie."),
  };
}

/** Défait ce qu'un geste a créé : une opération, donc une requête. */
export async function deleteCreated(created: Pick<OperationRecord, "id">[], o: WriteTarget = {}): Promise<void> {
  for (const r of [...created].reverse()) await deleteOp(r.id, o);
}

/** Attend la relecture qui suit une écriture avant de fermer une feuille : une
 *  opération ouverte aussitôt après partirait sinon des espèces d'avant
 *  l'écriture. Une relecture en échec ne bloque pas la feuille. */
export async function settle(onDone: () => void | Promise<void>): Promise<void> {
  try {
    await onDone();
  } catch {
    // Données affichées inchangées ; l'écriture, elle, est faite.
  }
}

// ─── Bornes des dates (mêmes règles que le serveur) ──────────────────────────

/** Début de l'historique des parts d'un compte : avant, la quantité de chaque
 *  ligne n'est pas connue (history::coverage_start). null : une ligne sans
 *  historique, un achat ou une vente ne peut être daté que du jour. */
export function coverageStart(positions: Pick<Position, "shares_history">[]): string | null {
  if (positions.some((p) => !p.shares_history?.length)) return null;
  let min: string | null = null;
  for (const p of positions) for (const h of p.shares_history) if (min === null || h.date < min) min = h.date;
  return min;
}

/**
 * Date du dernier solde constaté du compte : relevé, correction, ou saisie
 * d'avant le journal. Un mouvement d'espèces ne peut pas la précéder (le
 * relevé le contient déjà, ou non : on ne peut pas savoir). `except` : une
 * opération en cours de modification ne se borne pas elle-même.
 */
export function lastAnchorDate(
  accountId: string,
  entries: Entry[],
  operations: Pick<OperationRecord, "id" | "kind">[],
  except?: string,
): string | null {
  const days = statementDays(accountId, entries, operations, except);
  return days.length ? days[days.length - 1] : null;
}

/** Jours des soldes constatés du compte, croissants (operations.rs `statement_days`). */
export function statementDays(
  accountId: string,
  entries: Entry[],
  operations: Pick<OperationRecord, "id" | "kind">[],
  except?: string,
): string[] {
  const kinds = new Map(operations.map((o) => [o.id, o.kind]));
  const days = new Set<string>();
  for (const e of entries) {
    if (e.account_id !== accountId || (except && e.operation_id === except)) continue;
    const kind = e.operation_id ? kinds.get(e.operation_id) : undefined;
    if (!e.operation_id || kind == null || kind === "correction" || kind === "releve") days.add(e.date);
  }
  return [...days].sort();
}
