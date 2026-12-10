import { useCallback, useMemo, useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { splitScopedId, useScope, useWriteProfile } from "../../ScopeContext";
import type { Account, DashboardData, Projection } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { lastCash } from "../../utils/cash";
import { livretStreams } from "../../utils/livrets";
import { goalStreams } from "../../utils/objectives";
import { withPlans } from "../../utils/plans";
import type { ProjectionStreams } from "../../utils/projections";
import { useMemberData } from "../point/useMemberData";
import type { RateSetting } from "./Hypotheses";
import type { ProjectionCardMember } from "./LongTermCard";
import type { PaceRuleItem } from "./PaceRules";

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

/** Un membre de projection depuis les données brutes d'une personne (ids non préfixés). */
export function projectionMemberOf(o: {
  id: string; name: string; data: DashboardData; setting?: RateSetting; writable: boolean; today: string;
}): ProjectionCardMember {
  const d = o.data;
  const p = withPlans(d.projection, d.plans ?? [], o.today, d.positions ?? []);
  const setting = o.setting ?? settingOf(d.projection_interest_enabled, d.projection_interest_rate);
  return {
    id: o.id, name: o.name,
    data: { history: d.history ?? [], accounts: d.accounts ?? [], entries: d.entries ?? [], account_history: d.account_history ?? {},
      properties: d.properties ?? [], property_updates: d.property_updates ?? [], loans: d.loans ?? [] },
    netWorth: d.net_worth, projection: p.projection,
    livrets: livretStreams(d.accounts ?? [], p.projection, d.envelope_summaries ?? [], o.today, (id) => lastCash(id, d.entries ?? [], d.accounts ?? [])),
    source: p.source, setting, rate: effective(setting), writable: o.writable,
  };
}

/** Flux d'épargne seule (immobilier à 0) et flux du patrimoine d'un membre, mêmes hypothèses que la courbe. */
export function memberStreams(m: ProjectionCardMember, now: Date): { savings: Omit<ProjectionStreams, "target">; netWorth: Omit<ProjectionStreams, "target"> } {
  const { target: _t, ...netWorth } = goalStreams({
    target: { amount: 0, target_date: null }, netWorth: m.netWorth, projection: m.projection, properties: m.data.properties,
    propertyUpdates: m.data.property_updates, loans: m.data.loans, rate: m.rate, livrets: m.livrets, now,
  });
  return { savings: { ...netWorth, realEstateStart: 0, realEstateMonthly: 0 }, netWorth };
}

/**
 * Les membres de la projection (une personne en profil, chacun en foyer), leurs
 * hypothèses (rendement, apports supposés) et les mois du rythme : un seul jeu
 * d'hypothèses pour la courbe du patrimoine et les projets.
 */
export function useProjectionMembers() {
  const {
    netWorth, projection, properties, propertyUpdates, loans, projectionInterestEnabled, projectionInterestRate, accounts, entries, history,
    accountHistory, envelopeSummaries, reload, plans = [], allPositions = [], currentProfile,
  } = useAppData();
  const { isFoyer, members } = useScope();
  const write = useWriteProfile();
  const [memberVersion, setMemberVersion] = useState(0);
  const memberData = useMemberData(isFoyer ? members.map((m) => m.id) : [], memberVersion);
  /** Rendement réglé pendant le geste (curseur) : la carte objectif et la courbe suivent avant l'écriture. */
  const [pending, setPending] = useState<Record<string, RateSetting>>({});
  /** Apports supposés de chacun (« et si… ») : la courbe et la phrase de l'objectif les suivent. */
  const [apports, setApportsState] = useState<Record<string, number | undefined>>({});

  const trendData = useMemo(
    () => ({ history, accounts, entries, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [history, accounts, entries, accountHistory, properties, propertyUpdates, loans],
  );
  // Les plans actifs d'un compte remplacent son rythme moyen dans toutes les projections.
  const planned = useMemo(() => withPlans(projection, plans, todayLocalIso(), allPositions), [projection, plans, allPositions]);
  const livrets = useMemo(
    () => livretStreams(accounts, planned.projection, envelopeSummaries, todayLocalIso(), (id) => lastCash(id, entries, accounts)),
    [accounts, planned, envelopeSummaries, entries],
  );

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
      return [projectionMemberOf({ id: m.id, name: m.name, data: d, setting: pending[m.id], writable: !write.blocked, today })];
    });
  }, [isFoyer, selfId, members, trendData, netWorth, planned, livrets, selfSetting, write.canWrite, write.blocked, memberData, pending]);

  // En foyer, la courbe attend les données de chacun (sinon : la courbe seule, sans projection).
  const ready = !isFoyer || projectionMembers.length === members.length;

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

  const setApports = useCallback((id: string, v: number | undefined) => setApportsState((a) => ({ ...a, [id]: v })), []);

  // memberData et selfId : lus par les lignes d'objectif de la page (retirées plus tard).
  return { members: projectionMembers, ready, paceItems, onRate, apports, setApports, refresh, memberData, selfId };
}
