import type { PerfStat as PerfStatData } from "../../types";
import { perfDisplay } from "../../utils/perfDisplay";
import { useMoney } from "../../utils/money";
import { Money } from "../Money";
import "./PerfStat.css";

/**
 * Un rendement affiché honnêtement (cf. utils/perfDisplay) :
 * cumulé par défaut, « %/an » seulement au-delà d'un an, toujours la période
 * réelle, et le gain en € de la même base. Vert/rouge : c'est une perf.
 *
 * - hero   : « +10,2 % » en grand, puis « depuis le 1er janv. 2026 · +6 278 € »
 * - inline : tout sur une ligne
 * - cell   : deux lignes alignées à droite (« +39,0 % » / « en 22 mois · +19,4 %/an »)
 * « cumulé » n'est écrit que dans le title : la période suffit à le lire.
 */
interface Props {
  stat: PerfStatData | null | undefined;
  layout?: "hero" | "inline" | "cell";
  /** Fin de la mesure (« AAAA-MM-JJ »), aujourd'hui par défaut. */
  asOf?: string;
  /** Micro-label au-dessus du chiffre (hero) : « Rendement des placements ». */
  label?: string;
  /** Raison de l'absence de mesure : « non réévalué » par défaut, « taux réglementé »… */
  emptyLabel?: string;
  /** Contexte d'un gain sans taux (foyer) : « en 2026 ». */
  periodLabel?: string;
  /** Alignement (hero/cell) : à droite dans un tableau ou un héros. */
  align?: "start" | "end";
  currency?: string;
}

export function PerfStat({
  stat,
  layout = "inline",
  asOf,
  label,
  emptyLabel = "non réévalué",
  periodLabel,
  align = layout === "cell" ? "end" : "start",
  currency,
}: Props) {
  const money = useMoney();
  const d = perfDisplay(stat, asOf);
  const cls = `ui-perf ui-perf--${layout} ui-perf--${align}`;
  const head = label && layout === "hero" ? <div className="label-micro ui-perf-label">{label}</div> : null;

  if (d.state === "none") {
    return (
      <div className={cls}>
        {head}
        <span className="ui-perf-main ui-perf-none">—</span>
        <span className="ui-perf-sub">{emptyLabel}</span>
      </div>
    );
  }

  if (d.state === "gain") {
    return (
      <div className={cls}>
        {head}
        <span className="ui-perf-main">
          <Money value={d.gainEur} currency={currency} signed tone="auto" />
        </span>
        {periodLabel && <span className="ui-perf-sub">{periodLabel}</span>}
      </div>
    );
  }

  const gain = <Money value={d.gainEur} currency={currency} signed tone="auto" />;
  const pct = <span className={`num ui-perf-pct ui-perf-pct--${d.tone}`}>{d.pctText}</span>;
  // Le title porte le détail complet ; il passe par useMoney (confidentialité).
  const title = `${d.pctText} cumulé depuis le ${d.sinceLabel}${d.annualText ? ` (${d.annualText})` : ""}, ${money(d.gainEur, currency, { signed: true, text: true })}`;

  if (layout === "cell") {
    return (
      <div className={cls} title={title}>
        <span className="ui-perf-main">{pct}</span>
        <span className="ui-perf-sub">
          en {d.spanLabel}
          {d.annualText && <> · <span className="num">{d.annualText}</span></>}
        </span>
      </div>
    );
  }

  if (layout === "inline") {
    return (
      <span className={cls} title={title}>
        {pct}{" "}
        <span className="ui-perf-sub">
          depuis le {d.sinceLabel}
          {d.annualText && <> · <span className="num">{d.annualText}</span></>} · {gain}
        </span>
      </span>
    );
  }

  return (
    <div className={cls} title={title}>
      {head}
      <span className="ui-perf-main">{pct}</span>
      <span className="ui-perf-sub">
        depuis le {d.sinceLabel}
        {d.annualText && <> · <span className="num">{d.annualText}</span></>} · {gain}
      </span>
    </div>
  );
}
