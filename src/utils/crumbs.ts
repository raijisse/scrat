import type { Account } from "../types";
import { sidebarSection } from "../utils";
import type { Crumb } from "../components/Topbar";

const SECTION_CRUMB: Record<string, Crumb> = {
  investissements: { label: "Actions & Fonds", to: "/investissements" },
  livrets: { label: "Livrets", to: "/livrets" },
  crypto: { label: "Crypto", to: "/crypto" },
};

const PAGE_LABEL: Record<string, string> = {
  "/investissements": "Actions & Fonds",
  "/livrets": "Livrets",
  "/crypto": "Crypto",
  "/immobilier": "Immobilier",
  "/objectifs": "Objectifs",
  "/point": "Faire le point",
  "/settings": "Réglages",
};

/**
 * Fil d'ariane d'une route.
 *
 * Le détail d'un compte est le seul cas qui demande de connaître les données :
 * « Dashboard / Actions & Fonds / PEA » suppose de savoir dans quelle section
 * vit ce compte. C'est pour ça que le calcul est ici et pas dans la Topbar,
 * qui reste présentable sans contexte.
 *
 * Le dernier maillon n'a pas de `to` : on ne se lie pas à la page où l'on est.
 */
export function buildCrumbs(pathname: string, accounts: Account[]): Crumb[] {
  if (pathname === "/") return [{ label: "Dashboard" }];

  const home: Crumb = { label: "Dashboard", to: "/" };

  const accountMatch = /^\/comptes\/(.+)$/.exec(pathname);
  if (accountMatch) {
    const account = accounts.find((a) => a.id === accountMatch[1]);
    if (!account) return [home, { label: "Compte" }];
    const section = SECTION_CRUMB[sidebarSection(account)];
    return section ? [home, section, { label: account.label }] : [home, { label: account.label }];
  }

  const label = PAGE_LABEL[pathname];
  return label ? [home, { label }] : [home];
}
