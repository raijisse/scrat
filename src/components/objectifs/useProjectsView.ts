import { useCallback, useMemo, useState } from "react";
import { useAppData } from "../../AppDataContext";
import { partnerIds, useScope } from "../../ScopeContext";
import type { DashboardData } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { pinsOf, projectsView, type PersonData, type ProjectsView } from "../../utils/projects";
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
    pin: d.pinned_project ?? null,
  };
}

/**
 * Projets du périmètre, calculés par personne sur les données BRUTES.
 * Vue perso : soi, plus l'autre membre du foyer (lu à part, rien n'y est
 * écrit) pour le total des projets communs ; seuls ses propres projets et
 * les projets communs s'affichent. Vue foyer : chaque membre chargé.
 */
export function useProjectsView(opts: {
  /** Ne lire l'autre que si mes parts visent un de ses projets, que j'ai un
   *  projet commun en cours (il peut l'avoir épinglé) ou que mon épingle vise
   *  un de ses projets (page d'un compte, Accueil). */
  onlyReferenced?: boolean;
} = {}): {
  view: ProjectsView;
  people: PersonData[];
  /** Données brutes de chaque personne chargée, par profil. */
  data: Record<string, DashboardData>;
  /** Clés `projectKey` des épingles valides de chaque personne chargée. */
  pinned: ReadonlySet<string>;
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
  const selfData = scopeParts.find((p) => p.profileId === selfId)?.data;
  const pinOwner = selfData?.pinned_project?.project_profile_id;
  const referenced = [
    ...new Set([...(selfData?.project_parts ?? []).map((p) => p.project_profile_id), ...(pinOwner ? [pinOwner] : [])]),
  ].join("|");
  const sharesOwn = (selfData?.projects ?? []).some((p) => p.status === "active" && p.shared);
  const partners = useMemo(
    () =>
      isFoyer
        ? []
        : partnerIds(households ?? [], profiles, selfId).filter(
            (id) => !onlyReferenced || sharesOwn || referenced.split("|").includes(id),
          ),
    [isFoyer, households, profiles, selfId, onlyReferenced, sharesOwn, referenced],
  );
  const memberData = useMemberData(partners, version);

  // Soi d'abord, puis l'autre (vue perso) ; chaque membre chargé (vue foyer).
  const loaded = useMemo((): (readonly [string, DashboardData])[] => {
    if (isFoyer) return scopeParts.map((p) => [p.profileId, p.data] as const);
    const self = scopeParts.find((p) => p.profileId === selfId);
    const others = partners.flatMap((id) => (memberData[id] ? [[id, memberData[id]] as const] : []));
    return [...(self ? [[self.profileId, self.data] as const] : []), ...others];
  }, [isFoyer, scopeParts, selfId, partners, memberData]);

  const data = useMemo(() => Object.fromEntries(loaded), [loaded]);
  const people = useMemo(() => loaded.map(([id, d]) => toPerson(id, d)), [loaded]);
  const pinned = useMemo(() => new Set(Object.values(pinsOf(people))), [people]);

  const view = useMemo(() => {
    const all = projectsView(people, todayLocalIso(), pinned);
    if (isFoyer) return all;
    return { ...all, projects: all.projects.filter((l) => l.profileId === selfId || l.project.shared) };
  }, [people, pinned, isFoyer, selfId]);

  const refresh = useCallback(async () => {
    await reload();
    setVersion((v) => v + 1);
  }, [reload]);

  const incomplete = partners.some((id) => !memberData[id]);

  return { view, people, data, pinned, selfId, isFoyer, incomplete, refresh };
}
