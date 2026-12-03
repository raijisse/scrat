import { createContext, useContext } from "react";
import type { Household, Profile } from "./types";
import { useOffline } from "./utils/offline";
import { useIsReader } from "./utils/access";
import { useAppliedScope, type Scope } from "./utils/scopeStore";

export type { Scope } from "./utils/scopeStore";

/** Ce que le sélecteur de périmètre affiche d'un profil (net, comptes, biens).
 *  Connu dès qu'on a lu ses données une fois ; absent sinon. */
export interface ProfileSummary {
  net: number;
  accounts: number;
  /** Libellés normalisés des biens : un bien présent chez deux profils est « commun ». */
  propertyKeys: string[];
}

/** Foyers proposables : au moins deux déclarants dont le profil existe. Liste
 *  des profils inconnue (hors ligne à froid) : on fait confiance aux déclarants. */
export function foyerHouseholds(households: Household[], profiles: Profile[]): Household[] {
  const known = (id: string) => profiles.length === 0 || profiles.some((p) => p.id === id);
  return households.filter((h) => h.declarants.filter((d) => known(d.profile_id)).length >= 2);
}

/** Défaut : le foyer à deux déclarants du profil courant s'il existe, sinon ce
 *  profil. Un foyer dont le profil courant ne fait pas partie n'est pas imposé. */
export function defaultScope(households: Household[], profiles: Profile[], current: string): Scope {
  const mine = foyerHouseholds(households, profiles).find((h) => h.declarants.some((d) => d.profile_id === current));
  return mine ? { kind: "foyer", householdId: mine.id } : { kind: "profile", id: current };
}

/**
 * Périmètre effectif d'une demande. `households === null` : pas encore lus
 * (avant le 1er chargement) — un foyer demandé est gardé tel quel, et sans
 * demande on part provisoirement du profil courant ; le chargeur re-résout
 * dès que la liste des foyers arrive.
 */
export function resolveScope(
  requested: Scope | null,
  households: Household[] | null,
  profiles: Profile[],
  current: string,
): Scope {
  if (requested?.kind === "profile") {
    if (profiles.length === 0 || profiles.some((p) => p.id === requested.id)) return requested;
  } else if (requested?.kind === "foyer") {
    if (households === null) return requested;
    if (foyerHouseholds(households, profiles).some((h) => h.id === requested.householdId)) return requested;
  }
  if (households === null) return { kind: "profile", id: current };
  return defaultScope(households, profiles, current);
}

/** Profils d'un périmètre : les déclarants (connus) du foyer, ou le profil seul. */
export function scopeMemberIds(scope: Scope, households: Household[], profiles: Profile[]): string[] {
  if (scope.kind === "profile") return [scope.id];
  const h = households.find((x) => x.id === scope.householdId);
  if (!h) return [];
  const known = (id: string) => profiles.length === 0 || profiles.some((p) => p.id === id);
  return h.declarants.map((d) => d.profile_id).filter(known);
}

/** Les autres déclarants (au profil existant) du foyer de `selfId` ; aucun hors foyer. */
export function partnerIds(households: Household[], profiles: Profile[], selfId: string): string[] {
  const mine = foyerHouseholds(households, profiles).find((h) => h.declarants.some((d) => d.profile_id === selfId));
  if (!mine) return [];
  const known = (id: string) => profiles.length === 0 || profiles.some((p) => p.id === id);
  return mine.declarants.map((d) => d.profile_id).filter((id) => id !== selfId && known(id));
}

/** « camille:pea » → { profileId: "camille", localId: "pea" } ; un id brut → null.
 *  En foyer, mergeProfiles préfixe tous les ids de compte / bien par le profil. */
export function splitScopedId(id: string): { profileId: string; localId: string } | null {
  const i = id.indexOf(":");
  if (i <= 0 || i === id.length - 1) return null;
  return { profileId: id.slice(0, i), localId: id.slice(i + 1) };
}

