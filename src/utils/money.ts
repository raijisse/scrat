import { useCallback } from "react";
import { formatCurrency } from "../utils";
import { usePrivacy } from "../PrivacyContext";

/** Masque de longueur fixe — aucun indice de grandeur. */
export const MASK = "•••• €";

/**
 * Renvoie un formateur de montant qui respecte le mode confidentialité :
 * la valeur formatée quand visible, MASK quand masqué.
 */
export function useMoney(): (n: number, currency?: string) => string {
  const { hidden } = usePrivacy();
  return useCallback(
    (n: number, currency: string = "EUR") => (hidden ? MASK : formatCurrency(n, currency)),
    [hidden],
  );
}
