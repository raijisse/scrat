import type { Position } from "../../types";

/**
 * Les écritures d'une opération, calculées sans rien envoyer (reprise de la
 * logique de CashEditor, PositionForm et PositionEditor) : chaque opération
 * devient une suite d'appels aux commandes EXISTANTES, que la feuille
 * « Opération » exécute dans l'ordre. Le modèle reste celui du portefeuille :
 * une saisie porte le solde d'espèces après l'opération ; un achat dépense des
 * espèces (versement préalable si elles manquent), une vente en rapporte.
 */

export type Step =
  | { cmd: "add_entry"; args: { accountId: string; date: string; contribution: number; balance: number; deductible: boolean } }
  | { cmd: "update_position"; args: { positionId: string; shares: number; avgCost: number } }
  | { cmd: "delete_position"; args: { positionId: string } }
  | { cmd: "add_position"; args: { accountId: string; ticker: string; label: string; shares: number; avgCost: number } };

/** Exécute une écriture : `invoke` (profil courant), ou invokeAs(titulaire)
 *  depuis une fiche vue en foyer. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WriteFn = <T>(cmd: string, args?: Record<string, any>) => Promise<T>;

export const round2 = (x: number) => Math.round(x * 100) / 100;
/** Parts : 6 décimales (fractions de crypto, d'ETF), sans bruit flottant. */
export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Pré-remplissage d'un champ : « 25,105 » plutôt que « 25.104999542236328 » (ux-m07). */
export function inputValue(x: number | null | undefined, decimals = 4): string {
  if (x == null || !Number.isFinite(x)) return "";
  return String(Math.round(x * 10 ** decimals) / 10 ** decimals).replace(".", ",");
}

export type CashKind = "versement" | "retrait" | "interets" | "dividende" | "correction";

/** Versement, retrait, intérêts / dividende en espèces, ou correction (nouveau solde). */
export function planCash(
  kind: CashKind,
  o: { accountId: string; date: string; amount: number; cash: number; deductible?: boolean },
): Step[] {
  const entry = (contribution: number, balance: number, deductible = false): Step => ({
    cmd: "add_entry",
    args: { accountId: o.accountId, date: o.date, contribution, balance: round2(balance), deductible },
  });
  switch (kind) {
    case "versement": return [entry(o.amount, o.cash + o.amount, !!o.deductible)];
    case "retrait": return [entry(-o.amount, o.cash - o.amount)];
    case "interets":
    case "dividende": return [entry(0, o.cash + o.amount)];
    case "correction": return [entry(0, o.amount)];
  }
}

/** Dividende réinvesti : parts en plus au cours, PRU recalculé. */
export function planReinvest(p: Pick<Position, "id" | "shares" | "avg_cost">, amount: number, price: number): Step[] {
  const shares = p.shares + amount / price;
  return [{ cmd: "update_position", args: { positionId: p.id, shares: round6(shares), avgCost: round2((p.shares * p.avg_cost + amount) / shares) } }];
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

function payWithCash(accountId: string, date: string, cash: number, cost: number, deposit: number): Step[] {
  const steps: Step[] = [];
  let c = cash;
  if (deposit > 0) {
    c = round2(c + deposit);
    // Versement préalable : il compte dans le versé.
    steps.push({ cmd: "add_entry", args: { accountId, date, contribution: deposit, balance: c, deductible: false } });
  }
  steps.push({ cmd: "add_entry", args: { accountId, date, contribution: 0, balance: round2(c - cost), deductible: false } });
  return steps;
}

/** Achat d'une ligne détenue : parts et PRU mis à jour, espèces dépensées. */
export function planBuy(
  p: Pick<Position, "id" | "shares" | "avg_cost">,
  o: { accountId: string; date: string; shares: number; price: number; cash: number; deposit: number },
): Step[] {
  const total = p.shares + o.shares;
  const { cost } = fundingOf(o.shares, o.price, o.cash);
  return [
    { cmd: "update_position", args: { positionId: p.id, shares: round6(total), avgCost: round2((p.shares * p.avg_cost + o.shares * o.price) / total) } },
    ...payWithCash(o.accountId, o.date, o.cash, cost, o.deposit),
  ];
}

/**
 * Nouvelle ligne. `paid` : achetée maintenant avec les espèces du compte ;
 * sinon ligne déjà détenue (reprise d'un portefeuille existant, rend10) : on
 * ne touche pas aux espèces, que l'utilisateur corrige ensuite au montant réel.
 */
export function planNewLine(o: {
  accountId: string; date: string; ticker: string; label: string; shares: number; price: number;
  cash: number; deposit: number; paid: boolean;
}): Step[] {
  const add: Step = { cmd: "add_position", args: { accountId: o.accountId, ticker: o.ticker, label: o.label, shares: round6(o.shares), avgCost: round2(o.price) } };
  if (!o.paid) return [add];
  return [add, ...payWithCash(o.accountId, o.date, o.cash, fundingOf(o.shares, o.price, o.cash).cost, o.deposit)];
}

/** Vente : parts retirées, produit en espèces. Tout vendre laisse la ligne à
 *  0 part, sans la supprimer : son historique de parts porte la valeur passée
 *  du compte (la supprimer réécrivait toute la courbe d'avant la vente). */
export function planSell(
  p: Pick<Position, "id" | "shares" | "avg_cost">,
  o: { accountId: string; date: string; shares: number; price: number; cash: number },
): Step[] {
  const remaining = Math.max(0, round6(p.shares - o.shares));
  return [
    { cmd: "update_position", args: { positionId: p.id, shares: remaining, avgCost: p.avg_cost } },
    { cmd: "add_entry", args: { accountId: o.accountId, date: o.date, contribution: 0, balance: round2(o.cash + o.shares * o.price), deductible: false } },
  ];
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

/** Ce qu'il faut dire si une étape échoue après une autre (pas de transaction). */
export function failureMessage(done: Step[], failed: Step): string {
  if (done.length === 0) return "L'opération n'a pas été enregistrée.";
  const positionDone = done.some((s) => s.cmd !== "add_entry");
  if (positionDone && failed.cmd === "add_entry") {
    return "La ligne est à jour, mais le mouvement d'espèces n'a pas été enregistré : corrige les liquidités (onglet Correction).";
  }
  return "L'opération n'a été enregistrée qu'en partie : vérifie le journal du compte.";
}
