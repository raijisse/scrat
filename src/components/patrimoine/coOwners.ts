import { useEffect, useMemo, useState } from "react";
import { invoke } from "../../invoke-adapter";
import { foyerHouseholds } from "../../ScopeContext";
import type { DashboardData, Household, LoanTarget, Profile } from "../../types";
import { coOwnerTargets } from "./loanModel";

/**
 * Bien commun hors vue foyer : une copie par profil (même libellé), chez les
 * co-déclarants du profil. Ce qui touche le bien (prêt, estimation, relevé du
 * point) vise chaque copie, en une opération : sinon la copie de l'autre garde
 * l'ancien restant dû (incident du 12/11/2026).
 */

/** Co-déclarants de `me` dans ses foyers à deux déclarants. */
export function coDeclarantIds(households: Household[], profiles: Profile[], me: string): string[] {
  const mine = foyerHouseholds(households, profiles).filter((h) => h.declarants.some((d) => d.profile_id === me));
  return [...new Set(mine.flatMap((h) => h.declarants.map((d) => d.profile_id)))].filter((id) => id !== me);
}

export type CoOwnerData = Record<string, Pick<DashboardData, "properties">>;

/** Biens des profils `ids`. Un profil illisible est ignoré (sa copie n'est pas visée). */
export async function fetchCoOwnerData(ids: string[]): Promise<CoOwnerData> {
  const rs = await Promise.allSettled(ids.map((id) => invoke<DashboardData>("get_all_data", { profileId: id }).then((d) => [id, d] as const)));
  return Object.fromEntries(rs.flatMap((r) => (r.status === "fulfilled" && r.value[1] ? [r.value] : [])));
}

/** Biens des profils `ids`, lus à l'ouverture ; null pendant la lecture. */
export function useCoOwnerData(ids: string[]): CoOwnerData | null {
  const key = ids.join("|");
  const [read, setRead] = useState<{ key: string; data: CoOwnerData } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void fetchCoOwnerData(key.split("|")).then((data) => {
      if (live) setRead({ key, data });
    });
    return () => {
      live = false;
    };
  }, [key]);
  if (!key) return EMPTY;
  return read?.key === key ? read.data : null;
}

const EMPTY: CoOwnerData = {};

/** Les copies du bien `label` chez les profils `ids` ; null pendant la lecture. */
export function useCoOwners(ids: string[], label: string): LoanTarget[] | null {
  const data = useCoOwnerData(ids);
  return useMemo(() => (data ? coOwnerTargets(label, data) : null), [data, label]);
}
