import { Link, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useScope } from "../ScopeContext";
import { Money } from "../components/Money";
import { accountPath, propertyPath, readPatrimoineFilters, type PatrimoineGroup } from "../components/shell/routes";
import type { Account } from "../types";
import "./StubPages.css";

const GROUP_LABELS: Record<PatrimoineGroup, string> = {
  immo: "Immobilier",
  livrets: "Épargne réglementée",
  bourse: "Bourse",
  av: "Assurance-vie",
  retraite: "Retraite & épargne salariale",
  crypto: "Crypto",
};

/** Groupe d'un compte (spec §4, AccountGroupCard). */
export function groupOf(a: Pick<Account, "envelope_type" | "asset_class">): PatrimoineGroup {
  if (a.asset_class === "crypto") return "crypto";
  switch (a.envelope_type) {
    case "pea": case "pea_pme": case "cto": return "bourse";
    case "assurance_vie": return "av";
    case "per": case "pee": return "retraite";
    default: return "livrets";
  }
}

/**
 * STUB du shell : liste brute des comptes et biens, filtrée par ?groupe= et
 * ?qui=, pour que la navigation, les redirections et les liens profonds se
 * vérifient. La page Patrimoine (AccountGroupCard, tableau dense) la remplace.
 */
export function PatrimoinePage() {
  const [params] = useSearchParams();
  const filters = readPatrimoineFilters(params);
  const { accounts, projection, properties, currency } = useAppData();
  const { isFoyer } = useScope();
  const balance = (id: string) => projection?.per_account.find((p) => p.account_id === id)?.current_balance ?? 0;
  const owned = (id: string) => !isFoyer || filters.qui === "tous" || id.startsWith(`${filters.qui}:`);
  const shown = accounts.filter((a) => owned(a.id) && (!filters.groupe || groupOf(a) === filters.groupe));
  const showProps = !filters.groupe || filters.groupe === "immo";

  return (
    <div className="stub-page">
      <header className="stub-head">
        <div className="stub-eyebrow">{filters.groupe ? GROUP_LABELS[filters.groupe] : "Tous les groupes"}</div>
        <h1>Patrimoine</h1>
      </header>
      <ul className="stub-list">
        {shown.map((a) => (
          <li key={a.id}>
            <Link to={accountPath(a.id)} className="stub-row">
              <span>{a.label}</span>
              <Money value={balance(a.id)} currency={currency} />
            </Link>
          </li>
        ))}
        {showProps && properties.filter((p) => owned(p.id)).map((p) => (
          <li key={p.id}>
            <Link to={propertyPath(p.id)} className="stub-row">
              <span>{p.label}</span>
              <span className="stub-muted">Bien</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
