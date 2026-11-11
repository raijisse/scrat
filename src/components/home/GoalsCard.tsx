import { useEffect, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { DashboardData, UltimateTarget } from "../../types";
import { fmtPct } from "../../utils/format";
import { Avatar, Callout, Card, CardHeader, EmptyState, Gauge, Money } from "../ui";
import { goalDateLabel } from "./homeModel";
import { SeeAllLink } from "./WatchCard";
import "./GoalsCard.css";

/**
 * « Objectifs long terme » : une barre par personne (en foyer, chacun son
 * objectif), puis la somme en encadré tant que le foyer n'a pas d'objectif
 * commun. L'édition et la projection sont sur /objectifs (« Projeter »).
 */
export interface GoalRow {
  id: string;
  name: string;
  current: number;
  /** undefined : pas encore lu ; null : aucun objectif défini. */
  target: UltimateTarget | null | undefined;
}

interface Props {
  rows: GoalRow[];
  currency: string;
  isFoyer: boolean;
  phone?: boolean;
  className?: string;
}

function GoalLine({ row, rank, currency, showName }: { row: GoalRow; rank: number; currency: string; showName: boolean }) {
  const t = row.target;
  const pct = t && t.amount > 0 ? (row.current / t.amount) * 100 : null;
  return (
    <li className="goal">
      <div className="goal-top">
        {showName && <Avatar name={row.name} size={22} variant={rank % 2 === 0 ? "solid" : "soft"} />}
        <span className="goal-name">{showName ? row.name : "Ton objectif"}</span>
        {pct !== null && <span className="goal-pct num">{fmtPct(pct, { decimals: 0 })}</span>}
      </div>
      {t ? (
        <>
          <Gauge value={pct ?? 0} size={8} label={`Objectif de ${row.name}`} className="goal-gauge" />
          <div className="goal-meta">
            <span>
              <Money value={row.current} currency={currency} /> sur <Money value={t.amount} currency={currency} />
            </span>
            {goalDateLabel(t.target_date) && <span>{goalDateLabel(t.target_date)}</span>}
          </div>
        </>
      ) : (
        <p className="goal-none">{t === null ? "Pas encore d'objectif long terme." : "…"}</p>
      )}
    </li>
  );
}

export function GoalsCard({ rows, currency, isFoyer, phone, className }: Props) {
  const defined = rows.filter((r): r is GoalRow & { target: UltimateTarget } => !!r.target && r.target.amount > 0);
  const action = <SeeAllLink to="/objectifs">Projeter</SeeAllLink>;
  const head = !phone && <CardHeader title="Objectifs long terme" action={action} />;
  const cls = className ? `goals ${className}` : "goals";

  if (rows.every((r) => r.target === null)) {
    return (
      <Card stretch={!phone} className={cls}>
        {head}
        <EmptyState
          compact
          icon="target"
          title="Pas encore d'objectif long terme"
          body="Fixe un cap (un montant, une date) pour suivre ta progression."
          action={<SeeAllLink to="/objectifs">Définir un objectif</SeeAllLink>}
        />
      </Card>
    );
  }

  const current = defined.reduce((t, r) => t + r.current, 0);
  const target = defined.reduce((t, r) => t + r.target.amount, 0);
  return (
    <Card stretch={!phone} className={cls}>
      {head}
      <ul className="goals-list">
        {rows.map((r, i) => (
          <GoalLine key={r.id} row={r} rank={i} currency={currency} showName={isFoyer} />
        ))}
      </ul>
      {isFoyer && defined.length > 1 && (
        <div className="goals-sum">
          <Callout>
            Ensemble : <b><Money value={current} currency={currency} /></b> sur <b><Money value={target} currency={currency} /></b>, soit{" "}
            {fmtPct((current / target) * 100, { decimals: 0 })}. L'objectif du foyer n'est pas encore défini.
          </Callout>
        </div>
      )}
    </Card>
  );
}

/** Objectifs déjà lus, par profil : l'accueil réaffiché ne relit qu'en fond. */
const targetCache = new Map<string, UltimateTarget | null>();

/**
 * En foyer, chaque déclarant a son objectif, mais les données fusionnées n'en
 * portent qu'un (celui du profil courant). On lit les autres profils avec la
 * commande existante get_all_data, une fois, puis en fond quand `refreshKey`
 * change (après une saisie).
 */
export function useMemberTargets(
  ids: string[],
  known: Record<string, UltimateTarget | null>,
  refreshKey: unknown,
): Record<string, UltimateTarget | null | undefined> {
  const key = ids.join("|");
  const [, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    const missing = ids.filter((id) => !(id in known));
    if (missing.length === 0) return;
    void Promise.allSettled(
      missing.map((id) => invoke<DashboardData>("get_all_data", { profileId: id }).then((d) => [id, d?.ultimate_target ?? null] as const)),
    ).then((rs) => {
      for (const r of rs) if (r.status === "fulfilled") targetCache.set(r.value[0], r.value[1]);
      if (alive) bump((n) => n + 1);
    });
    return () => {
      alive = false;
    };
    // `known` est recalculé à chaque rendu : la clé des ids et refreshKey suffisent.
  }, [key, refreshKey]);
  return Object.fromEntries(ids.map((id) => [id, id in known ? known[id] : targetCache.get(id)]));
}
