import type { Account, DividendReceived, EnvelopeType, Entry, Position } from "../types";
import type { RichText } from "./richText";
import { fmtNumber } from "./format";
import { isRegulated } from "./accountRows";

/** Saisies d'un compte, de la plus récente à la plus ancienne. À date égale,
 *  l'ordre d'insertion décide (la dernière insérée d'abord) : c'est la règle
 *  du serveur (latest_balance, courbe) et de lastCash. `modified_at` ne
 *  convient pas : éditer une saisie ancienne la ferait passer devant. */
export function accountEntriesNewestFirst(entries: Entry[], accountId: string): Entry[] {
  return entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.account_id === accountId)
    .sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i)
    .map(({ e }) => e);
}

// ─── Journal typé ────────────────────────────────────────────────────────────

export type OperationKind =
  | "versement"
  | "retrait"
  | "achat"
  | "vente"
  | "reglement"
  | "produit"
  | "dividende"
  | "interets"
  | "correction"
  | "initial"
  | "releve";

export const OPERATION_LABEL: Record<OperationKind, string> = {
  versement: "Versement",
  retrait: "Retrait",
  achat: "Achat",
  vente: "Vente",
  reglement: "Règlement d'achat",
  produit: "Produit de vente",
  dividende: "Dividende",
  interets: "Intérêts",
  correction: "Correction de solde",
  initial: "Premier relevé",
  releve: "Relevé inchangé",
};

export interface Operation {
  key: string;
  date: string;
  kind: OperationKind;
  detail: RichText;
  /** Mouvement en € (signé), absent pour un mouvement de titres. */
  amount?: number;
  /** Mouvement de parts (signé) d'un achat ou d'une vente. */
  shares?: number;
  /** Saisie d'espèces sous-jacente : seule une saisie se supprime. */
  entryId?: string;
}

// Rang dans une même journée : le versement avant l'achat qu'il finance.
const DAY_ORDER: Record<OperationKind, number> = {
  versement: 0, retrait: 1, achat: 2, reglement: 3, vente: 4, produit: 5,
  dividende: 6, interets: 7, correction: 8, initial: 9, releve: 10,
};

function placeOf(t: EnvelopeType): string {
  if (t === "assurance_vie") return "le contrat";
  if (t === "pea" || t === "pea_pme" || t === "per" || t === "pee") return "le plan";
  if (t === "livret_a" || t === "ldds" || t === "lep" || t === "pel") return "le livret";
  return "le compte";
}

const fromPlace = (place: string) => (place.startsWith("le ") ? `du ${place.slice(3)}` : `de ${place}`);

function daysApart(a: string, b: string): number {
  const t = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.abs(t(a) - t(b)) / 86_400_000;
}

/** Les mouvements de parts datés d'une ligne (achats, ventes), dans l'ordre. */
function shareMoves(p: Position): { date: string; delta: number }[] {
  const hist = [...p.shares_history].sort((a, b) => a.date.localeCompare(b.date));
  const out: { date: string; delta: number }[] = [];
  let prev = 0;
  for (const h of hist) {
    const delta = h.shares - prev;
    prev = h.shares;
    if (Math.abs(delta) > 1e-9) out.push({ date: h.date, delta });
  }
  return out;
}

/**
 * Le journal d'un compte, typé (ux-d11) : chaque saisie dit ce qu'elle est.
 * - un versement / retrait se lit dans `contribution` ;
 * - une saisie sans versement est un mouvement d'espèces : règlement d'un
 *   achat (titres achetés le même jour), produit d'une vente, dividende
 *   (montant estimé du même titre à ±31 jours), intérêts d'un livret, ou une
 *   correction de solde ; sans écart, c'est un relevé inchangé (masqué par
 *   défaut : les « +0 € » noyaient le journal) ;
 * - les achats et ventes de titres viennent de l'historique des parts.
 * Le solde de départ est le solde initial du compte. Du plus récent au plus ancien.
 */
