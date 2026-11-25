/**
 * Routes de la refonte (spec §1) et leurs paramètres. Les pages construisent
 * leurs liens avec ces helpers plutôt qu'à la main : une seule source pour
 * les chemins et les filtres de /patrimoine.
 */

export type PatrimoineGroup = "livrets" | "bourse" | "av" | "retraite" | "crypto" | "immo";
export const PATRIMOINE_GROUPS: readonly PatrimoineGroup[] = ["livrets", "bourse", "av", "retraite", "crypto", "immo"];

export type PatrimoinePar = "enveloppe" | "classe";

export interface PatrimoineFilters {
  /** Groupe affiché seul ; null = tous. */
  groupe: PatrimoineGroup | null;
  /** Regroupement : par enveloppe (défaut) ou par classe d'actifs. */
  par: PatrimoinePar;
  /** « tous » ou l'id d'un profil (filtre du foyer). */
  qui: string;
}

/** Lit ?groupe= ?par= ?qui= ; une valeur inconnue retombe sur le défaut. */
export function readPatrimoineFilters(params: URLSearchParams): PatrimoineFilters {
  const g = params.get("groupe");
  const p = params.get("par");
  return {
    groupe: PATRIMOINE_GROUPS.includes(g as PatrimoineGroup) ? (g as PatrimoineGroup) : null,
    par: p === "classe" ? "classe" : "enveloppe",
    qui: params.get("qui") || "tous",
  };
}

/** /patrimoine avec les seuls filtres qui diffèrent du défaut. */
export function patrimoinePath(f: Partial<PatrimoineFilters> = {}): string {
  const q = new URLSearchParams();
  if (f.groupe) q.set("groupe", f.groupe);
  if (f.par && f.par !== "enveloppe") q.set("par", f.par);
  if (f.qui && f.qui !== "tous") q.set("qui", f.qui);
  const s = q.toString();
  return s ? `/patrimoine?${s}` : "/patrimoine";
}

// « : » est permis dans un segment de chemin : on le garde lisible
// (/patrimoine/camille:pea plutôt que camille%3Apea).
const seg = (id: string) => encodeURIComponent(id).replace(/%3A/gi, ":");

/** Onglet de la fiche compte au téléphone (?onglet=). Aperçu = pas de paramètre. */
export type AccountTab = "apercu" | "positions" | "operations";

/** État d'ouverture de la fiche compte. `position` (id de la ligne) et
 *  `action` ouvrent une feuille, puis la fiche les retire de l'adresse ;
 *  `champ` : le champ de « Modifier le compte » à remplir (alerte « À compléter »). */
export interface AccountLink {
  onglet?: AccountTab;
  position?: string;
  action?: "operation" | "modifier";
  champ?: "ouverture" | "verse";
}

/** Lit ?onglet= ; une valeur inconnue retombe sur l'Aperçu. */
export function readAccountTab(params: URLSearchParams): AccountTab {
  const t = params.get("onglet");
  return t === "positions" || t === "operations" ? t : "apercu";
}

/** Fiche compte. En foyer, l'id est préfixé par le profil (camille:pea). */
export function accountPath(accountId: string, link: AccountLink = {}): string {
  const q = new URLSearchParams();
  if (link.onglet && link.onglet !== "apercu") q.set("onglet", link.onglet);
  if (link.position) q.set("position", link.position);
  if (link.action) q.set("action", link.action);
  if (link.champ) q.set("champ", link.champ);
  const s = q.toString().replace(/%3A/gi, ":");
  return s ? `/patrimoine/${seg(accountId)}?${s}` : `/patrimoine/${seg(accountId)}`;
}
export const propertyPath = (propertyId: string) => `/patrimoine/biens/${seg(propertyId)}`;

/** Cartes qu'un lien vise (#ancre) : la page leur donne cet id, le shell
 *  défile jusqu'à elles (AppShell). */
export const FISCALITE_CARD = { surveiller: "surveiller", sortie: "sortie" } as const;
export const REGLAGES_CARD = { donnees: "donnees" } as const;
export type FiscaliteCard = keyof typeof FISCALITE_CARD;
export type ReglagesCard = keyof typeof REGLAGES_CARD;
export const fiscalitePath = (card?: FiscaliteCard) => (card ? `/fiscalite#${card}` : "/fiscalite");

/** Champ du foyer fiscal à remplir : revenus, ou plafond PER d'un déclarant. */
export type FoyerField = "revenus" | "plafond";

/** /fiscalite qui ouvre la feuille du foyer sur un champ (?foyer=, ?qui=). */
export function foyerFieldPath(field: FoyerField, profileId?: string): string {
  const q = new URLSearchParams({ foyer: field });
  if (profileId) q.set("qui", profileId);
  return `/fiscalite?${q.toString()}`;
}

/** Lit ?foyer= ?qui= ; null si la page ne doit rien ouvrir. */
export function readFoyerField(params: URLSearchParams): { field: FoyerField; profileId: string | null } | null {
  const f = params.get("foyer");
  return f === "revenus" || f === "plafond" ? { field: f, profileId: params.get("qui") } : null;
}
export const reglagesPath = (card?: ReglagesCard) => (card ? `/reglages#${card}` : "/reglages");

/** Anciennes sections → groupe de /patrimoine. « Actions & Fonds » devient la
 *  Bourse : AV et retraite ont désormais leurs propres groupes. */
export const LEGACY_SECTION_GROUP: Record<string, PatrimoineGroup> = {
  investissements: "bourse",
  livrets: "livrets",
  crypto: "crypto",
  immobilier: "immo",
};
