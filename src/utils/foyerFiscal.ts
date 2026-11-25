/**
 * Foyer fiscal : parts du quotient familial et enfants à charge.
 */

/** Parts du quotient familial : 1 par adulte, ½ pour chacun des deux premiers
 *  enfants, 1 à partir du troisième (miroir de tax.rs::parts_for). */
export function derivedParts(adults: number, children: number): number {
  let parts = Math.max(1, adults);
  for (let i = 0; i < children; i++) parts += i < 2 ? 0.5 : 1;
  return parts;
}

/** Foyer d'avant l'enregistrement des enfants : leur nombre lu dans les parts
 *  (2,5 parts à deux = 1 enfant). L'inverse de derivedParts, arrondi. */
export function childrenFromParts(parts: number, adults: number): number {
  const extra = parts - Math.max(1, adults);
  if (!(extra > 0)) return 0;
  return extra <= 1 ? Math.round(extra * 2) : Math.round(extra + 1);
}
