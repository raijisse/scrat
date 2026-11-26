/**
 * Anatomie d'un compte (maquette 0.5) : une seule barre, de 0 à l'objectif,
 * qui dit de quoi est fait le solde. Le versé net, ce qu'il a rapporté une
 * fois l'impôt de sortie déduit, cet impôt, puis ce qui manque pour
 * l'objectif. Pur : le composant ne fait que poser les segments.
 */

export type AnatomyKey = "verse" | "gain" | "tax" | "loss" | "rest";

export interface AnatomySeg {
  key: AnatomyKey;
  /** Bornes en euros, sur l'échelle [0, scale]. */
  from: number;
  to: number;
}

export interface Anatomy {
  /** Longueur de la barre : le plus grand de la valeur, du versé et de l'objectif. */
  scale: number;
  segs: AnatomySeg[];
  /** Valeur nette de sortie (valeur − impôt) ; null si l'impôt n'est pas estimé. */
  net: number | null;
  /** Objectif fixé et atteint. */
  reached: boolean;
}

export interface AnatomyInput {
  balance: number;
  versed: number;
  /** Impôt de sortie estimé ; null s'il ne l'est pas (livret, versé inconnu). */
  tax: number | null;
  /** 0 : pas d'objectif. */
  target: number;
}

export function anatomy({ balance, versed, tax, target }: AnatomyInput): Anatomy {
  const segs: AnatomySeg[] = [];
  const push = (key: AnatomyKey, from: number, to: number) => {
    if (to - from > 0.005) segs.push({ key, from, to });
  };
  const t = Math.max(0, tax ?? 0);
  const net = balance - t;
  if (balance >= versed) {
    // L'impôt se prend d'abord sur la plus-value ; au-delà (PER : versements
    // déduits imposés à la sortie), il mord sur le versé.
    const solid = Math.min(versed, net);
    push("verse", 0, solid);
    push("gain", solid, Math.max(solid, net));
    push("tax", net, balance);
  } else {
    push("verse", 0, balance);
    push("loss", balance, versed);
  }
  const end = Math.max(balance, versed);
  if (target > end) push("rest", end, target);
  return {
    scale: Math.max(balance, versed, target, 1),
    segs,
    net: tax == null ? null : net,
    reached: target > 0 && balance >= target,
  };
}
