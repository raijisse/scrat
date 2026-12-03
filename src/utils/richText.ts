/**
 * Texte riche minimal : une phrase dont certains morceaux sont des MONTANTS.
 *
 * Les phrases générées (récit du mois, éléments « À surveiller ») contiennent
 * des euros. Les formater en chaîne dans une fonction pure contournerait le mode
 * confidentialité (cf. useMoney) : on rend donc des morceaux, et c'est le
 * composant <RichText> qui passe chaque montant par <Money>.
 */
export type RichPart =
  | string
  | {
      money: number;
      /** « + » devant une valeur positive. */
      signed?: boolean;
      /** Centimes affichés (0 par défaut). */
      decimals?: number;
      /** Couleur de perf : réservée à une valorisation (règle d'honnêteté). */
      tone?: "pos" | "neg";
      /** « 330 k€ » (ordre de grandeur, cf. useMoney). */
      compact?: boolean;
      /** Devise de ce montant, si ce n'est pas celle du texte (cours d'un titre). */
      currency?: string;
    };

export type RichText = RichPart[];

/** Formateur de montant pour la version texte : useMoney()(n, cur, { text: true }). */
export type MoneyText = (value: number, opts: { signed?: boolean; decimals?: number; compact?: boolean }) => string;

/** Aplatit en chaîne (aria-label, title, tests). Le formateur décide du masque. */
export function richToText(parts: RichText, money: MoneyText): string {
  return parts.map((p) => (typeof p === "string" ? p : money(p.money, { signed: p.signed, decimals: p.decimals, ...(p.compact ? { compact: true } : {}) }))).join("");
}
