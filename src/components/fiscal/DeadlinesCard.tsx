import { Link, useInRouterContext } from "react-router-dom";
import { Card, CardHeader, Chip, EmptyState, Glyph, type GlyphName } from "../ui";
import type { Deadline, DeadlineTone, TimelineModel } from "./fiscalModel";

const ICON: Record<DeadlineTone, GlyphName> = {
  done: "checkc",
  soon: "clock",
  later: "clock",
  missing: "alert",
  locked: "lock",
};

/** Frise : passé en violet pâle, repère « Aujourd'hui », pastille pleine si l'échéance est passée. */
function FiscalTimeline({ model }: { model: TimelineModel }) {
  return (
    <div className="fisc-tl" aria-hidden="true">
      <div className="fisc-tl-axis" />
      <div className="fisc-tl-past" style={{ width: `${model.todayPct}%` }} />
      {model.ticks.map((t) => (
        <span key={t.label} className="fisc-tl-tick" style={{ left: `${t.pct}%` }}>
          {t.label}
        </span>
      ))}
      <div className="fisc-tl-today" style={{ left: `${model.todayPct}%` }}>
        <span>Aujourd'hui</span>
      </div>
      {model.events.map((e) => (
        <div key={e.id} className="fisc-tl-ev" style={{ left: `${e.pct}%` }}>
          <div className={e.done ? "fisc-tl-dot fisc-tl-dot--done" : "fisc-tl-dot"}>
            {e.done && <Glyph name="check" size={12} />}
          </div>
          <div className={`fisc-tl-lab fisc-tl-lab--r${e.row}`}>
            <b>{e.title}</b>
            {e.sub.split("\n").map((line, i) => (
              <span key={i}>{line}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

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
        <div className="fisc-ech-d">{d.body}</div>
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

/** Échéances fiscales : frise sur 27 mois puis la liste datée de ce que ça change. */
export function DeadlinesCard({ items, model, className }: { items: Deadline[]; model: TimelineModel; className?: string }) {
  const half = Math.ceil(items.length / 2);
  return (
    <Card className={className}>
      <CardHeader title="Échéances" sub="Les dates qui changent la fiscalité de tes enveloppes." />
      {items.length === 0 ? (
        <EmptyState
          compact
          icon="clock"
          title="Aucune échéance à suivre"
          body="PEA, assurance-vie, PEE et PER ont des dates qui changent leur fiscalité : elles apparaîtront ici."
        />
      ) : (
        <>
          {model.events.length > 0 && <FiscalTimeline model={model} />}
          <div className="fisc-ech-cols">
            <ul className="fisc-ech-list">
              {items.slice(0, half).map((d) => (
                <DeadlineRow key={d.id} d={d} />
              ))}
            </ul>
            {items.length > half && (
              <ul className="fisc-ech-list">
                {items.slice(half).map((d) => (
                  <DeadlineRow key={d.id} d={d} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
