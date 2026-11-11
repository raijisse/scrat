import type { ReactNode } from "react";
import { Glyph, type GlyphName } from "./Glyph";
import "./Callout.css";

/**
 * Encadré d'explication (« Ensemble : 251 141 € sur 450 000 € »), violet pâle ;
 * `warn` quand il signale une donnée manquante à compléter.
 */
export function Callout({
  children,
  icon = "info",
  tone = "info",
}: {
  children: ReactNode;
  icon?: GlyphName;
  tone?: "info" | "warn";
}) {
  return (
    <div className={`ui-callout ui-callout--${tone}`} role="note">
      <Glyph name={icon} size={20} className="ui-callout-ic" />
      <div className="ui-callout-text">{children}</div>
    </div>
  );
}
