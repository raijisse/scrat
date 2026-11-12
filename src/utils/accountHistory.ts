import type { Account, DividendReceived, EnvelopeType, Entry, OperationRecord, Position } from "../types";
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
  | "ligne"
  | "point"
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
  ligne: "Correction de ligne",
  point: "Relevé",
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
  /** Saisie ancienne sous-jacente : se supprime par l'ancienne route. */
  entryId?: string;
  /** Opération enregistrée : se modifie ou se supprime en une requête. */
  operation?: OperationRecord;
  /** Ce que l'opération a fait aux espèces du compte. */
  cashDelta?: number;
}

// Rang dans une même journée : le versement avant l'achat qu'il finance.
const DAY_ORDER: Record<OperationKind, number> = {
  versement: 0, retrait: 1, achat: 2, reglement: 3, vente: 4, produit: 5,
  dividende: 6, interets: 7, ligne: 8, correction: 9, point: 10, initial: 11, releve: 12,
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
 * Une opération enregistrée (format 2) fait une seule ligne, avec ses saisies
 * et ses parts ; le reste (saisies d'avant le journal) est reconstitué comme
 * ci-dessus. Le solde de départ est le solde initial du compte. Du plus récent
 * au plus ancien.
 */
export function buildOperations(
  account: Pick<Account, "id" | "envelope_type" | "initial_balance">,
  entries: Entry[],
  positions: Position[],
  dividends: DividendReceived[] = [],
  operations: OperationRecord[] = [],
): Operation[] {
  const records = new Map(operations.filter((o) => o.account_id === account.id).map((o) => [o.id, o]));
  // Parts déjà portées par une opération, par (ligne, date) : le reste de
  // l'historique des parts est ancien.
  const opMoves = new Map<string, number>();
  for (const o of records.values()) {
    for (const e of o.effects) {
      if (e.type === "shares") opMoves.set(`${e.position_id}|${e.date}`, (opMoves.get(`${e.position_id}|${e.date}`) ?? 0) + e.delta);
    }
  }
  const opCash = new Map<string, number>();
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
    shareMoves(p).forEach((move, k) => {
      const m = { date: move.date, delta: move.delta - (opMoves.get(`${p.id}|${move.date}`) ?? 0) };
      if (Math.abs(m.delta) <= 1e-9) return;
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
    const record = e.operation_id ? records.get(e.operation_id) : undefined;
    if (record) {
      opCash.set(record.id, (opCash.get(record.id) ?? 0) + delta);
      return;
    }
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

  for (const o of records.values()) {
    const row = operationRow(o, opCash.get(o.id) ?? 0, lines, place);
    if (row) ops.push(row);
  }

  return ops.sort((a, b) => b.date.localeCompare(a.date) || DAY_ORDER[a.kind] - DAY_ORDER[b.kind]);
}

/** La ligne du journal d'une opération enregistrée. */
function operationRow(o: OperationRecord, cashDelta: number, lines: Position[], place: string): Operation | null {
  const base = { key: `op:${o.id}`, date: o.date, operation: o, cashDelta };
  const moves = o.effects.filter((e) => e.type === "shares");
  const shares = moves.reduce((t, e) => t + (e.type === "shares" ? e.delta : 0), 0);
  const lineId = o.effects.find((e) => e.type === "shares" || e.type === "position_created");
  const ticker = lines.find((p) => lineId && "position_id" in lineId && p.id === lineId.position_id)?.ticker;
  const count = (n: number) => fmtNumber(n, { maxDecimals: 6 });
  const r = o.request;
  switch (r.kind) {
    case "deposit":
      return { ...base, kind: "versement", amount: r.amount, detail: [r.deductible ? `Versement déductible vers ${place}` : `Virement vers ${place}`] };
    case "withdrawal":
      return { ...base, kind: "retrait", amount: -r.amount, detail: [`Retrait ${fromPlace(place)}`] };
    case "interest":
      return { ...base, kind: "interets", amount: r.amount, detail: ["Intérêts crédités"] };
    case "dividend":
      return r.reinvest
        ? { ...base, kind: "dividende", shares, detail: [`${ticker ?? "Ligne"} · réinvesti, `, { money: r.amount, decimals: 2 }] }
        : { ...base, kind: "dividende", amount: r.amount, detail: ["Versé en espèces"] };
    case "correction":
      return { ...base, kind: "correction", amount: cashDelta, detail: ["Nouveau solde : ", { money: r.balance, decimals: 2 }] };
    case "releve": {
      const recounted = new Set(moves.map((e) => (e.type === "shares" ? e.position_id : ""))).size;
      const same = Math.abs(cashDelta) < 0.005 && !r.contribution && recounted === 0;
      return {
        ...base,
        kind: same ? "releve" : "point",
        amount: cashDelta,
        detail: [
          "Solde : ", { money: r.balance, decimals: 2 },
          ...(r.contribution ? [r.contribution > 0 ? " · versé " : " · retiré ", { money: Math.abs(r.contribution), decimals: 2 }] : []),
          ...(recounted ? [` · ${recounted} ligne${recounted > 1 ? "s" : ""} recomptée${recounted > 1 ? "s" : ""}`] : []),
        ],
      };
    }
    case "buy": {
      const name = ticker ?? r.new_line?.ticker ?? "Ligne";
      return {
        ...base, kind: "achat", shares,
        detail: [
          `${name} · ${count(r.shares)} × `, { money: r.price, decimals: 2 },
          ...((r.deposit ?? 0) > 0 ? [" · dont versement ", { money: r.deposit!, decimals: 2 }] : []),
          ...(r.paid === false ? [" · déjà détenue"] : Math.abs(cashDelta) < 0.005 ? [" · liquidités inchangées"] : []),
        ],
      };
    }
    case "sell":
      return {
        ...base, kind: "vente", shares,
        detail: [`${ticker ?? "Ligne"} · ${count(r.shares)} × `, { money: r.price, decimals: 2 }, ...(Math.abs(cashDelta) < 0.005 ? [" · liquidités inchangées"] : [])],
      };
    case "position_fix":
      return {
        ...base, kind: "ligne", ...(Math.abs(shares) > 1e-9 ? { shares } : {}),
        detail: [`${ticker ?? "Ligne"} · PRU `, { money: r.avg_cost, decimals: 2 }],
      };
    case "property_valuation":
      return null;
  }
}

/** « +1 part », « −6 parts », « +0,0024 part ». */
export function sharesLabel(n: number): string {
  const abs = Math.abs(n);
  const sign = n > 0 ? "+" : "−";
  return `${sign}${fmtNumber(abs, { maxDecimals: 6 })} part${abs >= 2 ? "s" : ""}`;
}
