import { useMemo, useState } from "react";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { FoyerGoalHead, GoalLines, ProfileGoalHead, type FoyerGoalLine } from "../components/objectifs/GoalHead";
import { LongTermCard, type ProjectionCardMember } from "../components/objectifs/LongTermCard";
import { ProjectsSection } from "../components/objectifs/ProjectsSection";
import { useProjectionMembers } from "../components/objectifs/useProjectionMembers";
import { PageHeader } from "../components/ui";
import { annualObjectives, annualPace, goalModel, monthLabel, type GoalModel } from "../utils/objectives";
import { jointMonthsToTarget } from "../utils/projections";
import { todayLocalIso } from "../utils/dates";
import { withPlans } from "../utils/plans";
import "./ObjectifsPage.css";

/**
 * Objectifs, en deux blocs (Régis, 30/11) : le long terme (l'objectif posé sur
 * la courbe de projection, ses hypothèses à côté ; par personne en foyer),
 * puis l'année (« +X / Y », d'où vient la progression, les comptes).
 */
export function ObjectifsPage() {
  const {
    ultimateTarget, projection, properties, propertyUpdates, loans, currency, accounts, entries, history, accountHistory, profiles, reload,
    plans = [], allPositions = [],
  } = useAppData();
  const { isFoyer, members } = useScope();
  const write = useWriteProfile();
  const year = new Date().getFullYear();
  const [now] = useState(() => new Date());

  const summary = useMemo(
    () => annualObjectives({ accounts, entries, account_history: accountHistory, projection }, year),
    [accounts, entries, accountHistory, projection, year],
  );
  const trendData = useMemo(
    () => ({ history, accounts, entries, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [history, accounts, entries, accountHistory, properties, propertyUpdates, loans],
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

  const { members: projectionMembers, ready: membersReady, paceItems, onRate, apports, setApports, refresh, memberData, selfId } = useProjectionMembers();

  // L'objectif de chacun, même moteur que la courbe (memberCurve) : mêmes flux, mêmes apports supposés.
  const goals = useMemo(() => {
    const modelOf = (m: ProjectionCardMember, target: NonNullable<typeof ultimateTarget>): GoalModel =>
      goalModel({
        target, netWorth: m.netWorth, projection: m.projection, properties: m.data.properties, propertyUpdates: m.data.property_updates,
        loans: m.data.loans, rate: m.rate, livrets: m.livrets, now, apports: apports[m.id],
      });
    const lines: FoyerGoalLine[] = members.map((member) => {
      const pm = projectionMembers.find((x) => x.id === (isFoyer ? member.id : selfId));
      const target = isFoyer ? memberData[member.id]?.ultimate_target ?? null : ultimateTarget;
      return { member, loaded: !!pm, target, model: pm && target ? modelOf(pm, target) : null };
    });
    return lines;
  }, [members, projectionMembers, isFoyer, selfId, memberData, ultimateTarget, apports, now]);

  const withGoal = goals.filter((g) => g.model);
  const sumTarget = withGoal.reduce((t, g) => t + g.model!.target, 0);
  const joint = isFoyer && withGoal.length > 1 ? jointMonthsToTarget(withGoal.map((g) => g.model!.streams), sumTarget) : null;
  // La cible sur la courbe : celle du profil, ou la somme quand chacun en a une.
  const allSet = withGoal.length > 0 && withGoal.length === members.length;
  const self = goals[0];
  const chartTarget = !allSet ? null : isFoyer
    ? withGoal.length > 1 ? { value: sumTarget, months: joint } : null
    : { value: self.model!.target, months: self.model!.paceMonths };

  const head = isFoyer ? (
    <FoyerGoalHead lines={goals} joint={joint} currency={currency} chooseLabel={write.chooseLabel} onChoose={(id) => write.chooseProfile(id)} now={now} />
  ) : (
    <ProfileGoalHead target={ultimateTarget} model={self?.model ?? null} currency={currency} readOnly={!write.canWrite} onTargetSet={() => void reload()} now={now} />
  );
  const preview = isFoyer
    ? joint != null && <p className="lt-sentence">{joint === 0 ? "Ensemble : objectif atteint." : `Ensemble atteint vers ${monthLabel(now, joint)}.`}</p>
    : self?.model && self.target && <GoalLines model={self.model} target={self.target} now={now} currency={currency} who={null} />;

  return (
    <div className="obj-page">
      <PageHeader
        eyebrow={isFoyer ? `Foyer ${joinNames(members.map((m) => m.name))}` : members[0]?.name}
        title="Objectifs"
      />
      <LongTermCard
        data={trendData}
        members={membersReady ? projectionMembers : []}
        isFoyer={isFoyer}
        currency={currency}
        onRate={onRate}
        paceItems={paceItems}
        onPaceChange={() => void refresh()}
        head={head}
        preview={preview || undefined}
        target={chartTarget}
        apports={apports}
        onApports={setApports}
        now={now}
      />
      <AnnualTargetCard summary={summary} pace={pace} currency={currency} year={year} onChanged={() => void reload()} write={write} owner={owner} />
      <ProjectsSection currency={currency} />
    </div>
  );
}
