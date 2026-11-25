import { fmtNumber } from "../../utils/format";
import { parseAmount } from "../../utils/parseAmount";
import type { PointPosition } from "./pointModel";

/**
 * Cours saisis au point (lot F) : une ligne sans cotation — une UC
 * d'assurance-vie ou de PER absente de Yahoo — se valorise par le cours relevé
 * à la main, comme une valeur. Le serveur le garde au jour du relevé
 * (`manual_quotes`) ; la ligne est ensuite valorisée à son dernier cours
 * saisi. Une ligne cotée n'en a jamais.
 */

/** La ligne demande un cours : pas de cotation, ou déjà valorisée à la main. */
export function needsTypedPrice(p: Pick<PointPosition, "price" | "manual">): boolean {
  return p.price == null || p.manual != null;
}

/** Pré-rempli : le dernier cours saisi ; vide pour une ligne jamais relevée
 *  (elle reste au PRU tant qu'on ne saisit rien) et pour une ligne cotée. */
export function initialPrices(positions: Pick<PointPosition, "price" | "manual">[]): string[] {
  return positions.map((p) => (needsTypedPrice(p) && p.price != null ? fmtNumber(p.price, { decimals: 2 }) : ""));
}

/** Les lignes au cours qu'on tape (la « Valeur » du point le suit) ; un cours
 *  vide ou illisible garde le dernier connu. */
export function withTypedPrices<P extends Pick<PointPosition, "price" | "manual">>(positions: P[], raw: string[] | undefined): P[] {
  return positions.map((p, i) => {
    const s = raw?.[i]?.trim() ?? "";
    if (!needsTypedPrice(p) || s === "") return p;
    const v = parseAmount(s);
    return Number.isFinite(v) && v > 0 ? { ...p, price: v } : p;
  });
}

/** Les cours lus (undefined : rien à écrire) ; null si l'un est illisible. */
export function readPrices(positions: Pick<PointPosition, "price" | "manual">[], raw: string[] | undefined): (number | undefined)[] | null {
  const out: (number | undefined)[] = [];
  for (let i = 0; i < positions.length; i++) {
    const s = raw?.[i]?.trim() ?? "";
    if (!needsTypedPrice(positions[i]) || s === "") {
      out.push(undefined);
      continue;
    }
    const v = parseAmount(s);
    if (!Number.isFinite(v) || v <= 0) return null;
    out.push(v);
  }
  return out;
}
