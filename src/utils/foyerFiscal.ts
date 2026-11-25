import type { Household } from "../types";

/**
 * Foyer fiscal : parts du quotient familial, enfants à charge, et QUI compose
 * chaque foyer fiscal (miroir de src-tauri/src/foyer_fiscal.rs). Mariés ou
 * pacsés : un seul foyer fiscal, le foyer lui-même. En couple : un foyer
 * fiscal par déclarant, id « <foyer>/<profil> », ses parts (1 + ses enfants),
 * sa TMI, son plafond PER sans mutualisation, son abattement AV de 4 600 €.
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

/** « 1 part », « 1,5 part », « 2,5 parts ». */
export function partsLabel(parts: number, fmt: (n: number) => string): string {
  return `${fmt(parts)} ${parts < 2 ? "part" : "parts"}`;
}

export const UNIT_SEP = "/";

/** Le foyer se déclare en deux foyers fiscaux (couple « en couple »). */
export function isSeparate(h: Pick<Household, "status" | "declarants">): boolean {
  return h.status === "cohabiting" && h.declarants.length >= 2;
}

export function unitId(householdId: string, profileId: string): string {
  return `${householdId}${UNIT_SEP}${profileId}`;
}

/** Les foyers fiscaux du foyer, dans l'ordre de ses déclarants. */
export function taxUnits(h: Household): Household[] {
  if (!isSeparate(h)) return [h];
  return h.declarants.map((d) => ({
    id: unitId(h.id, d.profile_id),
    label: h.label,
    parts: derivedParts(1, d.children ?? 0),
    declarants: [d],
    mutualize_ceilings: false,
    children: d.children ?? 0,
  }));
}

/** Le foyer (au sens Scrat) dont un profil est déclarant. */
export function householdOf(households: Household[] | undefined, profileId: string): Household | null {
  return (households ?? []).find((h) => h.declarants.some((d) => d.profile_id === profileId)) ?? null;
}

/**
 * Les comptes affichés, regroupés par foyer fiscal (moins-values des CTO,
 * qui s'imputent dans le foyer fiscal) : un seul groupe en vue profil ou pour
 * un couple marié ; un par personne en vue foyer d'un couple en couple. Ids de
 * compte « profil:id » en vue foyer.
 */
export function taxGroups<A extends { id: string }>(
  accounts: A[], households: Household[] | undefined,
): { id: string; profileIds: string[]; accounts: A[] }[] {
  const groups = new Map<string, { id: string; profileIds: string[]; accounts: A[] }>();
  for (const a of accounts) {
    const i = a.id.indexOf(":");
    const owner = i > 0 ? a.id.slice(0, i) : "";
    const unit = owner ? unitOf(households, owner) : null;
    const key = unit && isSeparate(householdOf(households, owner)!) ? unit.id : "";
    const g = groups.get(key) ?? { id: key, profileIds: unit && key ? unit.declarants.map((d) => d.profile_id) : [], accounts: [] };
    g.accounts.push(a);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** Le foyer fiscal d'un profil : son foyer marié, ou lui seul en couple. */
export function unitOf(households: Household[] | undefined, profileId: string): Household | null {
  const h = householdOf(households, profileId);
  return h ? taxUnits(h).find((u) => u.declarants.some((d) => d.profile_id === profileId)) ?? null : null;
}
