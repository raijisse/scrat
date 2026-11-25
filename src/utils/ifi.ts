import type { PropertyUsage } from "../types";

/**
 * Impôt sur la fortune immobilière (IFI) 2026, estimé sur les biens détenus en
 * direct (art. 964 à 983 du CGI). Dû quand le patrimoine immobilier net
 * taxable dépasse 1 300 000 € au 1er janvier ; la résidence principale est
 * abattue de 30 % ; les emprunts immobiliers restant dus se déduisent.
 * Barème : 0 % jusqu'à 800 000 €, 0,5 % jusqu'à 1 300 000 €, 0,7 % jusqu'à
 * 2 570 000 €, 1 % jusqu'à 5 M€, 1,25 % jusqu'à 10 M€, 1,5 % au-delà ; décote
 * entre 1,3 et 1,4 M€ : 17 500 € − 1,25 % du patrimoine net taxable.
 * Sources (vérifiées le 2026-03-06, consultées le 2026-11-25) :
 * - https://www.service-public.gouv.fr/particuliers/vosdroits/F138
 * - https://www.service-public.gouv.fr/particuliers/vosdroits/F563
 * Non modélisés : SCPI et unités de compte immobilières, biens professionnels,
 * plafonnement, limite de déduction des dettes au-delà de 5 M€. Estimé sur la
 * valeur du jour, pas celle du 1er janvier.
 */

export const IFI_THRESHOLD = 1_300_000;
export const IFI_MAIN_HOME_ALLOWANCE = 0.3;
const BRACKETS: [number, number][] = [
  [800_000, 0],
  [1_300_000, 0.005],
  [2_570_000, 0.007],
  [5_000_000, 0.01],
  [10_000_000, 0.0125],
  [Infinity, 0.015],
];

export interface IfiHolding {
  /** Valeur du bien entier, restant dû du bien entier, quote-part (0–1). */
  value: number;
  crd: number;
  share: number;
  usage?: PropertyUsage | null;
}

/** Patrimoine immobilier net taxable : quote-parts, −30 % sur la résidence principale, dettes déduites. */
export function ifiBase(holdings: IfiHolding[]): number {
  return holdings.reduce(
    (t, h) => t + h.share * (h.value * (h.usage === "principale" ? 1 - IFI_MAIN_HOME_ALLOWANCE : 1) - h.crd),
    0,
  );
}

/** IFI dû sur un patrimoine net taxable ; 0 sous le seuil. */
export function ifiTax(base: number): number {
  if (base <= IFI_THRESHOLD) return 0;
  let tax = 0;
  let floor = 0;
  for (const [top, rate] of BRACKETS) {
    if (base > floor) tax += (Math.min(base, top) - floor) * rate;
    floor = top;
  }
  if (base < 1_400_000) tax -= 17_500 - 0.0125 * base;
  return Math.max(0, tax);
}

/** La ligne IFI à montrer, null sous le seuil. */
export function ifiOf(holdings: IfiHolding[]): { base: number; tax: number } | null {
  const base = ifiBase(holdings);
  return base > IFI_THRESHOLD ? { base, tax: ifiTax(base) } : null;
}
