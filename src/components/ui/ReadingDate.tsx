import { isStaleReading } from "../../utils/alerts";
import { fmtSince } from "../../utils/perfDisplay";
import { todayLocalIso } from "../../utils/dates";
import "./ReadingDate.css";

/**
 * Date du dernier relevé d'un compte (colonne « Relevé » du tableau Patrimoine).
 * En ambre au-delà de deux mois : la valeur affichée a peut-être vieilli, une
 * mise à jour est attendue (même règle que l'alerte « À surveiller »).
 */
export function ReadingDate({ date, today = todayLocalIso() }: { date: string | null; today?: string }) {
  if (!date) return <span className="ui-reading ui-reading--none">jamais</span>;
  const stale = isStaleReading(date, today);
  return (
    <time
      dateTime={date}
      className={stale ? "num ui-reading ui-reading--stale" : "num ui-reading"}
      title={stale ? "Pas mis à jour depuis plus de deux mois" : undefined}
    >
      {fmtSince(date, today)}
    </time>
  );
}