/** « Camille & Sam », « Ana, Bob & Camille ». */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export interface ScopeValue {
  /** Périmètre des données affichées (avant le 1er chargement : celui demandé). */
  scope: Scope;
  isFoyer: boolean;
  /** Le foyer affiché, en périmètre foyer. */
  household: Household | null;
  /** Profils du périmètre : déclarants du foyer, ou le profil seul. */
  members: Profile[];
  /** Foyers proposables dans le sélecteur. */
  foyers: Household[];
  /** Change de périmètre (mémorisé par appareil) et recharge les données. */
  setScope: (scope: Scope) => Promise<void>;
  /** Résumés par profil pour le sélecteur, quand ils sont connus. */
  summaries: Record<string, ProfileSummary>;
  /** Lit en arrière-plan les résumés manquants (ouverture du sélecteur). */
  loadSummaries: () => void;
  /** Oublie les résumés de ces profils : une écriture les a changés (bien ou prêt commun). */
  forgetSummaries: (profileIds: string[]) => void;
  /** Sélecteur de périmètre (popover desktop, feuille mobile), ouvrable de partout. */
  chooserOpen: boolean;
  openChooser: () => void;
  closeChooser: () => void;
}

export const ScopeContext = createContext<ScopeValue | null>(null);

const noop = () => {};
const noopAsync = async () => {};

/** Périmètre courant. Hors provider (tests de composants isolés) : déduit du
 *  périmètre appliqué, sans action possible. */
export function useScope(): ScopeValue {
  const ctx = useContext(ScopeContext);
  const applied = useAppliedScope();
  if (ctx) return ctx;
  const scope = applied ?? { kind: "profile", id: "" };
  return {
    scope, isFoyer: scope.kind === "foyer", household: null, members: [], foyers: [],
    setScope: noopAsync, summaries: {}, loadSummaries: noop, forgetSummaries: noop,
    chooserOpen: false, openChooser: noop, closeChooser: noop,
  };
}

export const CHOOSE_PROFILE_LABEL = "Choisir le profil";

export interface WriteProfile {
  /** Vrai si une écriture (saisie, ajout, édition) est possible maintenant. */
  canWrite: boolean;
  /** Profil qui recevra l'écriture ; null en foyer. */
  profileId: string | null;
  /** Pourquoi on ne peut pas écrire : lien de partage (lecture seule), hors
   *  ligne, ou vue foyer (données fusionnées). */
  reason: "lecture" | "offline" | "foyer" | null;
  /** Aucune écriture possible, même en choisissant un profil (lecture, hors ligne). */
  blocked: boolean;
  /** Libellé du bouton de remplacement en foyer : « Choisir le profil ». */
  chooseLabel: string;
  /** En foyer : avec un id, bascule sur ce profil ; sans, ouvre le sélecteur. */
  chooseProfile: (profileId?: string) => void;
}

/**
 * Peut-on écrire, et pour quel profil ? En foyer, une écriture n'a pas de
 * destinataire (les ids sont préfixés, le serveur ne les connaît pas) : le
 * bouton d'action devient « Choisir le profil » au lieu de bloquer la page.
 * Un lien de partage ne peut rien écrire, foyer compris.
 */
export function useWriteProfile(): WriteProfile {
  const offline = useOffline();
  const reader = useIsReader();
  const { scope, setScope, openChooser } = useScope();
  const foyer = scope.kind === "foyer";
  const chooseProfile = (profileId?: string) => {
    if (profileId) void setScope({ kind: "profile", id: profileId });
    else openChooser();
  };
  return {
    canWrite: !offline && !foyer && !reader,
    profileId: foyer ? null : scope.id || null,
    reason: reader ? "lecture" : offline ? "offline" : foyer ? "foyer" : null,
    blocked: reader || offline,
    chooseLabel: CHOOSE_PROFILE_LABEL,
    chooseProfile,
  };
}
