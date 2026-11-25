import { roundParts, splitParts, type PeriodBreakdown, type SplitInput } from "./growth";

/**
 * L'effort d'épargne de chacun sur une période : ce qu'il a versé sur ses
 * comptes, le capital de ses prêts remboursé (sa quote-part de chaque bien :
 * un bien commun a une copie par propriétaire), et leur somme. Lu dans la
 * décomposition du patrimoine (decompose), les totaux sont ceux du héros.
 */

export interface EffortRow {
  id: string;
  name: string;
  /** Épargne versée : versements nets sur ses comptes, à l'euro. */
  verse: number;
  /** Capital remboursé de ses prêts, à l'euro. */
  pret: number;
  /** verse + pret. */
  effort: number;
  /** Revenu net imposable déclaré ; null s'il n'est pas connu. */
  income: number | null;
  /** effort / revenus × 100 ; null sans revenus. */
  pct: number | null;
}

type Breakdown = SplitInput & Pick<PeriodBreakdown, "perAccount" | "perProperty">;

/** Titulaire : préfixe « profil: » en foyer, sinon le seul membre. */
function ownerOf(id: string, members: { id: string }[]): string {
  const i = id.indexOf(":");
  if (i > 0) return id.slice(0, i);
  return members.length === 1 ? members[0].id : "";
}

export function savingsEffort(
  b: Breakdown,
  members: { id: string; name: string }[],
  incomeOf: (profileId: string) => number | null,
): EffortRow[] {
  const verse = members.map((m) => b.perAccount.filter((a) => ownerOf(a.accountId, members) === m.id).reduce((t, a) => t + a.versements, 0));
  const pret = members.map((m) => b.perProperty.filter((p) => ownerOf(p.propertyId, members) === m.id).reduce((t, p) => t + p.rembourse, 0));
  // Arrondis qui somment aux parts du héros (splitParts) : les colonnes se lisent avec lui.
  const totals = splitParts(b);
  const v = roundParts(verse, totals.epargne);
  const r = roundParts(pret, totals.pret);
  return members.map((m, i) => {
    const income = incomeOf(m.id);
    const known = income != null && income > 0 ? income : null;
    const effort = v[i] + r[i];
    return { id: m.id, name: m.name, verse: v[i], pret: r[i], effort, income: known, pct: known ? (effort / known) * 100 : null };
  });
}
