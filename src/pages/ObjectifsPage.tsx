import { useMemo } from "react";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { ProjectsSection } from "../components/objectifs/ProjectsSection";
import { PageHeader } from "../components/ui";
import { annualObjectives, annualPace } from "../utils/objectives";
import { todayLocalIso } from "../utils/dates";
import { withPlans } from "../utils/plans";
import "./ObjectifsPage.css";

/**
 * Objectifs : l'année (« +X / Y », d'où vient la progression, les comptes),
 * puis les projets. La projection du patrimoine est sur la page Patrimoine.
 */
export function ObjectifsPage() {
  const {
    projection, currency, accounts, entries, accountHistory, profiles, reload,
    plans = [], allPositions = [],
  } = useAppData();
  const { isFoyer, members } = useScope();
  const write = useWriteProfile();
  const year = new Date().getFullYear();

  const summary = useMemo(
    () => annualObjectives({ accounts, entries, account_history: accountHistory, projection }, year),
    [accounts, entries, accountHistory, projection, year],
  );
  // Les plans actifs d'un compte remplacent son rythme moyen dans toutes les projections de la page.
  const planned = useMemo(() => withPlans(projection, plans, todayLocalIso(), allPositions), [projection, plans, allPositions]);
  // La couleur de « +X / Y » : le rythme de la projection, plans compris, prolongé au 31 décembre.
  const pace = useMemo(() => (summary.total ? annualPace(summary, planned.projection, todayLocalIso()) : null), [summary, planned]);
  const order = members.map((m) => m.id);
  const owner = isFoyer
    ? (id: string) => {
        const p = splitScopedId(id)?.profileId;
        const prof = profiles.find((x) => x.id === p);
        return prof ? { name: prof.name, first: order.indexOf(prof.id) === 0 } : null;
      }
    : undefined;

  return (
    <div className="obj-page">
      <PageHeader
        eyebrow={isFoyer ? `Foyer ${joinNames(members.map((m) => m.name))}` : members[0]?.name}
        title="Objectifs"
      />
      <AnnualTargetCard summary={summary} pace={pace} currency={currency} year={year} onChanged={() => void reload()} write={write} owner={owner} />
      <ProjectsSection currency={currency} />
    </div>
  );
}
