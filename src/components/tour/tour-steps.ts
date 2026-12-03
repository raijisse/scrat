export interface TourStep {
  /** Stable identifier for the step. */
  key: string;
  /** Route to navigate to before showing the step. "" = stay on the current route. */
  route: string;
  /** Sélecteurs de la cible, par préférence : le premier qui trouve un élément
   *  VISIBLE l'emporte. La navigation existe en deux formes (sidebar sur
   *  bureau, barre d'onglets sous 600 px) : chaque étape vise les deux. */
  anchors: string[];
  title: string;
  body: string;
}

/** Entrée de navigation d'une page, sur bureau comme sur téléphone. */
const nav = (path: string) => [`.sb-nav a[href="${path}"]`, `.tabbar a[href="${path}"]`];

/**
 * Visite guidée des cinq destinations (Accueil, Patrimoine, Faire le point,
 * Fiscalité & foyer, Objectifs), lancée APRÈS la mise en place, sur les
 * vraies données. Aucune route ne cite un compte : un id créé par l'app est un
 * UUID, une route codée en dur tombait dans le vide (ux-m14).
 */
export const TOUR_STEPS: TourStep[] = [
  {
    key: "accueil",
    route: "/",
    anchors: ['[data-tour="dashboard-perf"]', ...nav("/")],
    title: "Accueil, ta vue d'ensemble",
    body: "Ton patrimoine, ce qui l'a fait bouger (épargne, comptes ajoutés, marchés) et ce qui demande ton attention.",
  },
  {
    key: "patrimoine",
    route: "/patrimoine",
    anchors: nav("/patrimoine"),
    title: "Patrimoine : tous tes comptes",
    body: "Rangés par enveloppe : livrets, bourse, assurance-vie, retraite, immobilier. Ouvre un compte pour voir sa fiche.",
  },
  {
    key: "point",
    route: "",
    anchors: [".sb-point", '.tabbar a[href="/point"]'],
    title: "Faire le point, une fois par mois",
    body: "Quelques minutes pour mettre tes soldes à jour, compte par compte. Le badge dit combien il en reste.",
  },
  {
    key: "fiscalite",
    route: "/fiscalite",
    // Téléphone : Fiscalité & foyer est derrière « Plus ».
    anchors: [...nav("/fiscalite"), '.tabbar [data-tour="tab-more"]'],
    title: "Fiscalité & foyer",
    body: "Plafonds des livrets et du PEA, impôt économisé avec le PER, échéances, impôt si tu retirais tout. Ton foyer fiscal se règle ici.",
  },
  {
    key: "objectifs",
    route: "/objectifs",
    anchors: ['[data-tour="objectif-lt"]', ...nav("/objectifs")],
    title: "Objectifs, le cap qui motive",
    body: "Une cible et une date : Scrat projette ton rythme d'épargne et te dit si tu y arrives.",
  },
  {
    key: "privacy",
    route: "/reglages",
    anchors: ['[data-tour="privacy-toggle"]'],
    title: "Masquer les montants",
    body: "L'œil masque tous les montants : pour montrer Scrat sans dévoiler tes chiffres.",
  },
  {
    key: "settings",
    route: "/reglages",
    anchors: ['[data-tour="settings-replay"]'],
    title: "Et après ?",
    body: "Profils, foyer, sauvegarde, thème… et cette visite se relance ici quand tu veux.",
  },
];
