import type { ReactNode } from "react";
import { Glyph, type GlyphName } from "./Glyph";
import "./EmptyState.css";

/**
 * État vide : dit ce qui manque et la prochaine action, jamais un écran blanc
 * (« Fais ton premier point pour voir ta courbe »). `compact` dans une carte.
 */
interface Props {
  icon?: GlyphName;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ icon = "spark", title, body, action, compact }: Props) {
  return (
    <div className={compact ? "ui-empty ui-empty--compact" : "ui-empty"}>
      <span className="ui-empty-ic" aria-hidden="true">
        <Glyph name={icon} size={compact ? 20 : 24} />
      </span>
      <p className="ui-empty-title">{title}</p>
      {body && <p className="ui-empty-body">{body}</p>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}
