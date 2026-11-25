import type { Account, AccountProjection, Entry, Household, MaturityStatus, Portfolio } from "../types";
import { versedIncomplete, versedNet } from "./accountRows";
import { lastCash } from "./cash";
import { avAllowanceOf } from "./exitTax";

/**
 * Rachat d'assurance-vie sans impôt sur le revenu, l'année en cours : sur un
 * contrat de plus de 8 ans, les gains rachetés jusqu'à l'abattement du foyer
 * (4 600 € seul, 9 200 € en imposition commune, tous contrats confondus) ne
 * paient pas d'impôt (service-public F22414, vérifié le 25/11/2026). Les
 * prélèvements sociaux restent dus.
 *
 * Estimé : un rachat partiel emporte des gains au prorata gains / valeur du
 * contrat ; l'abattement déjà pris cette année se lit dans les rachats saisis
 * des contrats de plus de 8 ans du foyer qui sont chargés (ceux tenus hors de
 * Scrat l'entament aussi, sans qu'on le voie).
 */

export type AvData = {
  accounts: Account[];
  entries: Entry[];
  portfolios: Record<string, Portfolio>;
  projection: { per_account: AccountProjection[] } | null;
  maturities: MaturityStatus[];
  households: Household[];
};

function valueOf(data: AvData, a: Account): number {
  return (
    data.projection?.per_account.find((p) => p.account_id === a.id)?.current_balance ??
    lastCash(a.id, data.entries, data.accounts) + (data.portfolios[a.id]?.total_value ?? 0)
  );
}

/** Part de gains d'un contrat (0–1), null si le versé est inconnu. */
function gainShare(data: AvData, a: Account): number | null {
  if (versedIncomplete(a, data.entries)) return null;
  const value = valueOf(data, a);
  if (value <= 0) return null;
  return Math.max(0, value - versedNet(a, data.entries)) / value;
}

/** Profils du foyer fiscal du titulaire (lui seul s'il n'en a pas). */
function householdOf(households: Pick<Household, "declarants">[], owner: string): string[] {
  const h = households.find((x) => x.declarants.some((d) => d.profile_id === owner));
  return h ? h.declarants.map((d) => d.profile_id) : [owner];
}

/**
 * Le rachat sans impôt de `accountId` en `year`, arrondi à la centaine
 * inférieure ; null hors assurance-vie de plus de 8 ans, sans gain, ou quand
 * l'abattement de l'année est déjà pris. `ownerOf` : titulaire d'un compte.
 */
export function taxFreeWithdrawal(data: AvData, accountId: string, ownerOf: (id: string) => string, year: string): number | null {
  const a = data.accounts.find((x) => x.id === accountId);
  const matured = new Set(data.maturities.filter((m) => m.matured).map((m) => m.account_id));
  if (!a || a.envelope_type !== "assurance_vie" || !matured.has(a.id)) return null;
  const share = gainShare(data, a);
  if (share == null || share <= 0) return null;

  const owner = ownerOf(a.id);
  const foyer = new Set(householdOf(data.households, owner));
  // Gains déjà rachetés cette année sur les contrats de plus de 8 ans du foyer.
  let used = 0;
  for (const c of data.accounts) {
    if (c.envelope_type !== "assurance_vie" || !matured.has(c.id) || !foyer.has(ownerOf(c.id))) continue;
    const s = gainShare(data, c) ?? 0;
    for (const e of data.entries) {
      if (e.account_id === c.id && e.contribution < 0 && e.date.startsWith(year)) used += -e.contribution * s;
    }
  }
  const left = avAllowanceOf(data.households, owner) - used;
  if (left <= 0) return null;
  const amount = Math.min(valueOf(data, a), left / share);
  const rounded = Math.floor(amount / 100) * 100;
  return rounded > 0 ? rounded : null;
}
