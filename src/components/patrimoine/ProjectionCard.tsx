import { useMemo, useState } from "react";
import { useAppData } from "../../AppDataContext";
import { useScope } from "../../ScopeContext";
import { CardHeader } from "../ui";
import { LongTermCard } from "../objectifs/LongTermCard";
import { useProjectionMembers } from "../objectifs/useProjectionMembers";

/**
 * La projection du patrimoine, sans cible : la courbe (réelle puis projetée),
 * l'horizon et les hypothèses (rendement, rythme, apports « et si »). Un seul
 * jeu d'hypothèses, que les projets reprennent ; en foyer, la somme de chacun.
 */
export function ProjectionCard() {
  const { history, accounts, entries, accountHistory, properties, propertyUpdates, loans, currency } = useAppData();
  const { isFoyer } = useScope();
  const { members, ready, paceItems, onRate, apports, setApports, refresh } = useProjectionMembers();
  const [now] = useState(() => new Date());
  const data = useMemo(
    () => ({ history, accounts, entries, account_history: accountHistory, properties, property_updates: propertyUpdates, loans }),
    [history, accounts, entries, accountHistory, properties, propertyUpdates, loans],
  );
  return (
    <LongTermCard
      id="projection"
      head={<CardHeader title="Projection" />}
      data={data}
      members={ready ? members : []}
      isFoyer={isFoyer}
      currency={currency}
      onRate={onRate}
      paceItems={paceItems}
      onPaceChange={() => void refresh()}
      apports={apports}
      onApports={setApports}
      now={now}
    />
  );
}
