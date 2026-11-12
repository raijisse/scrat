import { useMemo } from "react";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { AnnualObjectives } from "../components/AnnualObjectives";
import { FoyerGoals } from "../components/objectifs/FoyerGoals";
import { ProjectionCard } from "../components/objectifs/ProjectionCard";
import { useMemberData } from "../components/point/useMemberData";
import { PageHeader } from "../components/ui";
import { annualObjectives } from "../utils/objectives";
import { livretStreams } from "../utils/livrets";
import { todayLocalIso } from "../utils/dates";
import "./ObjectifsPage.css";

/**
 * Objectifs & projections : l'objectif long terme (par personne en foyer),
 * l'objectif de l'année, la projection du patrimoine, et les objectifs de
 * l'année compte par compte.
 */
export function ObjectifsPage() {
  const {
    ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, currency, projectionInterestEnabled,
    projectionInterestRate, accounts, entries, history, accountHistory, profiles, envelopeSummaries, reload,
  } = useAppData();
  const { isFoyer, members } = useScope();
  const write = useWriteProfile();
  const year = new Date().getFullYear();
  const memberData = useMemberData(isFoyer ? members.map((m) => m.id) : []);

  const summary = useMemo(
    () => annualObjectives({ accounts, entries, account_history: accountHistory, projection }, year),
    [accounts, entries, accountHistory, projection, year],
  );
  const trendData = useMemo(
    () => ({ history, accounts, entries, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [history, accounts, entries, accountHistory, properties, propertyUpdates, loans],
  );
  const rate = projectionInterestEnabled && projectionInterestRate > 0 ? projectionInterestRate : null;
  const livrets = useMemo(
    () => livretStreams(accounts, projection, envelopeSummaries, todayLocalIso()),
    [accounts, projection, envelopeSummaries],
  );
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
      <div className="ui-grid ui-grid--split ui-grid--eqh">
        <div className="ui-span-7">
          {isFoyer ? (
            <FoyerGoals
              members={members}
              data={memberData}
              currency={currency}
              chooseLabel={write.chooseLabel}
              onChoose={(id) => write.chooseProfile(id)}
            />
          ) : (
            <UltimateTargetCard
              ultimateTarget={ultimateTarget}
              netWorth={netWorth}
              projection={projection}
              properties={properties}
              propertyUpdates={propertyUpdates}
              loans={loans}
              livrets={livrets}
              onTargetSet={() => void reload()}
              currency={currency}
              interestEnabled={projectionInterestEnabled}
              interestRate={projectionInterestRate}
              readOnly={!write.canWrite}
              title="Objectif long terme"
            />
          )}
        </div>
        <div className="ui-span-5">
          <AnnualTargetCard total={summary.total} currency={currency} year={year} />
        </div>
      </div>
      <ProjectionCard data={trendData} netWorth={netWorth} projection={projection} rate={isFoyer ? null : rate} livrets={livrets} currency={currency} />
      <AnnualObjectives summary={summary} year={year} currency={currency} onChanged={() => void reload()} write={write} owner={owner} />
    </div>
  );
}
