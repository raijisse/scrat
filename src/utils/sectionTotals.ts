import type { Account, AccountProjection, MonthlySnapshot, NetWorth } from "../types";
import { sidebarSection } from "../utils";
import { buildAccountRows } from "./accountRows";

/**
 * Totaux par section du patrimoine.
 *
 * Ce calcul vivait uniquement dans DashboardPage. La sidebar en a besoin aussi
 * pour afficher le montant à côté de chaque entrée — et deux calculs séparés
 * du même chiffre finissent toujours par diverger, en silence, sur un cas
 * limite que personne ne revérifie.
 *
 * Conventions reprises telles quelles :
 *  - Crypto est déjà exclu d'investissements et de livrets par sidebarSection,
 *    donc l'addition des quatre ne double compte pas ;
 *  - l'immobilier vaut la VALEUR NETTE (net_worth.total_equity), pas le prix
 *    du bien — c'est la part réellement détenue.
 */
export interface SectionTotals {
  investissements: number;
  livrets: number;
  crypto: number;
  immobilier: number;
  /** La somme des quatre — le patrimoine réparti, pas le patrimoine net. */
  total: number;
}

export function computeSectionTotals(
  accounts: Account[],
  perAccount: AccountProjection[],
  snapshots: MonthlySnapshot[],
  netWorth: NetWorth | null | undefined,
  ownerName = "",
): SectionTotals {
  const sum = (section: "investissements" | "livrets" | "crypto") =>
    buildAccountRows(
      accounts.filter((a) => sidebarSection(a) === section),
      perAccount,
      snapshots,
      ownerName,
    ).reduce((s, r) => s + r.currentBalance, 0);

  const investissements = sum("investissements");
  const livrets = sum("livrets");
  const crypto = sum("crypto");
  const immobilier = netWorth?.total_equity ?? 0;

  return {
    investissements,
    livrets,
    crypto,
    immobilier,
    total: investissements + livrets + crypto + immobilier,
  };
}
