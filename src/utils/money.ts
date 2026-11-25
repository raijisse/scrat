import { useCallback } from "react";
import { formatCurrency } from "../utils";
import { usePrivacy } from "../PrivacyContext";

/** Masque de longueur fixe — aucun indice de grandeur. */
export const MASK = "•••• €";

export interface MoneyOptions {
  /** Centimes affichés (0 par défaut : un patrimoine se lit à l'euro). */
  decimals?: number;
  /** « + » devant une valeur positive (variation, gain). Jamais sur le masque. */
  signed?: boolean;
  /** Montant posé dans une PHRASE en Instrument Sans : séparateur de milliers
   *  U+00A0 au lieu de U+202F, que Chromium y collait (« 251141 € »). */
  text?: boolean;
  /** Ordre de grandeur (« 330 k€ », « 1,2 M€ ») au-delà de 10 000 : une fourchette, pas une précision à l'euro. */
  compact?: boolean;
}

/** U+202F (espace fine insécable d'Intl fr-FR) → U+00A0 pour le texte courant. */
export function toTextSpaces(s: string): string {
  return s.replace(/ /g, " ");
}

/** « 330 k€ » ; null sous 10 000 ou pour une devise dont le symbole précède le nombre. */
export function compactCurrency(n: number, currency = "EUR"): string | null {
  const a = Math.abs(n);
  const symbol = formatCurrency(0, currency).replace(/^0[\s\u00a0\u202f]*/, "");
  if (a < 10_000 || symbol === formatCurrency(0, currency)) return null;
  const big = a >= 1e6;
  const num = (n / (big ? 1e6 : 1e3)).toLocaleString("fr-FR", { maximumFractionDigits: big ? 1 : 0 });
  return `${num}\u202f${big ? "M" : "k"}${symbol}`;
}

/**
 * Renvoie un formateur de montant qui respecte le mode confidentialité :
 * la valeur formatée quand visible, MASK quand masqué.
 */
export function useMoney(): (n: number, currency?: string, opts?: MoneyOptions) => string {
  const { hidden } = usePrivacy();
  return useCallback(
    (n: number, currency: string = "EUR", opts: MoneyOptions = {}) => {
      if (hidden) return MASK;
      const decimals = opts.decimals ?? 0;
      let s = (opts.compact && compactCurrency(n, currency)) || formatCurrency(n, currency, decimals);
      // Le signe suit l'arrondi affiché : +0,4 € à l'euro près s'affiche « 0 € ».
      if (opts.signed && Math.abs(n) >= 0.5 / 10 ** decimals && n > 0) s = `+${s}`;
      return opts.text ? toTextSpaces(s) : s;
    },
    [hidden],
  );
}