export function buildOperations(
  account: Pick<Account, "id" | "envelope_type" | "initial_balance">,
  entries: Entry[],
  positions: Position[],
  dividends: DividendReceived[] = [],
): Operation[] {
  const place = placeOf(account.envelope_type);
  const own = entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.account_id === account.id)
    .sort((a, b) => a.e.date.localeCompare(b.e.date) || a.i - b.i)
    .map(({ e }) => e);
  const lines = positions.filter((p) => p.account_id === account.id);
  const movesByDate = new Map<string, { buys: string[]; sells: string[] }>();
  const ops: Operation[] = [];

  for (const p of lines) {
    shareMoves(p).forEach((m, k) => {
      const day = movesByDate.get(m.date) ?? { buys: [], sells: [] };
      (m.delta > 0 ? day.buys : day.sells).push(p.ticker);
      movesByDate.set(m.date, day);
      ops.push({
        key: `pos:${p.id}:${k}`,
        date: m.date,
        kind: m.delta > 0 ? "achat" : "vente",
        detail: [p.label && p.label !== p.ticker ? `${p.ticker} · ${p.label}` : p.ticker],
        shares: m.delta,
      });
    });
  }

  const divs = dividends.filter((d) => d.account_id === account.id);
  let prev = account.initial_balance;
  own.forEach((e, idx) => {
    const delta = e.balance - prev;
    prev = e.balance;
    const base = { key: `entry:${e.id}`, date: e.date, entryId: e.id };
    if (e.contribution > 0) {
      ops.push({ ...base, kind: "versement", amount: e.contribution, detail: [e.deductible ? `Versement déductible vers ${place}` : `Virement vers ${place}`] });
      return;
    }
    if (e.contribution < 0) {
      ops.push({ ...base, kind: "retrait", amount: e.contribution, detail: [`Retrait ${fromPlace(place)}`] });
      return;
    }
    if (Math.abs(delta) < 0.005) {
      ops.push({ ...base, kind: idx === 0 && account.initial_balance === 0 ? "initial" : "releve", amount: 0, detail: ["Solde : ", { money: e.balance, decimals: 2 }] });
      return;
    }
    if (idx === 0 && account.initial_balance === 0) {
      ops.push({ ...base, kind: "initial", amount: delta, detail: ["Solde de départ du suivi"] });
      return;
    }
    const day = movesByDate.get(e.date);
    if (day && delta < 0 && day.buys.length > 0) {
      ops.push({ ...base, kind: "reglement", amount: delta, detail: [`Achat de ${day.buys.join(", ")}`] });
      return;
    }
    if (day && delta > 0 && day.sells.length > 0) {
      ops.push({ ...base, kind: "produit", amount: delta, detail: [`Vente de ${day.sells.join(", ")}`] });
      return;
    }
    const div = delta > 0 ? divs.find((d) => daysApart(d.date, e.date) <= 31 && Math.abs(d.amount - delta) <= Math.max(0.5, d.amount * 0.02)) : undefined;
    if (div) {
      ops.push({ ...base, kind: "dividende", amount: delta, detail: [`${div.ticker} · versé en espèces`] });
      return;
    }
    if (delta > 0 && isRegulated(account.envelope_type)) {
      ops.push({ ...base, kind: "interets", amount: delta, detail: ["Intérêts crédités"] });
      return;
    }
    ops.push({ ...base, kind: "correction", amount: delta, detail: ["Nouveau solde : ", { money: e.balance, decimals: 2 }] });
  });

  return ops.sort((a, b) => b.date.localeCompare(a.date) || DAY_ORDER[a.kind] - DAY_ORDER[b.kind]);
}

/** « +1 part », « −6 parts », « +0,0024 part ». */
export function sharesLabel(n: number): string {
  const abs = Math.abs(n);
  const sign = n > 0 ? "+" : "−";
  return `${sign}${fmtNumber(abs, { maxDecimals: 6 })} part${abs >= 2 ? "s" : ""}`;
}
