import type { Account, Entry, Property, PropertyUpdate } from "../../types";
import { computeReviewState } from "../../utils/accountRecency";
import { localIsoDate } from "../../utils/dates";
import { normalizeLabel } from "../../utils/mergeProfiles";

export interface PointItems {
  accounts: number;
  properties: number;
  total: number;
}

/**
 * Ce que « Faire le point » du mois propose de mettre à jour : tout compte
 * dont la dernière saisie précède le 1er du mois (ou jamais saisi), et tout
 * bien sans réestimation ce mois-ci. Le point est un rituel mensuel : un
 * relevé du mois dernier est à refaire, même s'il n'a que quelques jours.
 * En foyer, un bien commun (même libellé chez deux profils) compte une fois.
 */
export function countPointItems(
  data: { accounts: Account[]; entries: Entry[]; properties: Property[]; propertyUpdates: PropertyUpdate[] },
  now: Date,
): PointItems {
  const monthStart = localIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const { perAccount } = computeReviewState(data.accounts, data.entries, [], now);
  const accounts = perAccount.filter((r) => r.lastEntryDate === null || r.lastEntryDate < monthStart).length;

  const lastByKey = new Map<string, string>();
  for (const p of data.properties) {
    const key = normalizeLabel(p.label);
    const last = data.propertyUpdates
      .filter((u) => u.property_id === p.id)
      .reduce((m, u) => (u.date > m ? u.date : m), "");
    // Un bien commun compte tant que sa copie la moins récente n'est pas du mois
    // (même règle que buildPointSteps).
    const prev = lastByKey.get(key);
    if (prev === undefined || last < prev) lastByKey.set(key, last);
  }
  const properties = [...lastByKey.values()].filter((d) => d < monthStart).length;
  return { accounts, properties, total: accounts + properties };
}
