import { useMoney } from "../utils/money";
import { usePrivacy } from "../PrivacyContext";
import "./Money.css";

/**
 * Un montant, composé.
 *
 * `useMoney()` renvoie une chaîne — indispensable pour un `title`, un
 * `aria-label` ou une comparaison, et c'est le point de passage obligé du mode
 * confidentialité (cf. la mémoire [[usemoney-amount-chokepoint]]). Mais une
 * chaîne ne permet pas de traiter le symbole monétaire différemment des
 * chiffres : il sort à la même taille, au même poids, et sur une mono il
 * s'aligne comme un chiffre de plus.
 *
 * Ce composant isole le symbole final dans son propre <span> pour que le CSS
 * puisse le déclasser. Le formatage et la confidentialité restent entièrement
 * dans useMoney() ; `size` et `tone` ne sont que des classes.
 */
export type MoneySize = "hero" | "xl" | "lg" | "md" | "sm";
/** pos/neg = performance SEULEMENT (une variation de patrimoine reste neutre) ;
 *  auto = selon le signe ; muted = montant secondaire. */
export type MoneyTone = "pos" | "neg" | "neutral" | "muted" | "auto";

interface Props {
  value: number;
  currency?: string;
  /** Classe libre en plus de `.num` (historique : `num-sm`, `hero-num`…). */
  className?: string;
  /** hero 60 px (44 mobile) · xl 40 · lg 28 · md 20 · sm 14 ; absent = hérite. */
  size?: MoneySize;
  tone?: MoneyTone;
  /** « + » devant une valeur positive. */
  signed?: boolean;
  /** Centimes affichés (0 par défaut). */
  decimals?: number;
  /** « 330 k€ » au-delà de 10 000 (cf. useMoney). */
  compact?: boolean;
}

/** Sépare le symbole monétaire final du reste. « 54 645 € » → ["54 645", "€"]. */
export function splitCurrency(formatted: string): [string, string | null] {
  // Le symbole est en fin de chaîne en français, précédé d'une espace
  // (insécable fine selon la locale). On ne coupe que sur un suffixe
  // non numérique — un montant sans symbole ressort intact.
  const m = /^(.*?)(\s*)([^\d\s.,-]+)$/u.exec(formatted);
  if (!m) return [formatted, null];
  return [m[1], m[3]];
}

function toneOf(tone: MoneyTone | undefined, value: number, decimals: number, hidden: boolean): string | null {
  if (!tone) return null;
  if (tone !== "auto") return tone;
  // Masqué, la couleur trahirait le signe : on reste neutre.
  if (hidden || Math.abs(value) < 0.5 / 10 ** decimals) return "neutral";
  return value > 0 ? "pos" : "neg";
}

export function Money({ value, currency = "EUR", className, size, tone, signed, decimals = 0, compact }: Props) {
  const money = useMoney();
  const { hidden } = usePrivacy();
  const [amount, symbol] = splitCurrency(money(value, currency, { decimals, signed, compact }));
  const t = toneOf(tone, value, decimals, hidden);
  const classes = ["num", size && `money-${size}`, t && `money-${t}`, className].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {amount}
      {symbol && <span className="cur">{symbol}</span>}
    </span>
  );
}
