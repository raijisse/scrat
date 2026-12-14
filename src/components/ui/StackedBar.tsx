import type { ReactNode } from "react";
import { Money } from "../Money";
import type { SplitParts } from "../../utils/growth";
import "./StackedBar.css";

/**
 * Barre empilée et sa légende. Les teintes disent la NATURE de chaque part :
 * - savings (violet)  : épargne versée, capital remboursé (`savings2`, violet atténué)
 * - added (hachuré)   : comptes ajoutés au suivi — ni épargne ni gain
 * - gain / loss       : valorisation, seule part verte ou rouge
 * - estimate          : valorisation estimée (immobilier), verte hachurée
 * - seq-1…6           : répartition par enveloppe (séquentielle violette)
 * Les largeurs suivent |valeur| ; une part négative se lit à sa couleur.
 */
export type BarKind =
  | "savings" | "savings2" | "added" | "gain" | "loss" | "estimate" | "neutral"
  | "seq-1" | "seq-2" | "seq-3" | "seq-4" | "seq-5" | "seq-6";

export interface BarSegment {
  value: number;
  kind: BarKind;
  /** Pour le lecteur d'écran et l'infobulle. */
  label?: string;
}

interface BarProps {
  segments: BarSegment[];
  /** 10 px (héros), 14 px (répartition). */
  height?: 4 | 6 | 10 | 12 | 14;
  /** Résumé lu par un lecteur d'écran (« Épargne 42 %, … »). */
  label: string;
  className?: string;
}

export function StackedBar({ segments, height = 10, label, className }: BarProps) {
  const visible = segments.filter((s) => Math.abs(s.value) > 0);
  return (
    <div
      className={["ui-bar", `ui-bar--h${height}`, className].filter(Boolean).join(" ")}
      role="img"
      aria-label={label}
    >
      {visible.map((s, i) => (
        <i
          key={`${s.kind}-${i}`}
          className={`ui-bar-seg ui-bar-seg--${s.kind}`}
          style={{ flexGrow: Math.abs(s.value) }}
          title={s.label}
        />
      ))}
    </div>
  );
}

export interface LegendItem {
  kind: BarKind;
  label: ReactNode;
  /** Montant affiché à côté (passe par <Money>). */
  amount?: number;
  signed?: boolean;
  /** Ton du montant : perf seulement (gain/loss). */
  tone?: "pos" | "neg";
  /** Montant abrégé (« 379 k€ »). */
  compact?: boolean;
  /** Valeur libre à la place d'un montant (« 49 % »). */
  value?: ReactNode;
}

export function Legend({ items, className, currency }: { items: LegendItem[]; className?: string; currency?: string }) {
  return (
    <ul className={className ? `ui-legend ${className}` : "ui-legend"}>
      {items.map((it, i) => (
        <li key={i} className="ui-legend-item">
          <i className={`ui-swatch ui-bar-seg--${it.kind}`} aria-hidden="true" />
          <span className="ui-legend-label">{it.label}</span>
          {it.amount != null && (
            <Money value={it.amount} currency={currency} signed={it.signed} tone={it.tone} compact={it.compact} className="ui-legend-num" />
          )}
          {it.value != null && <span className="num ui-legend-num">{it.value}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * La décomposition du héros : épargne versée · prêt remboursé · comptes
 * ajoutés · valorisation, à partir de splitParts() (arrondis qui somment au
 * delta affiché). Une part nulle disparaît de la barre ET de la légende.
 */
export function GrowthSplit({ parts, currency, className }: { parts: SplitParts; currency?: string; className?: string }) {
  const valoKind: BarKind = parts.valorisation < 0 ? "loss" : "gain";
  const segs: BarSegment[] = [
    { value: parts.epargne, kind: "savings", label: "Épargne versée" },
    { value: parts.pret, kind: "savings2", label: "Prêt remboursé" },
    { value: parts.ajoutes, kind: "added", label: "Comptes ajoutés au suivi" },
    { value: parts.valorisation, kind: valoKind, label: "Valorisation" },
  ];
  const total = segs.reduce((t, s) => t + Math.abs(s.value), 0) || 1;
  const summary = segs
    .filter((s) => s.value !== 0)
    .map((s) => `${s.label} ${Math.round((Math.abs(s.value) / total) * 100)} %`)
    .join(", ");
  // Libellés courts, montant sous le libellé : les quatre parts tiennent sur
  // une rangée au téléphone. Les noms longs restent dans la barre (lecteur
  // d'écran, survol) et dans la cascade qu'ouvre le toucher.
  const legend: LegendItem[] = [];
  if (parts.epargne !== 0) legend.push({ kind: "savings", label: "Épargne", amount: parts.epargne });
  if (parts.pret !== 0) legend.push({ kind: "savings2", label: "Prêt", amount: parts.pret });
  if (parts.ajoutes !== 0) legend.push({ kind: "added", label: "Ajouts", amount: parts.ajoutes });
  if (parts.valorisation !== 0) {
    legend.push({ kind: valoKind, label: "Valorisation", amount: parts.valorisation, signed: true, tone: parts.valorisation < 0 ? "neg" : "pos" });
  }
  return (
    <div className={className ? `ui-growth-split ${className}` : "ui-growth-split"}>
      <StackedBar segments={segs} label={summary} />
      <Legend items={legend} currency={currency} className="ui-legend--split" />
    </div>
  );
}
