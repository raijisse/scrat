import { useMemo, useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { AnnualTargetCard } from "../components/AnnualTargetCard";
import { AnnualObjectives } from "../components/AnnualObjectives";
import { FoyerGoals } from "../components/objectifs/FoyerGoals";
import { ProjectionCard, type ProjectionCardMember } from "../components/objectifs/ProjectionCard";
import type { RateSetting } from "../components/objectifs/Hypotheses";
import type { PaceRuleItem } from "../components/objectifs/PaceRules";
import { useMemberData } from "../components/point/useMemberData";
import { PageHeader } from "../components/ui";
import type { Account, Projection } from "../types";
import { annualObjectives } from "../utils/objectives";
import { livretStreams } from "../utils/livrets";
import { lastCash } from "../utils/cash";
import { todayLocalIso } from "../utils/dates";
import { decompose } from "../utils/growth";
import { savingsEffort } from "../utils/effort";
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
 * Objectifs & projections : l'objectif long terme (par personne en foyer),
 * l'objectif de l'année, la projection du patrimoine et ses hypothèses (le
 * rendement supposé vaut pour l'objectif et la courbe), et les objectifs de
 * l'année compte par compte.
 */
export function ObjectifsPage() {
  const {
    ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, currency, projectionInterestEnabled,
    projectionInterestRate, accounts, entries, history, accountHistory, profiles, envelopeSummaries, reload, plans = [], allPositions = [],
    currentProfile,
  } = useAppData();
  const { isFoyer, members, household } = useScope();
  const write = useWriteProfile();
  const year = new Date().getFullYear();
  const [memberVersion, setMemberVersion] = useState(0);
  const memberData = useMemberData(isFoyer ? members.map((m) => m.id) : [], memberVersion);
  /** Rendement réglé pendant le geste (curseur) : la carte objectif et la courbe suivent avant l'écriture. */
  const [pending, setPending] = useState<Record<string, RateSetting>>({});

  const summary = useMemo(
    () => annualObjectives({ accounts, entries, account_history: accountHistory, projection }, year),
    [accounts, entries, accountHistory, projection, year],
  );
  const trendData = useMemo(
    () => ({ history, accounts, entries, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [history, accounts, entries, accountHistory, properties, propertyUpdates, loans],
  );
  // Vue foyer : l'effort d'épargne de chacun depuis le 1er janvier (lot E).
  const effort = useMemo(() => {
    if (!isFoyer || members.length < 2 || history.length === 0) return null;
    const b = decompose(trendData, `${year}-01-01`, todayLocalIso());
    const incomeOf = (id: string) => household?.declarants.find((d) => d.profile_id === id)?.taxable_income ?? null;
    return savingsEffort(b, members, incomeOf);
  }, [isFoyer, members, history.length, trendData, year, household]);
  // Les plans actifs d'un compte remplacent son rythme moyen dans toutes les projections de la page.
  const planned = useMemo(() => withPlans(projection, plans, todayLocalIso(), allPositions), [projection, plans, allPositions]);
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
        source: planned.source, delta: planned.delta, setting: selfSetting, rate: effective(selfSetting), writable: write.canWrite,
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
        source: p.source, delta: p.delta, setting, rate: effective(setting), writable: !write.blocked,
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

  const rates = isFoyer ? Object.fromEntries(projectionMembers.map((m) => [m.id, m.rate])) : undefined;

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
              rates={rates}
              currency={currency}
              chooseLabel={write.chooseLabel}
              onChoose={(id) => write.chooseProfile(id)}
            />
          ) : (
            <UltimateTargetCard
              ultimateTarget={ultimateTarget}
              netWorth={netWorth}
              projection={planned.projection}
              properties={properties}
              propertyUpdates={propertyUpdates}
              loans={loans}
              livrets={livrets}
              onTargetSet={() => void reload()}
              currency={currency}
              rate={effective(selfSetting)}
              readOnly={!write.canWrite}
              title="Objectif long terme"
            />
          )}
        </div>
        <div className="ui-span-5">
          <AnnualTargetCard total={summary.total} currency={currency} year={year} effort={effort} />
        </div>
      </div>
      <ProjectionCard
        data={trendData}
        members={membersReady ? projectionMembers : []}
        isFoyer={isFoyer}
        currency={currency}
        onRate={onRate}
        paceItems={paceItems}
        onPaceChange={() => void refresh()}
      />
      <AnnualObjectives summary={summary} year={year} currency={currency} onChanged={() => void reload()} write={write} owner={owner} />
    </div>
  );
}
