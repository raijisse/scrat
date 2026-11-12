import type { Household, Profile, PropertyOwner, PropertyOwnerCopy } from "../types";
import { parseAmount } from "./parseAmount";
import { joinNames } from "../ScopeContext";

/**
 * Propriétaires d'un bien : les règles de src-tauri/src/storage/property_ops.rs
 * (mêmes refus, mêmes phrases), pour le formulaire et la démo.
 */

/** « 55 % », « 33,3 % » : comme les messages du serveur. */
export function sharePct(x: number): string {
  const v = Math.round(x * 1000) / 10;
  return `${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1).replace(".", ",")} %`;
}

/** Le profil puis ses co-déclarants (foyers dont il fait partie, profils connus). */
export function householdMembers(profileId: string, households: Household[], profiles: Profile[]): string[] {
  const out = [profileId];
  for (const h of households) {
    if (!h.declarants.some((d) => d.profile_id === profileId)) continue;
    for (const d of h.declarants) if (!out.includes(d.profile_id) && profiles.some((p) => p.id === d.profile_id)) out.push(d.profile_id);
  }
  return out;
}

/** Le premier refus du serveur pour ces champs (property_ops.rs::checked), null s'ils passent. */
export function ownersError(
  label: string,
  purchasePrice: number,
  owners: PropertyOwner[],
  members: string[],
  nameOf: (profileId: string) => string,
): string | null {
  if (label.trim() === "") return "Donne un nom au bien.";
  if (!Number.isFinite(purchasePrice) || purchasePrice <= 0) return "Indique un prix d'achat positif.";
  if (owners.length === 0) return "Indique au moins un propriétaire.";
  for (const [i, o] of owners.entries()) {
    const name = nameOf(o.profile_id);
    if (owners.slice(0, i).some((x) => x.profile_id === o.profile_id)) return `${name} est indiqué deux fois.`;
    if (!members.includes(o.profile_id)) return `${name} n'est pas dans ton foyer.`;
    if (!Number.isFinite(o.share) || o.share <= 0 || o.share > 1) return `Part de ${name} : entre 0 et 100 %.`;
  }
  const total = owners.reduce((t, o) => t + o.share, 0);
  if (total > 1 + 1e-9) return `Total des parts : ${sharePct(total)}, au plus 100 %.`;
  return null;
}

/** Une ligne du formulaire : la part saisie d'un membre du foyer, en %. Vide
 *  ou 0 : pas propriétaire. `share`/`initial` : sa part enregistrée et le
 *  texte prérempli (inchangé → la part exacte repart telle quelle). */
export interface OwnerRow {
  profileId: string;
  pct: string;
  initial?: string;
  share?: number;
}

/** Texte prérempli d'une part : 0,55 → « 55 ». */
export function pctText(share: number): string {
  return String(Math.round(share * 1e6) / 1e4).replace(".", ",");
}

/** Lignes du formulaire : les membres dans l'ordre `order` (celui des profils,
 *  des pastilles et des chips du foyer), la part de chaque copie ; sans copie,
 *  `fallback` (le profil seul, nouveau bien : 100 %). */
export function ownerRows(
  members: string[],
  copies: Pick<PropertyOwnerCopy, "profile_id" | "share">[],
  fallback?: string,
  order: string[] = [],
): OwnerRow[] {
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...members].sort((a, b) => rank(a) - rank(b)).map((profileId) => {
    const copy = copies.find((c) => c.profile_id === profileId);
    if (copy) {
      const text = pctText(copy.share);
      return { profileId, pct: text, initial: text, share: copy.share };
    }
    return { profileId, pct: profileId === fallback ? "100" : "" };
  });
}

/** Les propriétaires saisis (lignes non vides et non nulles), parts en fraction. */
export function readOwners(rows: OwnerRow[]): { owners: PropertyOwner[]; total: number; bad: string | null } {
  const owners: PropertyOwner[] = [];
  let bad: string | null = null;
  for (const r of rows) {
    if (r.pct.trim() === "") continue;
    const v = parseAmount(r.pct);
    if (!Number.isFinite(v)) {
      bad ??= r.profileId;
      continue;
    }
    if (v === 0) continue;
    owners.push({ profile_id: r.profileId, share: r.share != null && r.pct === r.initial ? r.share : v / 100 });
  }
  return { owners, total: owners.reduce((t, o) => t + o.share, 0), bad };
}

/** Les copies qui partent : leur propriétaire n'est plus listé. */
export function removedCopies(copies: PropertyOwnerCopy[], owners: PropertyOwner[]): PropertyOwnerCopy[] {
  return copies.filter((c) => !owners.some((o) => o.profile_id === c.profile_id));
}

/** « Supprime le bien et ses relevés chez Eva. » : ce qui part, chez qui (« toi » : `self`). */
export function removalLine(removed: PropertyOwnerCopy[], nameOf: (profileId: string) => string, self?: string | null): string | null {
  if (removed.length === 0) return null;
  const parts = ["le bien"];
  if (removed.some((c) => c.statements > 0)) parts.push("ses relevés");
  if (removed.some((c) => c.loans > 0)) parts.push("ses prêts");
  const what = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}`;
  return `Supprime ${what} chez ${joinNames(removed.map((c) => (c.profile_id === self ? "toi" : nameOf(c.profile_id))))}.`;
}
