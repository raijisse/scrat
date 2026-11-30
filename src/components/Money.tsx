import type React from "react";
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
  /** Compteur à rouleaux : chaque chiffre roule jusqu'à sa nouvelle valeur
   *  (héros de l'accueil, lecture au doigt de la courbe). */
  roll?: boolean;
  /** Sans le symbole : « +4 000 / 7 250 € », le « € » une seule fois, à la fin. */
  bare?: boolean;
}

/** Les chiffres en colonnes 0-9, clés comptées depuis la droite : quand le
 *  nombre de chiffres change, les unités restent la même colonne. Le reste
 *  (espaces, signe, virgule) passe tel quel. */
function Rolling({ text }: { text: string }) {
  const chars = [...text];
  return (
    <span className="odo" aria-hidden="true">
      {chars.map((c, i) => {
        const key = chars.length - i;
        if (!/\d/.test(c)) return <span key={`s${key}`} className="odo-s">{c}</span>;
        return (
          <span key={`d${key}`} className="odo-d" style={{ "--d": c } as React.CSSProperties}>
            <span className="odo-strip">
              {DIGITS.map((d) => <i key={d}>{d}</i>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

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

export function Money({ value, currency = "EUR", className, size, tone, signed, decimals = 0, compact, roll, bare }: Props) {
  const money = useMoney();
  const { hidden } = usePrivacy();
  const [amount, symbol] = splitCurrency(money(value, currency, { decimals, signed, compact }));
  const t = toneOf(tone, value, decimals, hidden);
  const classes = ["num", size && `money-${size}`, t && `money-${t}`, className].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {roll && !hidden ? (
        <>
          <Rolling text={amount} />
          <span className="odo-text">{amount}</span>
        </>
      ) : (
        amount
      )}
      {symbol && !bare && <span className="cur">{symbol}</span>}
    </span>
  );
}
