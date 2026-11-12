import { useEffect, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { DashboardData } from "../../types";

/**
 * Données BRUTES de chaque membre du foyer (ids non préfixés). La fusion du
 * foyer ne garde que l'objectif long terme et l'hypothèse de rendement du
 * profil courant : pour les montrer par personne, on relit chaque profil
 * (get_all_data existant). `version` relance la lecture (après un point).
 * Rien n'est lu hors foyer (`ids` vide).
 */
export function useMemberData(ids: string[], version = 0): Record<string, DashboardData> {
  const [data, setData] = useState<Record<string, DashboardData>>({});
  const key = ids.join("|");
  useEffect(() => {
    if (!key) {
      setData({});
      return;
    }
    let live = true;
    void Promise.allSettled(
      key.split("|").map((id) => invoke<DashboardData>("get_all_data", { profileId: id }).then((d) => [id, d] as const)),
    ).then((rs) => {
      if (!live) return;
      setData(Object.fromEntries(rs.flatMap((r) => (r.status === "fulfilled" && r.value[1] ? [r.value] : []))));
    });
    return () => {
      live = false;
    };
  }, [key, version]);
  return data;
}
