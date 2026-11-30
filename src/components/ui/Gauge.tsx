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
  /** Parts posées bout à bout sur la piste, en % de la piste (épargne, marché) :
   *  à la place du remplissage unique. La somme est bornée à la piste. */
  segments?: { value: number; kind: "savings" | "gain" | "loss" }[];
}

const clamp = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));

export function Gauge({ value, tone = "accent", size = 8, label, start, end, className, segments }: Props) {
  const pct = clamp(value);
  let left = 0;
  const parts = segments?.flatMap((s) => {
    const width = Math.min(clamp(s.value), 100 - left);
    if (width <= 0) return [];
    const part = { kind: s.kind, left, width };
    left += width;
    return [part];
  });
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
        {parts ? (
          parts.map((p) => <i key={p.kind} className={`ui-bar-seg--${p.kind}`} style={{ left: `${p.left}%`, width: `${p.width}%` }} />)
        ) : (
          <i style={{ width: `${pct}%` }} />
        )}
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
