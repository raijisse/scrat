import type { AccountSplit } from "../../utils/projects";
import { Card, CardHeader, KeyValueList, Money, type KeyValueRow } from "../ui";

interface Props {
  split: AccountSplit;
  /** Nom de chaque projet, par clé (« profil:id »). */
  labels: Record<string, string>;
  currency?: string;
}

/** Page d'un compte : la réserve, l'argent mis de côté par projet, et ce qui reste. */
export function ProjectSplitCard({ split, labels, currency }: Props) {
  const parts = Object.entries(split.parts).filter(([, v]) => v > 0);
  if (!(split.reserve > 0) && parts.length === 0) return null;
  const money = (v: number) => <Money value={v} currency={currency} />;
  const rows: KeyValueRow[] = [
    ...(split.reserve > 0 ? [{ label: "Réserve", value: money(split.reserve) }] : []),
    ...parts.map(([key, v]) => ({ label: labels[key] ?? key, value: money(v) })),
    ...(split.available > 0 ? [{ label: "Disponible", value: money(split.available) }] : []),
  ];
  return (
    <Card>
      <CardHeader title="Projets" />
      <KeyValueList rows={rows} />
    </Card>
  );
}
