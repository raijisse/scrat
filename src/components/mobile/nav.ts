export interface MobileTab {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

/** Onglets de la barre du bas (iOS). 5 destinations ; Réglages est dans la top bar. */
export const MOBILE_TABS: MobileTab[] = [
  { to: "/", label: "Accueil", icon: "◆", end: true },
  { to: "/investissements", label: "Invest", icon: "≡" },
  { to: "/livrets", label: "Livrets", icon: "▣" },
  { to: "/immobilier", label: "Immo", icon: "⌂" },
  { to: "/objectifs", label: "Objectifs", icon: "◎" },
];

const TITLES: Record<string, string> = {
  "/": "Accueil",
  "/investissements": "Actions & Fonds",
  "/livrets": "Livrets",
  "/immobilier": "Immobilier",
  "/objectifs": "Objectifs",
  "/settings": "Réglages",
};

/** Titre de la top bar mobile dérivé de la route active. */
export function titleForPath(pathname: string): string {
  if (TITLES[pathname]) return TITLES[pathname];
  if (pathname.startsWith("/comptes/")) return "Compte";
  return "Scrat";
}
