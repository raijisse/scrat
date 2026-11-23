import type { ReactNode } from "react";
import { fmtPct } from "../../utils/format";
import type { MoneySize, MoneyTone } from "../Money";
import "../Money.css";

/**
 * Un pourcentage, composé : le jumeau de <Money>. styles.css pose que tout
 * chiffre est en mono ; les montants passaient par <Money>, les pourcentages
 * n'avaient pas d'équivalent et restaient en police de texte (« 46 % » des
 * objectifs, légende géographique, « Ensemble : … · 56 % »).
 *
 * Le formatage reste fmtPct (gardé tel quel pour les chaînes : title,
 * aria-label, texte d'une bulle) ; `size` et `tone` reprennent les classes de
 * <Money>. Pas de confidentialité : un pourcentage ne dit pas un montant.
 */
interface Props {
  /** En points (46 → « 46 % »), ou en ratio avec `ratio` (0.46). */
  value: number;
  decimals?: number;
  signed?: boolean;
  ratio?: boolean;
  /** pos/neg = performance SEULEMENT ; auto = selon le signe ; muted = secondaire. */
  tone?: MoneyTone;
  size?: MoneySize;
  className?: string;
}

function toneOf(tone: MoneyTone | undefined, points: number, decimals: number): string | null {
  if (!tone) return null;
  if (tone !== "auto") return tone;
  if (Math.abs(points) < 0.5 / 10 ** decimals) return "neutral";
  return points > 0 ? "pos" : "neg";
}

export function Pct({ value, decimals = 1, signed, ratio, tone, size, className }: Props) {
  const t = toneOf(tone, ratio ? value * 100 : value, decimals);
  const classes = ["num", size && `money-${size}`, t && `money-${t}`, className].filter(Boolean).join(" ");
  return <span className={classes}>{fmtPct(value, { decimals, signed, ratio })}</span>;
}

/**
 * Un libellé déjà composé autour d'un pourcentage (« 46 % · atteint ») : le
 * texte reste celui de la fonction métier, seul le pourcentage passe en <Pct>.
 */
export function withPct(label: string, value: number, opts: Omit<Props, "value"> = {}): ReactNode {
  const formatted = fmtPct(value, { decimals: opts.decimals ?? 1, signed: opts.signed, ratio: opts.ratio });
  const i = label.indexOf(formatted);
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <Pct value={value} {...opts} />
      {label.slice(i + formatted.length)}
    </>
  );
}
