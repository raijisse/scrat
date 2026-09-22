import { useMoney } from "../utils/money";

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
 * puisse le déclasser — plus petit, plus pâle, remonté sur la hauteur d'x.
 * Il n'ajoute aucune logique : le formatage et la confidentialité restent
 * entièrement dans useMoney().
 */
interface Props {
  value: number;
  currency?: string;
  /** Classe de taille du conteneur : `num-sm` / `num-xs` relèvent le plancher
   *  du symbole, sans quoi il tomberait sous 5px sur un montant de ligne. */
  className?: string;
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

export function Money({ value, currency = "EUR", className }: Props) {
  const money = useMoney();
  const [amount, symbol] = splitCurrency(money(value, currency));
  return (
    <span className={className ? `num ${className}` : "num"}>
      {amount}
      {symbol && <span className="cur">{symbol}</span>}
    </span>
  );
}
