export interface TourStep {
  /** Stable identifier for the step. */
  key: string;
  /** Route to navigate to before showing the step. "" = stay on the current route. */
  route: string;
  /** Value of the `data-tour` attribute on the target element. */
  anchor: string;
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  { key: "perf",     route: "/",            anchor: "dashboard-perf",  title: "Ta vue d'ensemble",       body: "Ton patrimoine total, ce que tu as épargné cette année et ta performance depuis l'origine." },
  { key: "nav",      route: "/",            anchor: "nav-sections",    title: "Rangé par enveloppe",     body: "Tes comptes sont groupés par type : Investissements, Livrets, Immobilier." },
  { key: "add",      route: "/comptes/livret-a", anchor: "add-entry",  title: "Alimenter le suivi",      body: "Ajoute une opération sur un compte — c'est ce qui nourrit la perf." },
  { key: "foyer",    route: "/comptes/per", anchor: "foyer-per",       title: "Ton foyer fiscal compte", body: "Sur un PER, ton foyer (parts, TMI) détermine l'économie d'impôt de tes versements." },
  { key: "objectif", route: "/objectifs",   anchor: "objectif-lt",     title: "Le cap qui motive",       body: "Ta cible long terme : ce qui donne du sens au suivi au quotidien." },
  { key: "privacy",  route: "",             anchor: "privacy-toggle",  title: "Masquer les montants",    body: "L'œil masque tous les montants — pour montrer Scrat sans dévoiler tes chiffres." },
  { key: "settings", route: "/settings",    anchor: "settings-replay", title: "Et après ?",              body: "Devise, thème… et tu peux relancer ce tour ici quand tu veux." },
];
