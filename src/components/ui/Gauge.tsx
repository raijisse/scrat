import type { ReactNode } from "react";
import "./Gauge.css";

/**
 * Jauge de remplissage : plafond d'enveloppe, objectif, poids d'une ligne.
 * Violet par défaut — un plafond ou un objectif n'est pas une perf. L'ambre
 * (`full`) est réservé au plafond ATTEINT : une action est attendue.
 */
interface Props {
  /** Pourcentage 0–100 (au-delà, la barre reste pleine). */
  value: number;
  tone?: "accent" | "full";
  size?: 4 | 6 | 8 | 10;
  /** Nom lu par un lecteur d'écran : « Plafond du Livret A ». */
  label: string;
  /** Ligne sous la barre : à gauche (« 90 % du plafond »), à droite (« reste 2 295 € »). */
  start?: ReactNode;
  end?: ReactNode;
  className?: string;
}

export function Gauge({ value, tone = "accent", size = 8, label, start, end, className }: Props) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={className ? `ui-gauge-wrap ${className}` : "ui-gauge-wrap"}>
      <div
        className={`ui-gauge ui-gauge--${size}${tone === "full" ? " ui-gauge--full" : ""}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
      {(start != null || end != null) && (
        <div className="ui-gauge-meta">
          <span>{start}</span>
          {end != null && <span className="ui-gauge-end">{end}</span>}
        </div>
      )}
    </div>
  );
}
