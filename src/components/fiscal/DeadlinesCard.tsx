import { Link, useInRouterContext } from "react-router-dom";
import { Card, CardHeader, Chip, EmptyState, Glyph, WithInfo, type GlyphName } from "../ui";
import type { Deadline, DeadlineTone } from "./fiscalModel";

const ICON: Record<DeadlineTone, GlyphName> = {
  done: "checkc",
  soon: "clock",
  later: "clock",
  missing: "alert",
};

function DeadlineRow({ d }: { d: Deadline }) {
  const inRouter = useInRouterContext();
  const tile = d.tone === "missing" ? "warn" : "info";
  return (
    <li className="fisc-ech">
      <span className={`fisc-ech-ic fisc-ech-ic--${tile}`} aria-hidden="true">
        <Glyph name={ICON[d.tone]} size={18} />
      </span>
      <div className="fisc-ech-text">
        <div className="fisc-ech-t">{d.title}</div>
        <div className="fisc-ech-d">{d.info ? <WithInfo info={d.info} label="Cas de déblocage">{d.body}</WithInfo> : d.body}</div>
      </div>
      <span className="fisc-ech-end">
        {d.href ? (
          inRouter ? (
            <Link className="ui-link" to={d.href}>
              Renseigner
            </Link>
          ) : (
            <a className="ui-link" href={d.href}>
              Renseigner
            </a>
          )
        ) : d.chip ? (
          <Chip variant={d.tone === "done" ? "violet" : "neutral"} size="sm">
            {d.chip}
          </Chip>
        ) : null}
      </span>
    </li>
  );
}

/** Échéances fiscales : une liste dans l'ordre du temps, le jour entre ce
 *  qui est atteint et ce qui vient (la frise du bureau redisait la liste). */
export function DeadlinesCard({ items, className }: { items: Deadline[]; className?: string }) {
  const done = items.filter((d) => d.tone === "done");
  const ahead = items.filter((d) => d.tone !== "done");
  return (
    <Card className={className}>
      <CardHeader title="Échéances" />
      {items.length === 0 ? (
        <EmptyState compact icon="clock" title="Aucune échéance à suivre" />
      ) : (
        <ul className="fisc-ech-list">
          {done.map((d) => (
            <DeadlineRow key={d.id} d={d} />
          ))}
          {done.length > 0 && ahead.length > 0 && (
            <li className="fisc-ech-today label-micro" aria-hidden="true">
              Aujourd'hui
            </li>
          )}
          {ahead.map((d) => (
            <DeadlineRow key={d.id} d={d} />
          ))}
        </ul>
      )}
    </Card>
  );
}
