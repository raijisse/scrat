import { useMemo, useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { FoyerGoalHead, GoalLines, ProfileGoalHead, type FoyerGoalLine } from "../components/objectifs/GoalHead";
import { LongTermCard, type ProjectionCardMember } from "../components/objectifs/LongTermCard";
import { ProjectsSection } from "../components/objectifs/ProjectsSection";
import type { RateSetting } from "../components/objectifs/Hypotheses";
import type { PaceRuleItem } from "../components/objectifs/PaceRules";
import { useMemberData } from "../components/point/useMemberData";
import { PageHeader } from "../components/ui";
import type { Account, Projection } from "../types";
import { annualObjectives, annualPace, goalModel, monthLabel, type GoalModel } from "../utils/objectives";
import { jointMonthsToTarget } from "../utils/projections";
import { livretStreams } from "../utils/livrets";
import { lastCash } from "../utils/cash";
import { todayLocalIso } from "../utils/dates";
import { withPlans } from "../utils/plans";
import "./ObjectifsPage.css";

const settingOf = (enabled: boolean | undefined, rate: number | undefined): RateSetting => ({ on: !!enabled, rate: rate ?? 0.03 });
const effective = (s: RateSetting): number | null => (s.on && s.rate > 0 ? s.rate : null);

/** Les mois du rythme de chaque compte, pour la règle des versements hors rythme (P3). */
function paceItemsOf(projection: Projection | null, accounts: Account[], opts: { profileId?: string; prefix?: string } = {}): PaceRuleItem[] {
  return (projection?.per_account ?? []).flatMap((a) => {
    const label = accounts.find((x) => x.id === a.account_id)?.label ?? a.account_id;
    return (a.pace_months ?? []).map((pm) => ({
      ...(opts.profileId ? { profileId: opts.profileId } : {}),
      accountId: splitScopedId(a.account_id)?.localId ?? a.account_id,
      label: opts.prefix ? `${opts.prefix} · ${label}` : label,
      pm,
    }));
  });
}

/**
 * Objectifs, en deux blocs (Régis, 30/11) : le long terme (l'objectif posé sur
 * la courbe de projection, ses hypothèses à côté ; par personne en foyer),
 * puis l'année (« +X / Y », d'où vient la progression, les comptes).
 */
export function ObjectifsPage() {
  const {
    ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, currency, projectionInterestEnabled,
    projectionInterestRate, accounts, entries, history, accountHistory, profiles, envelopeSummaries, reload, plans = [], allPositions = [],
    currentProfile,
  } = useAppData();
  const { isFoyer, members } = useScope();
  const write = useWriteProfile();
  const year = new Date().getFullYear();
  const [memberVersion, setMemberVersion] = useState(0);
  const memberData = useMemberData(isFoyer ? members.map((m) => m.id) : [], memberVersion);
  /** Rendement réglé pendant le geste (curseur) : la carte objectif et la courbe suivent avant l'écriture. */
  const [pending, setPending] = useState<Record<string, RateSetting>>({});
  /** Apports supposés de chacun (« et si… ») : la courbe et la phrase de l'objectif les suivent. */
  const [apports, setApports] = useState<Record<string, number | undefined>>({});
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
  const livrets = useMemo(
    () => livretStreams(accounts, planned.projection, envelopeSummaries, todayLocalIso(), (id) => lastCash(id, entries, accounts)),
    [accounts, planned, envelopeSummaries, entries],
  );
  const order = members.map((m) => m.id);
  const owner = isFoyer
    ? (id: string) => {
        const p = splitScopedId(id)?.profileId;
        const prof = profiles.find((x) => x.id === p);
        return prof ? { name: prof.name, first: order.indexOf(prof.id) === 0 } : null;
      }
    : undefined;

  const selfId = currentProfile || members[0]?.id || "";
  const selfSetting = pending[selfId] ?? settingOf(projectionInterestEnabled, projectionInterestRate);

  // Une personne en profil ; chacun en foyer, avec ses propres données (P2).
  const projectionMembers: ProjectionCardMember[] = useMemo(() => {
    const today = todayLocalIso();
    if (!isFoyer) {
      return [{
        id: selfId, name: members[0]?.name ?? "", data: trendData, netWorth, projection: planned.projection, livrets,
        source: planned.source, setting: selfSetting, rate: effective(selfSetting), writable: write.canWrite,
      }];
    }
    return members.flatMap((m) => {
      const d = memberData[m.id];
      if (!d) return [];
      const p = withPlans(d.projection, d.plans ?? [], today, d.positions ?? []);
      const setting = pending[m.id] ?? settingOf(d.projection_interest_enabled, d.projection_interest_rate);
      return [{
        id: m.id, name: m.name,
        data: { history: d.history ?? [], accounts: d.accounts ?? [], entries: d.entries ?? [], account_history: d.account_history ?? {},
          properties: d.properties ?? [], property_updates: d.property_updates ?? [], loans: d.loans ?? [] },
        netWorth: d.net_worth, projection: p.projection,
        livrets: livretStreams(d.accounts ?? [], p.projection, d.envelope_summaries ?? [], today),
        source: p.source, setting, rate: effective(setting), writable: !write.blocked,
      }];
    });
  }, [isFoyer, selfId, members, trendData, netWorth, planned, livrets, selfSetting, write.canWrite, write.blocked, memberData, pending]);

  // En foyer, la courbe attend les données de chacun (sinon : la courbe seule, sans projection).
  const membersReady = !isFoyer || projectionMembers.length === members.length;

  const paceItems: PaceRuleItem[] = isFoyer
    ? members.flatMap((m) => {
        const d = memberData[m.id];
        if (!d) return [];
        const p = withPlans(d.projection, d.plans ?? [], todayLocalIso(), d.positions ?? []).projection;
        return paceItemsOf(p, d.accounts ?? [], { profileId: m.id, prefix: m.name });
      })
    : paceItemsOf(projection, accounts);

  const refresh = async () => {
    await reload();
    if (isFoyer) setMemberVersion((v) => v + 1);
  };

  const onRate = (id: string, setting: RateSetting, commit: boolean) => {
    setPending((p) => ({ ...p, [id]: setting }));
    if (!commit) return;
    void invoke("set_projection_interest", { ...(isFoyer ? { profileId: id } : {}), enabled: setting.on, rate: setting.rate })
      .then(refresh)
      .catch((err) => console.error("[scrat] set_projection_interest failed", err));
  };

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
        onApports={(id, v) => setApports((a) => ({ ...a, [id]: v }))}
        now={now}
      />
      <AnnualTargetCard summary={summary} pace={pace} currency={currency} year={year} onChanged={() => void reload()} write={write} owner={owner} />
      <ProjectsSection currency={currency} />
    </div>
  );
}
