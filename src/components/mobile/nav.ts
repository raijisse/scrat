import type { NavIconName } from "../icons/NavIcon";

export interface MobileTab {
  to: string;
  label: string;
  icon: NavIconName;
  end?: boolean;
}

/** Onglets de la barre du bas (iOS). 5 destinations ; Réglages est dans la top bar. */
export const MOBILE_TABS: MobileTab[] = [
  { to: "/", label: "Accueil", icon: "home", end: true },
  { to: "/investissements", label: "Invest", icon: "invest" },
  { to: "/livrets", label: "Livrets", icon: "livrets" },
  { to: "/immobilier", label: "Immo", icon: "immo" },
  { to: "/objectifs", label: "Objectifs", icon: "objectifs" },
];

const TITLES: Record<string, string> = {
  "/": "Accueil",
  "/investissements": "Actions & Fonds",
  "/livrets": "Livrets",
  "/crypto": "Crypto",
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
