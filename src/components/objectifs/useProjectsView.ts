import { useCallback, useMemo, useState } from "react";
import { useAppData } from "../../AppDataContext";
import { partnerIds, useScope } from "../../ScopeContext";
import type { DashboardData } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { projectsView, type PersonData, type ProjectsView } from "../../utils/projects";
import { useMemberData } from "../point/useMemberData";

/** Ce que le calcul des projets lit des données d'un profil. */
export function toPerson(profileId: string, d: DashboardData): PersonData {
  return {
    profileId,
    accounts: d.accounts,
    entries: d.entries,
    perAccount: d.projection?.per_account ?? [],
    projects: d.projects ?? [],
    parts: d.project_parts ?? [],
    reserve: d.project_reserve ?? 0,
  };
}

/**
 * Projets du périmètre, calculés par personne sur les données BRUTES.
 * Vue perso : soi, plus l'autre membre du foyer (lu à part, rien n'y est
 * écrit) pour le total des projets communs ; seuls ses propres projets et
 * les projets communs s'affichent. Vue foyer : chaque membre chargé.
 */
export function useProjectsView(opts: {
  /** Ne lire l'autre que si mes parts visent un de ses projets (page d'un
   *  compte : ma répartition n'en dépend pas autrement). */
  onlyReferenced?: boolean;
} = {}): {
  view: ProjectsView;
  people: PersonData[];
  selfId: string;
  isFoyer: boolean;
  /** Vue perso : un membre du foyer attendu n'est pas (encore) lu. */
  incomplete: boolean;
  refresh: () => Promise<void>;
} {
  const { scopeParts = [], households, profiles, reload } = useAppData();
  const { scope, isFoyer } = useScope();
  const selfId = scope.kind === "profile" ? scope.id : (scopeParts[0]?.profileId ?? "");
  const [version, setVersion] = useState(0);
  const onlyReferenced = !!opts.onlyReferenced;
  const referenced = [
    ...new Set((scopeParts.find((p) => p.profileId === selfId)?.data.project_parts ?? []).map((p) => p.project_profile_id)),
  ].join("|");
  const partners = useMemo(
    () =>
      isFoyer
        ? []
        : partnerIds(households ?? [], profiles, selfId).filter((id) => !onlyReferenced || referenced.split("|").includes(id)),
    [isFoyer, households, profiles, selfId, onlyReferenced, referenced],
  );
  const memberData = useMemberData(partners, version);

  const people = useMemo(() => {
    if (isFoyer) return scopeParts.map((p) => toPerson(p.profileId, p.data));
    const self = scopeParts.find((p) => p.profileId === selfId);
    const others = partners.flatMap((id) => (memberData[id] ? [toPerson(id, memberData[id])] : []));
    return [...(self ? [toPerson(self.profileId, self.data)] : []), ...others];
  }, [isFoyer, scopeParts, selfId, partners, memberData]);

  const view = useMemo(() => {
    const all = projectsView(people, todayLocalIso());
    if (isFoyer) return all;
    return { ...all, projects: all.projects.filter((l) => l.profileId === selfId || l.project.shared) };
  }, [people, isFoyer, selfId]);

  const refresh = useCallback(async () => {
    await reload();
    setVersion((v) => v + 1);
  }, [reload]);

  const incomplete = partners.some((id) => !memberData[id]);

  return { view, people, selfId, isFoyer, incomplete, refresh };
}
